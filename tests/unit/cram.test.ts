import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { daysUntil, essayTopics, makePlan, paperShape, shareOut, topicScores, topicWeights, testResults, cleanCramSetup, typedExampleId, type CramPaper } from '../../src/shared/cram'
import type { CourseTestQuestion } from '../../src/shared/course'
import type { SavedCourseTest } from '../../src/shared/courseTests'

let dir: string
let svc: typeof import('../../src/main/services/course')
let cram: typeof import('../../src/main/services/cram')
let ex: typeof import('../../src/main/services/examples')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-cram-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  cram = await import('../../src/main/services/cram')
  ex = await import('../../src/main/services/examples')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })
const mcq = (topic: string, answer = 0): CourseTestQuestion => ({ type: 'mcq', q: `About ${topic}?`, options: ['a', 'b', 'c', 'd'], answer, hint: '', why: '', topic })
const done = (qs: CourseTestQuestion[], got: number[]): CramPaper => ({
  id: 'p',
  minutes: 30,
  answerMinutes: 21,
  day: null,
  questions: qs,
  written_at: '',
  result: { score: 0, total: 0, at: '', seconds: 0, answers: got.map((g) => ({ got: g, of: 1, answer: '', feedback: '' })) }
})
// A 1x1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('sizing a paper', () => {
  it('spends about 70% answering at a mark a minute, the rest going over it', () => {
    const s = paperShape(60, ['mcq', 'essay'])
    expect(s.answerMinutes).toBe(42)
    expect(s.reviewMinutes).toBe(18)
    expect(s.marks).toBe(42)
    expect(s.mcq).toBe(17)
    expect(s.essays.reduce((a, b) => a + b, 0)).toBe(25)
    expect(s.essays).toHaveLength(3)
  })
  it('makes every mark multiple choice when that is all you pick, and keeps to the time given', () => {
    expect(paperShape(30, ['mcq'])).toMatchObject({ mcq: 21, essays: [] })
    // The shortest sitting still fits one small essay.
    expect(paperShape(10, ['mcq', 'essay'])).toMatchObject({ answerMinutes: 7, mcq: 3, essays: [4], marks: 7 })
    expect(paperShape(45, ['essay']).mcq).toBe(0)
    // Out-of-range times are clamped.
    expect(paperShape(5000, ['mcq']).answerMinutes).toBe(126)
    // Or all of it on the clock, like the real exam.
    expect(paperShape(60, ['mcq', 'essay'], true)).toMatchObject({ answerMinutes: 60, reviewMinutes: 0, marks: 60 })
  })
})

describe('leaning on weak topics', () => {
  it('scores topics over papers, weakest first, splitting linked topics', () => {
    const p = done([mcq('A'), mcq('A'), mcq('B'), { ...mcq('A + C') }], [1, 1, 0, 0])
    expect(topicScores([p])).toEqual([
      { topic: 'B', got: 0, of: 1 },
      { topic: 'C', got: 0, of: 1 },
      { topic: 'A', got: 2, of: 3 }
    ])
  })
  it('weights weak topics most, then untested ones, then ones you know', () => {
    const w = topicWeights(['A', 'B', 'C'], [done([mcq('A'), mcq('B')], [1, 0])])
    expect(w.get('B')!).toBeGreaterThan(w.get('C')!)
    expect(w.get('C')!).toBeGreaterThan(w.get('A')!)
    expect(w.get('A')!).toBeGreaterThan(0)
  })
  it('counts the latest go at each end-of-course or end-of-week test', () => {
    const answer = (i: number, got: number) => ({ i, got, of: 1, answer: '', feedback: '', guessed: false })
    const go = (answers: ReturnType<typeof answer>[]) => ({ id: 'g', started_at: '', at: '', score: 0, total: 0, answers })
    const t = {
      questions: [mcq('A'), mcq('B')],
      // An old go got B wrong; the latest got it right. Answers to questions it no longer has are skipped.
      attempts: [go([answer(0, 1), answer(1, 0)]), go([answer(1, 1), answer(0, 0), answer(7, 1)])]
    } as unknown as SavedCourseTest
    const untaken = { questions: [mcq('C')], attempts: [] } as unknown as SavedCourseTest
    expect(topicScores(testResults([t, untaken]))).toEqual([
      { topic: 'A', got: 0, of: 1 },
      { topic: 'B', got: 1, of: 1 }
    ])
    // So a cram paper leans on A, and C (never tested) over B.
    const w = topicWeights(['A', 'B', 'C'], testResults([t, untaken]))
    expect(w.get('A')!).toBeGreaterThan(w.get('C')!)
    expect(w.get('C')!).toBeGreaterThan(w.get('B')!)
  })
  it('shares questions out by weight, in course order, and gives essays to the heaviest', () => {
    const w = new Map([
      ['A', 0.5],
      ['B', 2.5],
      ['C', 1]
    ])
    const out = shareOut(8, w)
    expect(out).toHaveLength(8)
    expect(out.filter((t) => t === 'B').length).toBe(5)
    expect(out).toEqual([...out].sort())
    expect(essayTopics(4, w)).toEqual(['B', 'C', 'A', 'B'])
    expect(shareOut(0, w)).toEqual([])
  })
})

