import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { dueChecks, planPaper, topicMastery, topicNeed, type AskedQuestion, type Evidence } from '../../src/shared/mastery'
import { diagnosticShape, paperShape, shapeText } from '../../src/shared/cram'
import { codeAnswerText, codeQuestionFrom, markCodeQuestion } from '../../src/shared/codeTest'
import { courseTestMarks, courseTestSummary, type CourseTestCode } from '../../src/shared/course'
import { marksGot, rightAnswer } from '../../src/shared/courseTests'

const NOW = new Date('2026-12-10T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()
const ev = (topic: string, got: number, at = daysAgo(1), sure?: Evidence['sure']): Evidence => ({ topic, got, of: 1, at, sure })

describe('topic mastery', () => {
  it('starts every topic untested, and needs more than one right answer to call it solid', () => {
    const [a, b] = topicMastery(['A', 'B'], [ev('A', 1)], NOW)
    expect(b.state).toBe('untested')
    expect(b.mean).toBe(0.5)
    // One right answer is a good sign, not proof.
    expect(a.state).toBe('learning')
    const many = topicMastery(['A'], [ev('A', 1), ev('A', 1), ev('A', 1)], NOW)[0]
    expect(many.state).toBe('solid')
    expect(topicMastery(['A'], [ev('A', 0), ev('A', 0)], NOW)[0].state).toBe('shaky')
  })

  it('counts a right guess as half, and an unsure one as three quarters', () => {
    const sure = topicMastery(['A'], [ev('A', 1), ev('A', 1)], NOW)[0].mean
    const unsure = topicMastery(['A'], [ev('A', 1, daysAgo(1), 'unsure'), ev('A', 1, daysAgo(1), 'unsure')], NOW)[0].mean
    const guess = topicMastery(['A'], [ev('A', 1, daysAgo(1), 'guess'), ev('A', 1, daysAgo(1), 'guess')], NOW)[0]
    expect(sure).toBeGreaterThan(unsure)
    expect(unsure).toBeGreaterThan(guess.mean)
    expect(guess.state).not.toBe('solid')
  })

  it('lets old answers fade, so recent ones count most', () => {
    const recentRight = topicMastery(['A'], [ev('A', 0, daysAgo(60)), ev('A', 1, daysAgo(1))], NOW)[0].mean
    const recentWrong = topicMastery(['A'], [ev('A', 1, daysAgo(60)), ev('A', 0, daysAgo(1))], NOW)[0].mean
    expect(recentRight).toBeGreaterThan(0.5)
    expect(recentWrong).toBeLessThan(0.5)
  })

  it('splits linked topics and matches titles whatever the case', () => {
    const m = topicMastery(['Alpha', 'Beta'], [{ topic: 'alpha + BETA', got: 2, of: 2, at: daysAgo(1) }], NOW)
    expect(m.map((x) => x.questions)).toEqual([1, 1])
  })

  it('needs untested and weak topics most, solid ones least (never zero)', () => {
    const [solid, weak, none] = topicMastery(['S', 'W', 'N'], [ev('S', 1), ev('S', 1), ev('S', 1), ev('W', 0), ev('W', 0)], NOW)
    expect(topicNeed(weak, NOW)).toBeGreaterThan(topicNeed(solid, NOW))
    expect(topicNeed(none, NOW)).toBeGreaterThan(topicNeed(solid, NOW))
    expect(topicNeed(solid, NOW)).toBeGreaterThan(0)
  })
})

describe('spaced re-checks', () => {
  const q = (key: string, at: string, got: number, o: Partial<AskedQuestion> = {}): AskedQuestion => ({ key, recheck: null, topic: 'A', kind: 'mcq', q: `Question ${key}`, at, got, of: 1, ...o })

  it('brings a right answer back the next paper, then after 3 days, a week and two weeks', () => {
    expect(dueChecks([q('p1:0', daysAgo(0), 1)], { now: NOW }).map((d) => d.why)).toEqual(['spaced'])
    // Right twice in a row: not again for 3 days.
    const twice = [q('p1:0', daysAgo(5), 1), q('p2:0', daysAgo(1), 1, { recheck: 'p1:0' })]
    expect(dueChecks(twice, { now: NOW })).toEqual([])
    expect(dueChecks(twice, { now: new Date(NOW.getTime() + 2 * 86_400_000) })).toHaveLength(1)
    const thrice = [...twice, q('p3:0', daysAgo(0), 1, { recheck: 'p1:0' })]
    expect(dueChecks(thrice, { now: new Date(NOW.getTime() + 6 * 86_400_000) })).toEqual([])
    expect(dueChecks(thrice, { now: new Date(NOW.getTime() + 7 * 86_400_000) })[0].root).toBe('p1:0')
  })

  it('brings guesses and misses straight back, guesses first', () => {
    const due = dueChecks([q('p1:0', daysAgo(0), 0), q('p1:1', daysAgo(0), 1, { sure: 'guess' }), q('p1:2', daysAgo(0), 1, { sure: 'unsure' })], { now: NOW })
    expect(due.map((d) => d.why)).toEqual(['guessed', 'guessed', 'missed'])
  })

  it('shortens the gaps near the exam', () => {
    const chain = [q('p1:0', daysAgo(20), 1), q('p2:0', daysAgo(15), 1, { recheck: 'p1:0' }), q('p3:0', daysAgo(10), 1, { recheck: 'p1:0' }), q('p4:0', daysAgo(2), 1, { recheck: 'p1:0' })]
    expect(dueChecks(chain, { now: NOW })).toEqual([])
    expect(dueChecks(chain, { now: NOW, daysToExam: 4 })).toHaveLength(1)
  })
})

describe('planning a paper', () => {
  const topics = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']

  it('splits about half weak, a quarter re-checks and a quarter coverage, and says why', () => {
    const mastery = topicMastery(topics, [ev('T1', 0, daysAgo(1)), ev('T2', 1, daysAgo(1)), ev('T3', 1, daysAgo(30))], NOW)
    const due = dueChecks(
      [1, 2, 3, 4, 5].map((i) => ({ key: `p:${i}`, recheck: null, topic: 'T2', kind: 'mcq' as const, q: `Q${i}`, at: daysAgo(1), got: 1, of: 1 })),
      { now: NOW }
    )
    const { lines, why } = planPaper({ mcq: 12, code: [], essays: [8], mastery, due, now: NOW })
    const mcq = lines.filter((l) => l.kind === 'mcq')
    expect(mcq).toHaveLength(12)
    expect(mcq.filter((l) => l.for === 'recheck')).toHaveLength(3)
    expect(mcq.filter((l) => l.for === 'coverage')).toHaveLength(3)
    expect(mcq.filter((l) => l.for === 'weak')).toHaveLength(6)
    expect(mcq.filter((l) => l.recheck).every((l) => l.focus.startsWith('Re-check'))).toBe(true)
    expect(lines.filter((l) => l.kind === 'essay')).toEqual([expect.objectContaining({ marks: 8 })])
    // The essay goes on what you need most too.
    expect(why).toMatch(/7 on what you need most.*3 re-checks.*3 on topics not tested lately/)
  })

  it('gives re-check slots to weak spots when nothing is due', () => {
    const { lines } = planPaper({ mcq: 8, code: [3, 3], essays: [], mastery: topicMastery(topics, [], NOW), due: [], now: NOW })
    expect(lines.filter((l) => l.for === 'recheck')).toEqual([])
    expect(lines.filter((l) => l.kind === 'code').map((l) => l.marks)).toEqual([3, 3])
  })

  it('makes a diagnostic one question a topic, least known first', () => {
    const mastery = topicMastery(topics, [ev('T1', 1), ev('T1', 1), ev('T2', 1)], NOW)
    const all = planPaper({ mcq: 6, code: [], essays: [], mastery, due: [], diagnostic: true, now: NOW })
    expect(all.lines.map((l) => l.topic)).toEqual(topics)
    expect(all.lines.every((l) => l.for === 'diagnostic')).toBe(true)
    const some = planPaper({ mcq: 4, code: [], essays: [], mastery, due: [], diagnostic: true, now: NOW })
    expect(some.lines.map((l) => l.topic)).toEqual(['T3', 'T4', 'T5', 'T6'])
    expect(some.why).toMatch(/the 2 others next time/)
  })
})

describe('paper sizes with coding questions', () => {
  it('shares the marks between all three kinds and keeps to the time', () => {
    const s = paperShape(45, ['mcq', 'essay', 'code'], true)
    expect(s.marks).toBe(45)
    expect(s.code.length).toBeGreaterThan(0)
    expect(s.essays.length).toBeGreaterThan(0)
    expect(s.mcq).toBeGreaterThan(0)
    expect(shapeText(s)).toMatch(/multiple choice, \d+ coding \(\d+ marks\) and \d+ essays? \(\d+ marks\) · 45 marks/)
  })
  it('makes it all coding when that is all you pick', () => {
    const s = paperShape(30, ['code'], true)
    expect(s.mcq).toBe(0)
    expect(s.marks).toBe(30)
    expect(s.code.every((m) => m >= 1 && m <= 10)).toBe(true)
  })
  it('sizes a diagnostic at one question a topic, at most 20', () => {
    expect(diagnosticShape(6)).toMatchObject({ mcq: 6, essays: [], code: [] })
    expect(diagnosticShape(50).mcq).toBe(20)
  })
})

describe('coding questions', () => {
  const write = codeQuestionFrom(
    {
      language: 'Python',
      marks: 4,
      topic: 'Functions',
      exercise: { kind: 'write', task: 'Write `double(n)`.', hint: '', starter: 'def double(n):\n    pass', solution: 'def double(n):\n    return n * 2', must: [{ any: ['return'], why: 'returns it' }], must_not: [] }
    },
    undefined
  ) as CourseTestCode

  it('tidies what Claude wrote, keeping only the database it uses', () => {
    expect(write).toMatchObject({ type: 'code', q: 'Write `double(n)`.', language: 'Python', marks: 4, topic: 'Functions' })
    const dbs = [
      { name: 'shop', about: '', setup: 'CREATE TABLE a(x)', variants: ['INSERT INTO a VALUES (1)'] },
      { name: 'zoo', about: '', setup: 'CREATE TABLE b(y)', variants: [] }
    ]
    const sql = codeQuestionFrom({ language: 'SQL', marks: 99, topic: '', exercise: { kind: 'predict', task: 'What?', hint: '', code: 'SELECT 1', output: '1', db: 'zoo' } }, dbs)!
    expect(sql.databases?.map((d) => d.name)).toEqual(['zoo'])
    expect(sql.marks).toBe(10)
    expect(codeQuestionFrom({ language: '', marks: 2, topic: '', exercise: { kind: 'predict', task: 'x', hint: '', code: 'print(1)', output: '1' } }, undefined)).toBeNull()
  })

  it('marks without running by the key parts, all or nothing', async () => {
    const right = await markCodeQuestion(write, { type: 'code', code: 'def double(n):\n    return n + n', blanks: [], output: '' }, null)
    expect(right.mark.verdict).toBe('correct')
    expect(marksGot(write, right.mark)).toBe(4)
    const blank = await markCodeQuestion(write, { type: 'code', code: write.exercise.kind === 'write' ? write.exercise.starter : '', blanks: [], output: '' }, null)
    expect(blank.mark.verdict).toBe('incorrect')
    expect(marksGot(write, blank.mark)).toBe(0)
  })

  it('counts in a test’s marks and summary, with its answer in words', () => {
    expect(courseTestMarks(write)).toBe(4)
    expect(courseTestSummary({ questions: [write] })).toBe('1 coding · 4 marks')
    expect(rightAnswer(write)).toContain('return n * 2')
    expect(codeAnswerText(write, { code: 'def double(n): return 2*n', blanks: [], output: '' })).toBe('def double(n): return 2*n')
  })
})

// ---------------------------------------------------------------------------
// With the database: diagnostics, sureness, re-checks, coding questions and coding examples

let dir: string
let svc: typeof import('../../src/main/services/course')
let cram: typeof import('../../src/main/services/cram')
let ex: typeof import('../../src/main/services/examples')
let mastery: typeof import('../../src/main/services/mastery')
let closeDb: () => void
const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-mastery-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  cram = await import('../../src/main/services/cram')
  ex = await import('../../src/main/services/examples')
  mastery = await import('../../src/main/services/mastery')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('cram with the topic map', () => {
  it('runs a diagnostic, counts guesses, re-checks, and writes coding questions', { timeout: 30_000 }, async () => {
    const course = svc.createCourse({ name: 'Quantum', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    const titles = mastery.courseTopicTitles(svc.getCourse(course.id))
    expect(titles.length).toBeGreaterThan(0)

    // Nothing marked: every topic untested.
    const empty = mastery.topicMap(course.id)
    expect(empty.marked).toBe(false)
    expect(empty.topics.every((t) => t.state === 'untested')).toBe(true)

    // The diagnostic: one multiple choice question a topic, and a line saying so.
    const d = await cram.writeCramPaper(course.id, { minutes: 45, day: null, diagnostic: true }, ctx())
    const diag = cram.getCram(course.id).papers.find((p) => p.id === d.paperId)!
    expect(diag.diagnostic).toBe(true)
    expect(diag.questions).toHaveLength(Math.min(20, titles.length))
    expect(diag.questions.every((q) => q.type === 'mcq')).toBe(true)
    expect(diag.why).toMatch(/diagnostic/)

    // Hand it in: the first right but guessed, the rest right and sure.
    const answers = diag.questions.map((_, i) => ({ got: 1, of: 1, answer: 'x', feedback: '', ...(i === 0 ? { sure: 'guess' as const } : {}) }))
    const saved = cram.saveCramResult(course.id, diag.id, { score: 0, total: 0, at: '', seconds: 60, answers })
    expect(saved.papers.find((p) => p.id === diag.id)!.result!.answers[0].sure).toBe('guess')
    const map = mastery.topicMap(course.id)
    expect(map.marked).toBe(true)
    expect(map.due).toBe(diag.questions.length)

    // The next paper re-checks some of them (the guess first), says why, and has coding questions.
    cram.saveCramSetup(course.id, { kinds: ['mcq', 'code'] })
    const next = await cram.writeCramPaper(course.id, { minutes: 30, day: null }, ctx())
    const p2 = cram.getCram(course.id).papers.find((p) => p.id === next.paperId)!
    const shape = paperShape(30, ['mcq', 'code'], true)
    expect(p2.questions.filter((q) => q.type === 'code')).toHaveLength(shape.code.length)
    expect(p2.questions.filter((q) => q.type === 'mcq')).toHaveLength(shape.mcq)
    expect(p2.rechecks?.filter(Boolean).length).toBeGreaterThan(0)
    expect(p2.rechecks).toContain(`${diag.id}:0`)
    expect(p2.why).toMatch(/re-check/)
    const code = p2.questions.find((q) => q.type === 'code') as CourseTestCode
    expect(code.language).toBe('Python')
  })

  it('writes coding questions into an end-of-course test, with coding examples kept apart', { timeout: 30_000 }, async () => {
    const course = svc.createCourse({ name: 'Code', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())

    ex.setTypedExamples(course.id, 'Explain X. [4 marks]')
    ex.setTypedExamples(course.id, 'Write a function that reverses a list. [3 marks]', 'code')
    ex.addExamples(course.id, [{ kind: 'text', name: 'lab.md', data: 'Fix this loop.' }], 'code')
    const exam = ex.examplesForAI(course.id)
    expect(exam.text).toContain('Explain X')
    expect(exam.text).not.toContain('reverses a list')
    const both = ex.testExamplesForAI(course.id, undefined, true)
    expect(both.text).toContain('Explain X')
    expect(both.text).toMatch(/CODING EXAMPLE QUESTIONS[\s\S]*reverses a list[\s\S]*Fix this loop/)
    both.done()

    const setup = { ...(await import('../../src/shared/course')).defaultCourseTestSetup(), kinds: ['mcq', 'code'] as ('mcq' | 'code')[], mcqCount: 3, codeCount: 2 }
    await svc.planCourseTest(course.id, setup, ctx())
    const draft = svc.getCourse(course.id).test_draft!
    expect(draft.plan!.questions.map((q) => q.kind)).toEqual(['mcq', 'mcq', 'mcq', 'code', 'code'])
    const r = await svc.writeCourseTest(course.id, draft, ctx())
    const { listTests } = await import('../../src/main/services/courseTestStore')
    const t = listTests(course.id).find((x) => x.id === r.testId)!
    expect(t.questions.filter((q) => q.type === 'code')).toHaveLength(2)
    expect(courseTestSummary(t)).toMatch(/^3 multiple choice and 2 coding · 9 marks$/)
  })
})
