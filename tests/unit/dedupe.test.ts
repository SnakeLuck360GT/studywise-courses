import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Removing duplicate cards: only the same card twice goes, its progress is
// merged into the card that stays, and cards that are only similar stay.

let dir: string
let repo: typeof import('../../src/main/db/repo')
let dedupe: typeof import('../../src/main/services/dedupe')
let getDb: typeof import('../../src/main/db')['getDb']
let closeDb: () => void

beforeAll(async () => {
  process.env.AI_MOCK = '1'
  dir = mkdtempSync(join(tmpdir(), 'sw-dedupe-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  getDb = db.getDb
  db.openDb(join(dir, 't.db'))
  repo = await import('../../src/main/db/repo')
  dedupe = await import('../../src/main/services/dedupe')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

type In = Parameters<typeof repo.createCards>[0][number]
function deckWith(cards: Omit<In, 'deck_id'>[]) {
  const deck = repo.createDeck({ name: `Deck ${randomUUID().slice(0, 6)}` })
  return { deckId: deck.id, cards: repo.createCards(cards.map((c) => ({ ...c, deck_id: deck.id })) as never) }
}
const ids = (deckId: string) => repo.listCards(deckId).map((c) => c.id)
const orphans = () =>
  ['review_state', 'review_log', 'answer_attempts'].reduce((n, t) => n + (getDb().prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE card_id NOT IN (SELECT id FROM cards)`).get() as { n: number }).n, 0)

describe('what counts as a duplicate', () => {
  it('never touches cards that are only similar', () => {
    const { deckId } = deckWith([
      { front: 'What is a photon?', back: 'A packet of light energy' },
      { front: 'what is a photon?', back: 'A packet of light energy' }, // case
      { front: 'What is a photon', back: 'A packet of light energy' }, // punctuation
      { front: 'What is a photon? (2)', back: 'A packet of light energy' }, // point count
      { front: 'What is a photon?', back: 'A packet of light  energy' }, // spacing inside
      { front: 'What is a photon?', back: 'A quantum of light energy' }, // same front, other answer
      { front: 'What is a photon?', back: 'A packet of light energy', kind: 'cloze', cloze_answers: ['packet'] }, // another type
      { front: 'What is a photon?', back: 'A packet of light energy', format: 'question_answer' }, // another format (the others are term_definition)
      { front: '', back: '' },
      { front: '', back: '' } // empty cards are left to be fixed by hand
    ])
    const all = repo.listCards(deckId)
    expect(new Set(all.map((c) => dedupe.duplicateKey(c))).size).toBe(all.length - 1) // only the two empty cards share a key
    expect(dedupe.findDuplicates(deckId)).toEqual([])
    expect(dedupe.removeDuplicates(deckId)).toEqual({ removed: 0, sets: 0 })
    expect(ids(deckId)).toHaveLength(10)
  })

  it('multiple choice cards with different options are different cards', () => {
    const q = { front: 'Which is a lepton?', back: 'Electron', kind: 'multiple_choice' as const }
    const { deckId } = deckWith([
      { ...q, options: [{ text: 'Electron', correct: true }, { text: 'Proton', correct: false }] },
      { ...q, options: [{ text: 'Electron', correct: true }, { text: 'Neutron', correct: false }] },
      { ...q, options: [{ text: 'Electron', correct: false }, { text: 'Proton', correct: true }] }
    ])
    expect(dedupe.findDuplicates(deckId)).toEqual([])
  })

  it('the same card twice is a duplicate, whatever the whitespace around it or line endings', () => {
    const { deckId, cards } = deckWith([
      { front: 'Define work function', back: '- minimum energy\n- to free an electron' },
      { front: '  Define work function\n', back: '- minimum energy\r\n- to free an electron  ' },
      { front: 'Define work function', back: '- minimum energy\n- to free an electron' }
    ])
    const sets = dedupe.findDuplicates(deckId)
    expect(sets).toHaveLength(1)
    expect(sets[0].keep.id).toBe(cards[0].id) // nothing studied: the first in the deck stays
    expect(sets[0].remove.map((r) => r.id).sort()).toEqual([cards[1].id, cards[2].id].sort())
  })

  it('only looks within the deck', () => {
    const a = deckWith([{ front: 'Q', back: 'A' }])
    const b = deckWith([{ front: 'Q', back: 'A' }])
    expect(dedupe.findDuplicates(a.deckId)).toEqual([])
    expect(dedupe.findDuplicates(b.deckId)).toEqual([])
  })
})

describe('removing duplicates keeps study progress', () => {
  it('keeps the most studied copy and merges the others’ progress into it', () => {
    const { deckId, cards } = deckWith([
      { front: 'What is the threshold frequency?', back: 'The lowest frequency that frees electrons', tags: ['w2'] },
      { front: 'Unrelated', back: 'Card' },
      { front: 'What is the threshold frequency?', back: 'The lowest frequency that frees electrons', tags: ['exam'], hints: ['think lowest'], explanation: 'Below it, no electrons.' }
    ])
    const [first, other, studied] = cards
    // The copy lower down is the one studied most; the first was seen once.
    const t0 = Date.now() - 10 * 86400_000
    for (let i = 0; i < 3; i++) repo.applyReview(studied.id, 3, 'flashcard', new Date(t0 + i * 86400_000))
    repo.applyReview(first.id, 1, 'flashcard', new Date(t0 + 5 * 86400_000))
    getDb()
      .prepare("INSERT INTO answer_attempts (id, session_id, card_id, qtype, question, answer, score, verdict, mark, created_at) VALUES (?, NULL, ?, 'explain', 'q', 'a', 1, 'correct', '{}', ?)")
      .run(randomUUID(), first.id, new Date().toISOString())
    const keptState = repo.getReviewState(studied.id)

    const sets = dedupe.findDuplicates(deckId)
    expect(sets).toHaveLength(1)
    expect(sets[0].keep).toMatchObject({ id: studied.id, reviews: 3 })
    expect(sets[0].remove).toEqual([{ id: first.id, reviews: 1 }])

    expect(dedupe.removeDuplicates(deckId)).toEqual({ removed: 1, sets: 1 })
    expect(ids(deckId).sort()).toEqual([other.id, studied.id].sort())
    // Its own schedule, every review, the Learn answer, and the copies' tags.
    expect(repo.getReviewState(studied.id)).toEqual(keptState)
    const logs = getDb().prepare('SELECT rating FROM review_log WHERE card_id = ? ORDER BY at').all(studied.id) as { rating: number }[]
    expect(logs.map((l) => l.rating)).toEqual([3, 3, 3, 1])
    expect((getDb().prepare('SELECT COUNT(*) AS n FROM answer_attempts WHERE card_id = ?').get(studied.id) as { n: number }).n).toBe(1)
    const kept = repo.getCard(studied.id)
    expect(kept.tags.sort()).toEqual(['exam', 'w2'])
    expect(kept.hints).toEqual(['think lowest'])
    expect(kept.explanation).toBe('Below it, no electrons.')
    // The red rating it was given as a copy still puts it on the wrong list.
    expect(repo.wrongCards([deckId]).map((c) => c.id)).toEqual([studied.id])
    expect(orphans()).toBe(0)
    // Nothing left to do the second time.
    expect(dedupe.removeDuplicates(deckId)).toEqual({ removed: 0, sets: 0 })
  })

  it('topics and review-all runs point at the card that stayed', async () => {
    const svc = await import('../../src/main/services/course')
    const { REVIEW_ALL_SETTING } = await import('../../src/shared/reviewAll')
    const course = svc.createCourse({ name: 'Dedupe topics', level: 'first-year' })
    const w = svc.addWeek(course.id)
    const deckId = svc.ensureWeekDeck(w.id)
    const topicId = randomUUID()
    getDb()
      .prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, updated_at) VALUES (?, ?, ?, 'w1t1', 0, '{}', 'ready', ?)")
      .run(topicId, course.id, w.id, new Date().toISOString())
    const [a, b, c] = repo.createCards([
      { deck_id: deckId, front: 'Q1', back: 'A1', source: { type: 'topic', ref: topicId, section: 's' } },
      { deck_id: deckId, front: 'Q1', back: 'A1', source: { type: 'topic', ref: topicId, section: 's' } },
      { deck_id: deckId, front: 'Q2', back: 'A2', source: { type: 'topic', ref: topicId, section: 's' } }
    ] as never)
    const content = { title: 'T', sections: [{ heading: 'One', notes: 'n', cards: [{ id: a.id, front: 'Q1', back: 'A1' }, { id: b.id, front: 'Q1', back: 'A1' }] }, { heading: 'Two', notes: 'n', cards: [{ id: b.id, front: 'Q1', back: 'A1' }, { id: c.id, front: 'Q2', back: 'A2' }] }] }
    getDb().prepare('UPDATE topics SET content = ? WHERE id = ?').run(JSON.stringify(content), topicId)
    repo.setSetting(REVIEW_ALL_SETTING, { [deckId]: { order: 'ordered', ids: [a.id, b.id, c.id], done: [b.id], at: new Date().toISOString() } })

    expect(dedupe.removeDuplicates(deckId)).toEqual({ removed: 1, sets: 1 })
    const topic = JSON.parse((getDb().prepare('SELECT content FROM topics WHERE id = ?').get(topicId) as { content: string }).content)
    expect(topic.sections[0].cards.map((x: { id: string }) => x.id)).toEqual([a.id])
    expect(topic.sections[1].cards.map((x: { id: string }) => x.id)).toEqual([a.id, c.id])
    const run = repo.getSetting<Record<string, { ids: string[]; done: string[] }>>(REVIEW_ALL_SETTING, {})[deckId]
    expect(run.ids).toEqual([a.id, c.id])
    expect(run.done).toEqual([a.id]) // finishing the copy counts as finishing the card
  })
})