describe('the plan until the exam', () => {
  it('counts days to the exam and lays out a paper a day from today', () => {
    const now = new Date(2026, 4, 10, 15)
    expect(daysUntil('2026-05-17', now)).toBe(7)
    expect(daysUntil('2026-05-01', now)).toBe(0)
    expect(daysUntil(null, now)).toBeNull()
    const p = makePlan(3, 40, now)
    expect(p.days).toEqual([
      { date: '2026-05-10', minutes: 40 },
      { date: '2026-05-11', minutes: 40 },
      { date: '2026-05-12', minutes: 40 }
    ])
    expect(cleanCramSetup({ kinds: [], days: 999, minutes: 1 })).toMatchObject({ kinds: ['mcq', 'essay'], days: 60, minutes: 10 })
  })
})

describe('cram mode and examples kept with the course (mock AI)', () => {
  it('keeps examples (typed, files, screenshots), writes papers in their style, saves marks and leans on mistakes', { timeout: 20_000 }, async () => {
    const course = svc.createCourse({ name: 'Quantum', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())

    ex.setTypedExamples(course.id, 'Explain why X happens. [4 marks]')
    ex.addExamples(course.id, [
      { kind: 'image', name: 'paper-2023.png', data: PNG },
      { kind: 'text', name: 'past.md', data: 'Which of these is Y?' }
    ])
    expect(ex.listExamples(course.id).map((e) => e.kind).sort()).toEqual(['image', 'text', 'text'])
    expect(() => ex.addExamples(course.id, [{ kind: 'image', name: 'bad.png', data: 'data:text/html;base64,AAAA' }])).toThrow(/isn’t a picture/)
    // The same name takes the old one's place.
    ex.addExamples(course.id, [{ kind: 'text', name: 'past.md', data: 'Which of these is Z?' }])
    expect(ex.listExamples(course.id).filter((e) => e.name === 'past.md').map((e) => e.data)).toEqual(['Which of these is Z?'])

    // Screenshots go to the AI as files, with a note saying to read them.
    const forAI = ex.examplesForAI(course.id)
    expect(forAI.files).toHaveLength(1)
    expect(readFileSync(forAI.files[0]).subarray(1, 4).toString()).toBe('PNG')
    expect(forAI.text).toMatch(/Screenshots of example questions.*example-1\.png/)
    expect(forAI.text).toContain('Explain why X happens')
    expect(forAI.text).toContain('Which of these is Z?')
    forAI.done()
    expect(existsSync(forAI.files[0])).toBe(false)

    cram.saveCramSetup(course.id, { kinds: ['mcq', 'essay'], weekIds: [w.id, 'not-this-course'] })
    expect(cram.getCram(course.id).setup.weekIds).toEqual([w.id])

    const first = await cram.writeCramPaper(course.id, { minutes: 30, day: null }, ctx())
    const c1 = cram.getCram(course.id)
    const p1 = c1.papers.find((p) => p.id === first.paperId)!
    // The whole sitting is on the clock unless you leave time to go over it.
    const shape = paperShape(30, ['mcq', 'essay'], true)
    expect(p1.answerMinutes).toBe(30)
    expect(p1.answerMinutes).toBe(shape.answerMinutes)
    expect(p1.questions.filter((q) => q.type === 'mcq')).toHaveLength(shape.mcq)
    expect(p1.questions.filter((q) => q.type === 'explain')).toHaveLength(shape.essays.length)
    expect(p1.result).toBeNull()

    // Hand it in: marks are checked against the questions (no more than each is worth).
    const answers = p1.questions.map((q, i) => ({ got: i === 0 ? 99 : 0, of: 1, answer: '', feedback: '' }))
    const after = cram.saveCramResult(course.id, p1.id, { score: 0, total: 0, at: '', seconds: 600, answers })
    const r = after.papers.find((p) => p.id === p1.id)!.result!
    expect(r.answers[0].got).toBe(1)
    expect(r.score).toBe(1)
    expect(r.total).toBe(shape.marks)
    expect(svc.getCourse(course.id).cram!.papers).toHaveLength(1)
    expect(after.papers[0].earlier).toBeUndefined()

    // Taking it again: the new go replaces it, and the old score is kept (without its answers).
    const again = cram.saveCramResult(course.id, p1.id, { score: 0, total: 0, at: '', seconds: 300, answers: p1.questions.map(() => ({ got: 99, of: 1, answer: 'x', feedback: '' })) })
    const p1b = again.papers.find((p) => p.id === p1.id)!
    expect(p1b.result!.score).toBe(shape.marks)
    expect(p1b.earlier).toHaveLength(1)
    expect(p1b.earlier![0].score).toBe(1)
    expect(p1b.earlier![0].seconds).toBe(600)
    expect(p1b.earlier![0].answers).toEqual([])

    // A day's paper: a new one for the same day takes the place of one not done yet.
    const plan = cram.makeCramPlan(course.id, { ...cram.getCram(course.id).setup, days: 3, dailyMinutes: 20 })
    expect(plan.plan!.days).toHaveLength(3)
    const day = plan.plan!.days[0].date
    await cram.writeCramPaper(course.id, { minutes: 20, day }, ctx())
    await cram.writeCramPaper(course.id, { minutes: 20, day }, ctx())
    expect(cram.getCram(course.id).papers.filter((p) => p.day === day)).toHaveLength(1)

    cram.deleteCramPaper(course.id, p1.id)
    expect(cram.getCram(course.id).papers.find((p) => p.id === p1.id)).toBeUndefined()
    expect(cram.clearCramPlan(course.id).plan).toBeNull()
  })

  it('moves examples from an older test setup into the course, once', async () => {
    const course = svc.createCourse({ name: 'Optics', level: 'first-year' })
    const { getDb } = await import('../../src/main/db')
    const setup = { kinds: ['mcq'], mcqCount: 5, essayCount: 0, difficulty: 'medium', weekIds: [], examples: 'Old typed Q', exampleFiles: [{ name: 'old.md', text: 'Old file Q' }], instructions: '' }
    getDb().prepare('UPDATE courses SET test_draft = ? WHERE id = ?').run(JSON.stringify({ setup, plan: null }), course.id)
    const list = ex.listExamples(course.id)
    expect(list.find((e) => e.id === typedExampleId(course.id))!.data).toBe('Old typed Q')
    expect(list.find((e) => e.name === 'old.md')!.data).toBe('Old file Q')
    expect(svc.getCourse(course.id).test_draft!.setup.examples).toBe('')
    expect(ex.listExamples(course.id)).toHaveLength(2)
  })
})
