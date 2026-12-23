import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

let dir: string
let svc: typeof import('../../src/main/services/course')
let repo: typeof import('../../src/main/db/repo')
let closeDb: () => void
let getDb: typeof import('../../src/main/db')['getDb']

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-tracker-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  getDb = db.getDb
  db.openDb(join(dir, 't.db'))
  repo = await import('../../src/main/db/repo')
  svc = await import('../../src/main/services/course')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('tracker and review priority', () => {
  it('marks weeks, lists them in week order, and reviews priority weeks first', () => {
    const course = svc.createCourse({ name: 'Algorithms', level: 'second-year' })
    const w1 = svc.addWeek(course.id, 'Week 1')
    const w3 = svc.addWeek(course.id, 'Week 3')
    const w2 = svc.addWeek(course.id, 'Week 2')
    const deck = (id: string) => svc.ensureWeekDeck(id)
    repo.createCards([{ deck_id: deck(w1.id), front: 'w1 a', back: 'x' }])
    repo.createCards([{ deck_id: deck(w2.id), front: 'w2 a', back: 'x' }])
    repo.createCards([{ deck_id: deck(w3.id), front: 'w3 a', back: 'x' }, { deck_id: deck(w3.id), front: 'w3 b', back: 'x' }])
    const other = repo.createDeck({ name: 'Spanish' })
    repo.createCards([{ deck_id: other.id, front: 'hola', back: 'hello' }])

    // Nothing marked to start with.
    const fresh = svc.getCourse(course.id).weeks[0]
    expect(fresh).toMatchObject({ priority: false, learnt: false, revised: false, confidence: null })

    // Marking a week only changes what's given.
    svc.setWeekTrack(w2.id, { learnt: true, confidence: 4 })
    svc.setWeekTrack(w2.id, { revised: true })
    expect(svc.getCourse(course.id).weeks.find((w) => w.id === w2.id)).toMatchObject({ learnt: true, revised: true, confidence: 4, priority: false })
    svc.setWeekTrack(w2.id, { confidence: null })
    expect(svc.getCourse(course.id).weeks.find((w) => w.id === w2.id)?.confidence).toBeNull()
    expect(() => svc.setWeekTrack(w2.id, { confidence: 9 })).toThrow()

    // The tracker lists weeks in week-number order with their due counts, and the other decks apart.
    const t = svc.tracker()
    const c = t.courses.find((x) => x.id === course.id)!
    expect(c.weeks.map((w) => w.label)).toEqual(['Week 1', 'Week 2', 'Week 3'])
    expect(c.weeks.map((w) => w.due_count)).toEqual([1, 1, 2])
    expect(t.decks.map((d) => d.name)).toEqual(['Spanish'])

    // A priority week's cards come first: in the course's review and in a picked review.
    svc.setWeekTrack(w3.id, { priority: true })
    expect(svc.dueCards(course.id).slice(0, 2).map((x) => x.front).sort()).toEqual(['w3 a', 'w3 b'])
    const picked = svc.reviewCards([other.id, deck(w1.id), deck(w3.id)])
    expect(picked.map((x) => x.front)).toEqual(['w3 a', 'w3 b', 'hola', 'w1 a'])

    // A week with recall off has nothing to review, even when picked.
    svc.setWeekRecall(w1.id, false)
    expect(svc.reviewCards([deck(w1.id)])).toEqual([])
  })

  it('keeps tracker marks out of a shared week', async () => {
    const share = await import('../../src/main/services/weekShare')
    const course = svc.createCourse({ name: 'Databases', level: 'second-year' })
    const w = svc.addWeek(course.id, 'Week 1')
    const before = share.weekContentHash(w.id)
    svc.setWeekTrack(w.id, { priority: true, learnt: true, revised: true, confidence: 2, struggling: true })
    // Marking a week isn't new content to publish.
    expect(share.weekContentHash(w.id)).toBe(before)
    const { json } = await share.weekZip(w.id)
    const sent = json.week as Record<string, unknown>
    for (const k of ['priority', 'learnt', 'revised', 'confidence', 'struggling']) expect(sent[k]).toBeUndefined()
  })

  /** A written topic in a week, as sharing one would bring it in. */
  const addTopic = (courseId: string, weekId: string, key: string, title: string) => {
    const id = randomUUID()
    const heading = `About ${title}`
    getDb()
      .prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, error, content, progress, updated_at) VALUES (?, ?, ?, ?, 0, ?, 'ready', NULL, ?, '{}', ?)")
      .run(
        id,
        courseId,
        weekId,
        key,
        JSON.stringify({ id: key, title, goal: '', sections: [heading], needs: [], sources: [], minutes: 5 }),
        JSON.stringify({ title, goal: '', sections: [{ heading, notes: `Notes on ${title}.`, figure: null, questions: [] }], check: [] }),
        new Date().toISOString()
      )
    return id
  }

  it('marks weeks and topics as struggling, separately, and counts them in the tracker', () => {
    const course = svc.createCourse({ name: 'Networks', level: 'second-year' })
    const w = svc.addWeek(course.id, 'Week 1')
    const a = addTopic(course.id, w.id, 'w1t1', 'Routing')
    const b = addTopic(course.id, w.id, 'w1t2', 'Congestion')
    const week = () => svc.getCourse(course.id).weeks[0]
    const row = () => svc.tracker().courses.find((c) => c.id === course.id)!.weeks[0]
    expect(week().struggling).toBe(false)
    expect(week().topics.map((t) => t.struggling)).toEqual([false, false])

    svc.setTopicStruggling(a, true)
    expect(week().struggling).toBe(false)
    expect(svc.getTopic(a).struggling).toBe(true)
    expect(svc.getTopic(b).struggling).toBe(false)
    expect(row()).toMatchObject({ struggling: false, struggling_topics: 1 })

    svc.setWeekTrack(w.id, { struggling: true })
    expect(row()).toMatchObject({ struggling: true, struggling_topics: 1, priority: false, learnt: false })
    // Starting the topic again doesn't clear its mark.
    svc.resetTopicProgress(a)
    expect(svc.getTopic(a).struggling).toBe(true)

    svc.setTopicStruggling(a, false)
    svc.setWeekTrack(w.id, { struggling: false })
    expect(row()).toMatchObject({ struggling: false, struggling_topics: 0 })
    expect(() => svc.setTopicStruggling('nope', true)).toThrow()
  })

  it('keeps a topic’s mark out of a shared week, and through merging weeks', async () => {
    const share = await import('../../src/main/services/weekShare')
    const course = svc.createCourse({ name: 'Compilers', level: 'second-year' })
    const w1 = svc.addWeek(course.id, 'Week 1')
    const w2 = svc.addWeek(course.id, 'Week 1 again')
    const mine = addTopic(course.id, w1.id, 'w1t1', 'Parsing')
    const same = addTopic(course.id, w2.id, 'w2t1', 'Parsing')
    const before = share.weekContentHash(w2.id)
    svc.setTopicStruggling(same, true)
    svc.setWeekTrack(w2.id, { struggling: true })
    expect(share.weekContentHash(w2.id)).toBe(before)
    const { json } = await share.weekZip(w2.id)
    expect(json.topics).toHaveLength(1)
    expect((json.topics[0] as Record<string, unknown>).struggling).toBeUndefined()

    await svc.mergeWeeks(w1.id, [w2.id])
    const merged = svc.getCourse(course.id).weeks
    expect(merged).toHaveLength(1)
    expect(merged[0].struggling).toBe(true)
    expect(merged[0].topics.map((t) => [t.id, t.struggling])).toEqual([[mine, true]])
  })
})
