import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import type { CourseTestQuestion, WeekTest } from '../../src/shared/course'
import { dealOrder, dealtQuestion, weekTestId, weekTestToRevise, type CourseTestProgress } from '../../src/shared/courseTests'

// End-of-week tests are taken and kept like end-of-course ones: a go in
// progress is saved, every go is kept with what you guessed, and what you got
// wrong or guessed goes on the course's list to revise, under the week.

let dir: string
let svc: typeof import('../../src/main/services/course')
let tests: typeof import('../../src/main/services/courseTests')
let share: typeof import('../../src/main/services/weekShare')
let mct: typeof import('../../src/main/services/marketCourseTests')
let store: typeof import('../../src/main/services/courseTestStore')
let db: typeof import('../../src/main/db')

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-weektests-'))
  process.env.STUDYWISE_DATA_DIR = dir
  db = await import('../../src/main/db')
  db.openDb(join(dir, 't.db'))
  svc = await import('../../src/main/services/course')
  tests = await import('../../src/main/services/courseTests')
  share = await import('../../src/main/services/weekShare')
  mct = await import('../../src/main/services/marketCourseTests')
  store = await import('../../src/main/services/courseTestStore')
})
afterAll(() => {
  db?.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

const mcq = (topic: string, n: number): CourseTestQuestion & { type: 'mcq' } => ({ type: 'mcq', q: `Question ${n}?`, options: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, hint: '', why: `Because ${n}.`, topic })

/** A week with a written test on it (as writeWeekTest leaves it), with an old best and last score. */
function weekWithTest(courseId: string, label: string) {
  const w = svc.addWeek(courseId, label)
  const test: WeekTest = {
    difficulty: 'medium',
    questions: [mcq('Waves', 1), mcq('Waves', 2), mcq('Light', 3)],
    written_at: '2026-01-01T00:00:00.000Z',
    last: { score: 1, total: 3, at: '2026-01-02T00:00:00.000Z' },
    best: { score: 2, total: 3, at: '2026-01-01T12:00:00.000Z' }
  }
  db.getDb().prepare('UPDATE weeks SET test = ? WHERE id = ?').run(JSON.stringify(test), w.id)
  return w
}

/** A finished go: the first question dealt wrong (and a guess, if asked), the rest right (the last one a guess). */
function go(testId: string, firstGuessed: boolean): CourseTestProgress {
  const t = tests.getCourseTest(testId)
  const order = dealOrder(t.questions)
  const slots: CourseTestProgress['slots'] = {}
  order.forEach((o, pos) => {
    const q = dealtQuestion(t.questions[o.i], o.options)
    const right = q.type === 'mcq' ? q.answer : 0
    const wrong = pos === 0
    slots[pos] = {
      answer: { type: 'multiple_choice', index: wrong ? (right + 1) % 4 : right },
      mark: wrong ? { score: 0, verdict: 'wrong', by: 'code' } : { score: 10, verdict: 'correct', by: 'code' },
      hint: false,
      guessed: wrong ? firstGuessed : pos === order.length - 1
    }
  })
  return { started_at: new Date().toISOString(), saved_at: '', order, at: order.length, slots }
}

describe('end-of-week tests, kept like end-of-course ones', () => {
  it('saves your place, keeps every go, and puts what you got wrong or guessed on the course’s list under the week', async () => {
    const course = svc.createCourse({ name: 'Weekly 101', level: '' })
    const w1 = weekWithTest(course.id, 'Week 1')
    const id = weekTestId(w1.id)

    // It reads as a test: named for its week, its old best and last scores kept as goes.
    const t = tests.getCourseTest(id)
    expect(t).toMatchObject({ name: 'Week 1 test', weekId: w1.id, course_id: course.id })
    expect(t.attempts.map((a) => a.score)).toEqual([2, 1])
    expect(tests.listCourseWeekTests(course.id).map((x) => x.id)).toEqual([id])

    // A go part way through is saved with the week.
    const half = { ...go(id, true), at: 1 }
    tests.saveTestProgress(id, half)
    expect(tests.getCourseTest(id).progress).toMatchObject({ at: 1 })
    expect((svc.getCourse(course.id).weeks[0].test as WeekTest).progress).toMatchObject({ at: 1 })

    // Finished: kept, the go in progress goes, and its last and best scores follow.
    const done = tests.finishCourseTest(id, go(id, true))
    expect(done.progress).toBeNull()
    expect(done.attempts).toHaveLength(3)
    expect(done.attempts.at(-1)).toMatchObject({ score: 2, total: 3 })
    const stored = svc.getCourse(course.id).weeks[0].test as WeekTest
    expect(stored.last).toMatchObject({ score: 2, total: 3 })
    expect(stored.best).toMatchObject({ score: 2, total: 3 })

    // On the list with the end-of-course tests' questions, under its week.
    const log = tests.revisionLog(course.id)
    expect(log.map((m) => m.status).sort()).toEqual(['guessed', 'wrong'])
    expect(log.every((m) => m.testId === id && m.weekId === w1.id && m.week === 'Week 1' && m.testName === 'Week 1 test')).toBe(true)
    expect(tests.revisionLog(course.id, id)).toHaveLength(2)
    expect(weekTestToRevise(w1.id, stored)).toBe(2)

    // Unsaying a guess afterwards takes it off.
    const guessed = log.find((m) => m.status === 'guessed')!
    tests.setGuessed(id, done.attempts.at(-1)!.id, guessed.i, false)
    expect(tests.revisionLog(course.id).map((m) => m.status)).toEqual(['wrong'])

    // Can't be deleted as if it were an end-of-course test.
    expect(() => tests.deleteCourseTest(id)).toThrow()
  })

  it('never shares your goes, and taking it isn’t a change to publish', async () => {
    const course = svc.createCourse({ name: 'Weekly share', level: '' })
    const w = weekWithTest(course.id, 'Week 1')
    const before = share.weekContentHash(w.id)
    tests.finishCourseTest(weekTestId(w.id), go(weekTestId(w.id), true))
    tests.saveTestProgress(weekTestId(w.id), { ...go(weekTestId(w.id), false), at: 1 })
    expect(share.weekContentHash(w.id)).toBe(before)
    const file = join(dir, 'weekly.studyweek')
    await share.exportWeek(w.id, file)
    const json = JSON.parse(await (await JSZip.loadAsync(readFileSync(file))).file('week.json')!.async('string'))
    const sent = JSON.parse(json.week.test)
    expect(sent.questions).toHaveLength(3)
    expect(sent.attempts).toBeUndefined()
    expect(sent.progress).toBeUndefined()
    expect(sent.best).toBeNull()
  })

  it('writing a week’s test again keeps the old one’s goes with the course’s tests, so its mistakes stay on the list (and it’s never shared)', () => {
    const course = svc.createCourse({ name: 'Weekly again', level: '' })
    const w = weekWithTest(course.id, 'Week 2')
    const id = weekTestId(w.id)
    tests.finishCourseTest(id, go(id, false))
    // One wrong, one guessed.
    expect(tests.revisionLog(course.id)).toHaveLength(2)

    // What writeWeekTest does before putting the new one in.
    const kept = store.keepOldWeekTest(w.id)!
    expect(kept).toMatchObject({ name: expect.stringMatching(/^Week 2 test \(written /), setup: { oldWeekTest: true } })
    expect(kept.attempts.filter((a) => a.answers.length)).toHaveLength(1)
    db.getDb()
      .prepare('UPDATE weeks SET test = ? WHERE id = ?')
      .run(JSON.stringify({ difficulty: 'hard', questions: [mcq('Waves', 9)], written_at: new Date().toISOString(), last: null, best: null }), w.id)

    // The old one's questions are still on the list, under the same week; the new one has none yet.
    const log = tests.revisionLog(course.id)
    expect(log).toHaveLength(2)
    expect(log.every((m) => m.testId === kept.id && m.week === 'Week 2')).toBe(true)
    expect(tests.getCourseTest(id).attempts).toEqual([])
    // It's yours, kept for your goes: it never goes up to the marketplace.
    expect(mct.wholeCourseTests(course.id)).toEqual([])
    expect(mct.sharedTests(course.id)).toEqual([])

    // Nothing to keep when there were no goes with answers.
    const w3 = weekWithTest(course.id, 'Week 3')
    expect(store.keepOldWeekTest(w3.id)).toBeNull()
  })
})
