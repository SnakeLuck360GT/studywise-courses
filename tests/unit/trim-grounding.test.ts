import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Trimming and cutting down recall cards (mock AI): the cards are judged
// against the week's own material and anything pasted, never blind; and the
// cards that stay keep their id, tags, type and progress, here and in copies
// of the week others already studied.

let dir: string
let svc: typeof import('../../src/main/services/course')
let repo: typeof import('../../src/main/db/repo')
let share: typeof import('../../src/main/services/weekShare')
let mock: typeof import('../../src/main/ai/mock')
let getDb: typeof import('../../src/main/db')['getDb']
let closeDb: () => void

const LECTURE = resolve('tests/fixtures/photoelectric-lecture.pdf')
const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

beforeAll(async () => {
  process.env.AI_MOCK = '1'
  dir = mkdtempSync(join(tmpdir(), 'sw-trimref-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  getDb = db.getDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  repo = await import('../../src/main/db/repo')
  svc = await import('../../src/main/services/course')
  share = await import('../../src/main/services/weekShare')
  mock = await import('../../src/main/ai/mock')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  delete mock.mockPrompts.course_trim
})
const sent = () => mock.mockPrompts.course_trim ?? []

/** A week with only hand-made cards and nothing else: no files, no notes. */
function bareWeek(name: string, n = 6) {
  const course = svc.createCourse({ name, level: 'first-year' })
  const w = svc.addWeek(course.id)
  const deckId = svc.ensureWeekDeck(w.id)
  repo.createCards(Array.from({ length: n }, (_, i) => ({ deck_id: deckId, front: `What is term ${i}?`, back: `Meaning ${i}` })) as never)
  return { course, week: svc.getCourse(course.id).weeks[0], deckId }
}

describe('cards are judged against the source, never blind', () => {
  it('refuses a week with no material and nothing pasted, before anything is sent', async () => {
    const { week } = bareWeek('Blind')
    await expect(svc.suggestTrim({ weekId: week.id })).rejects.toThrow(/nothing to judge the cards against/)
    await expect(svc.suggestTrim({ weekId: week.id, cut: 'medium' })).rejects.toThrow(svc.NoTrimReferenceError)
    await expect(svc.suggestTrim({ weekId: week.id, instructions: '   ' })).rejects.toThrow(/paste the spec/)
    expect(sent()).toHaveLength(0)
  })

  it('sends what you pasted (e.g. the spec) along with the cards', async () => {
    const { week } = bareWeek('Pasted')
    const spec = 'SPEC: students must be able to define term 2 and term 4.'
    const r = await svc.suggestTrim({ weekId: week.id, cut: 'medium', instructions: spec })
    expect(r.total).toBe(6)
    expect(r.reference).toEqual(['what you pasted'])
    expect(sent()).toHaveLength(1)
    const p = sent()[0]
    expect(p).toContain(spec)
    expect(p).toContain('<from_me>')
    expect(p).toContain('What is term 3?')
    expect(p).toMatch(/JUDGE THE CARDS AGAINST THE SOURCE/)
    expect(p).toMatch(/CUT DOWN TO KEY CONTENT/)
  })

  it("sends the week's own files and written notes, and says what they were", async () => {
    const course = svc.createCourse({ name: 'Photoelectric', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [LECTURE])
    await svc.planWeek(w.id, ctx())
    const [t1] = svc.listTopics(course.id)
    await svc.writeTopic(t1.id, ctx())
    const file = svc.listFiles(course.id)[0]
    const lecture = (await svc.fileText(file))!
    const topic = svc.getTopic(t1.id).content!

    const ref = await svc.weekReference({ id: w.id, course_id: course.id, label: 'Week 1' })
    expect(ref.names).toEqual([file.name, 'notes for 1 topic'])

    const r = await svc.suggestTrim({ weekId: w.id })
    expect(r.total).toBeGreaterThan(0)
    expect(r.reference).toEqual([file.name, 'notes for 1 topic'])
    const p = sent()[0]
    // A real line from the slides and from the written notes, in the prompt.
    const slideLine = lecture.split('\n').find((l) => l.trim().length > 25)!.trim()
    expect(p).toContain(slideLine)
    expect(p).toContain(topic.sections[0].heading)
    expect(p).toContain(`<file name="${file.name}">`)
  })

  it('a whole course goes week by week, each week with its own material', async () => {
    const course = svc.createCourse({ name: 'Two weeks', level: 'first-year' })
    const a = svc.addWeek(course.id, 'Week A')
    const b = svc.addWeek(course.id, 'Week B')
    await svc.addFiles(a.id, [LECTURE])
    for (const w of [a, b]) {
      const deckId = svc.ensureWeekDeck(w.id)
      repo.createCards([{ deck_id: deckId, front: `Only in ${w.label}?`, back: 'yes' }] as never)
    }
    // Week B has nothing of its own: refused, and named, unless something is pasted.
    await expect(svc.suggestTrim({ courseId: course.id })).rejects.toThrow(/^Week B has nothing/)
    expect(sent()).toHaveLength(0)

    const r = await svc.suggestTrim({ courseId: course.id, instructions: 'Spec for both weeks' })
    expect(r.total).toBe(2)
    expect(sent()).toHaveLength(2)
    const [pa, pb] = sent()
    expect(pa).toContain('Only in Week A?')
    expect(pa).not.toContain('Only in Week B?')
    expect(pa).toContain('SOURCE MATERIAL for Week A')
    expect(pb).toContain('Only in Week B?')
    expect(pb).not.toContain('SOURCE MATERIAL')
    expect(pb).toContain('Spec for both weeks')
  })

  it('a trim prompt you edited still gets the material', async () => {
    const ai = await import('../../src/main/ai')
    const presets = await import('../../src/main/ai/presets')
    const p = presets.listPresets('course_trim')[0]
    presets.updatePreset(p.id, { user_template: 'My own words. Cards:\n{{cards}}' })
    const { week } = bareWeek('Edited prompt')
    await svc.suggestTrim({ weekId: week.id, instructions: 'SPEC LINE' })
    expect(sent()[0]).toMatch(/^My own words/)
    expect(sent()[0]).toContain('SPEC LINE')
    presets.updatePreset(p.id, { user_template: p.user_template })
    expect(ai).toBeTruthy()
  })
})

describe('cutting down keeps the progress of the cards that stay', () => {
  it('kept cards keep their id, tags, type and schedule; cut ones leave nothing behind', async () => {
    const { week, deckId } = bareWeek('Progress', 6)
    const cards = repo.listCards(deckId)
    // Studied, tagged and of different kinds.
    repo.updateCard(cards[0].id, { tags: ['exam', 'w1'], kind: 'cloze', cloze_answers: ['x'] })
    for (const c of cards) repo.applyReview(c.id, 3, 'flashcard')
    const before = new Map(cards.map((c) => [c.id, { card: repo.getCard(c.id), state: repo.getReviewState(c.id) }]))
    // A review-all run part way through.
    const { REVIEW_ALL_SETTING, reviewAllSummary } = await import('../../src/shared/reviewAll')
    repo.setSetting(REVIEW_ALL_SETTING, { [deckId]: { order: 'ordered', ids: cards.map((c) => c.id), done: [cards[1].id, cards[3].id], at: new Date().toISOString() } })

    const r = await svc.suggestTrim({ weekId: week.id, cut: 'medium', instructions: 'spec' })
    const gone = r.remove.map((s) => s.cardId)
    expect(gone.length).toBe(3)
    expect(svc.removeTopicCards(gone)).toBe(3)

    const left = repo.listCards(deckId)
    expect(left.map((c) => c.id).sort()).toEqual(cards.map((c) => c.id).filter((id) => !gone.includes(id)).sort())
    for (const c of left) {
      const was = before.get(c.id)!
      expect(repo.getCard(c.id)).toMatchObject({ id: c.id, tags: was.card.tags, kind: was.card.kind, format: was.card.format, front: was.card.front })
      expect(repo.getReviewState(c.id)).toEqual(was.state)
    }
    // No learned state left for cards that are gone.
    const orphans = getDb().prepare('SELECT COUNT(*) AS n FROM review_state WHERE card_id NOT IN (SELECT id FROM cards)').get() as { n: number }
    expect(orphans.n).toBe(0)
    // The run in progress counts only the cards still there.
    const run = repo.getSetting<Record<string, { ids: string[]; done: string[] }>>(REVIEW_ALL_SETTING, {})[deckId]
    expect(run.ids.every((id) => !gone.includes(id))).toBe(true)
    expect(run.ids).toHaveLength(3)
    expect(reviewAllSummary(run as never)!.total).toBe(3)
  })

  it("a copy of the week someone already studied takes the cut and keeps its progress", async () => {
    // The author's week, written from the lecture.
    const author = svc.createCourse({ name: 'Author course', level: 'first-year' })
    const w = svc.addWeek(author.id)
    await svc.addFiles(w.id, [LECTURE])
    await svc.planWeek(w.id, ctx())
    for (const t of svc.listTopics(author.id)) await svc.writeTopic(t.id, ctx())
    const authorDeck = svc.getCourse(author.id).weeks[0].deck_id!
    expect(repo.listCards(authorDeck).length).toBeGreaterThanOrEqual(4)

    // Someone adds it to their course, studies every card and tags one.
    const v1 = join(dir, 'v1.studyweek')
    await share.exportWeek(w.id, v1)
    const theirs = svc.createCourse({ name: 'Their course', level: 'first-year' })
    const mine = await share.importWeek(v1, { courseId: theirs.id })
    const theirDeck = svc.getCourse(theirs.id).weeks.find((x) => x.id === mine.weekId)!.deck_id!
    const theirCards = repo.listCards(theirDeck)
    for (const c of theirCards) repo.applyReview(c.id, 4, 'flashcard')
    repo.updateCard(theirCards[0].id, { tags: ['my-tag'] })
    // The same card is the same front in the same topic (the mock repeats questions across topics).
    const key = (c: { front: string; source: { ref?: string } | null }) => `${c.source?.ref ?? ''}|${c.front}`
    const state = new Map(theirCards.map((c) => [key(c), { id: c.id, state: repo.getReviewState(c.id) }]))
    expect(state.size).toBe(theirCards.length)

    // The author cuts it down and shares the new version.
    const r = await svc.suggestTrim({ weekId: w.id, cut: 'medium' })
    expect(r.remove.length).toBeGreaterThan(0)
    svc.removeTopicCards(r.remove.map((s) => s.cardId))
    const v2 = join(dir, 'v2.studyweek')
    await share.exportWeek(w.id, v2)
    const fresh = await share.importWeek(v2, { courseId: theirs.id })
    await svc.updateWeekFrom(mine.weekId, fresh.weekId)

    const after = repo.listCards(theirDeck)
    // Exactly the author's condensed set (the cut cards gone)...
    expect(after.length).toBe(theirCards.length - r.remove.length)
    expect(after.map((c) => c.front).sort()).toEqual(repo.listCards(authorDeck).map((c) => c.front).sort())
    // ...as the same cards, with their reviews and tags.
    for (const c of after) {
      const was = state.get(key(c))!
      expect(c.id).toBe(was.id)
      expect(repo.getReviewState(c.id)).toEqual(was.state)
    }
    const tagged = after.find((c) => c.id === theirCards[0].id)
    if (tagged) expect(tagged.tags).toEqual(['my-tag'])
    const orphans = getDb().prepare('SELECT COUNT(*) AS n FROM review_state WHERE card_id NOT IN (SELECT id FROM cards)').get() as { n: number }
    expect(orphans.n).toBe(0)
  }, 60_000)
})
