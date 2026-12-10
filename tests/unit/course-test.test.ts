import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { courseTestCounts, courseTestExamples, courseTestSummary, defaultCourseTestSetup, planTotals, type CourseTestSetup } from '../../src/shared/course'

let dir: string
let svc: typeof import('../../src/main/services/course')
let tests: typeof import('../../src/main/services/courseTests')
let ai: typeof import('../../src/main/ai')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-coursetest-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  tests = await import('../../src/main/services/courseTests')
  ai = await import('../../src/main/ai')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })
const setup = (s: Partial<CourseTestSetup> = {}): CourseTestSetup => ({ ...defaultCourseTestSetup(), ...s })

describe('end-of-course test helpers', () => {
  it('counts only the kinds picked, within limits', () => {
    expect(courseTestCounts({ kinds: ['mcq'], mcqCount: 12, essayCount: 3 })).toEqual({ mcq: 12, essay: 0, code: 0 })
    expect(courseTestCounts({ kinds: ['mcq', 'essay'], mcqCount: 999, essayCount: 3 })).toEqual({ mcq: 60, essay: 3, code: 0 })
    expect(courseTestCounts({ kinds: [], mcqCount: 5, essayCount: 5 })).toEqual({ mcq: 0, essay: 0, code: 0 })
    expect(courseTestCounts({ kinds: ['code'], mcqCount: 5, essayCount: 5, codeCount: 99 })).toEqual({ mcq: 0, essay: 0, code: 20 })
  })
  it('puts typed and uploaded examples together, and cuts off very long ones', () => {
    expect(courseTestExamples({ examples: '  ', exampleFiles: [] })).toBe('')
    const both = courseTestExamples({ examples: 'Q1. What is X?', exampleFiles: [{ name: 'past-paper.md', text: '# 2023\nExplain Y. [6 marks]' }] })
    expect(both).toContain('### Typed in\nQ1. What is X?')
    expect(both).toContain('### From past-paper.md\n# 2023')
    expect(courseTestExamples({ examples: 'x'.repeat(500), exampleFiles: [] }, 100)).toMatch(/cut off\)$/)
  })
  it('totals a plan in marks: one per multiple choice, an essay’s own marks', () => {
    expect(planTotals({ questions: [{ kind: 'mcq', topic: '', focus: 'a', marks: 1 }, { kind: 'essay', topic: '', focus: 'b', marks: 6 }] })).toEqual({ mcq: 1, essay: 1, code: 0, marks: 7 })
  })
})

describe('end-of-course test (mock AI)', () => {
  it('plans to the counts asked, lets you change the plan, writes to it, and keeps scores', async () => {
    const course = svc.createCourse({ name: 'Quantum', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    expect(svc.getCourse(course.id).tests).toEqual([])

    const s = setup({ kinds: ['mcq', 'essay'], mcqCount: 5, essayCount: 2, examples: 'Explain why X happens. [4 marks]' })
    expect((await svc.planCourseTest(course.id, s, ctx())).questions).toBe(7)
    const draft = svc.getCourse(course.id).test_draft!
    // The examples move to the course (kept for its test and cram papers), out of the setup.
    expect(draft.setup.examples).toBe('')
    const { listExamples } = await import('../../src/main/services/examples')
    expect(listExamples(course.id).map((e) => e.data)).toEqual([s.examples])
    expect(draft.plan!.questions.filter((q) => q.kind === 'mcq')).toHaveLength(5)
    expect(draft.plan!.questions.filter((q) => q.kind === 'essay')).toHaveLength(2)
    // It saw the examples, and topics come back as the course's titles.
    expect(draft.plan!.style.essay).toMatch(/Like your examples/)
    expect(draft.plan!.questions[0].topic).toBe('What the photoelectric effect is')
    // Not written yet.
    expect(svc.getCourse(course.id).tests).toEqual([])

    // You change it: drop two multiple choice, make an essay worth 6, add your own.
    const plan = draft.plan!
    const edited = {
      ...plan,
      questions: [...plan.questions.slice(2, 5), { ...plan.questions[5], marks: 6 }, plan.questions[6], { kind: 'essay' as const, topic: 'Anything', focus: 'Compare wave and particle models', marks: 3 }]
    }
    svc.saveCourseTestDraft(course.id, { setup: draft.setup, plan: edited })
    expect(svc.getCourse(course.id).test_draft!.plan!.questions).toHaveLength(6)

    const written = await svc.writeCourseTest(course.id, { setup: draft.setup, plan: edited }, ctx())
    expect(written.questions).toBe(6)
    const test = tests.getCourseTest(written.testId)
    expect(test.name).toBe('Test 1')
    expect(test.questions.map((q) => q.type)).toEqual(['mcq', 'mcq', 'mcq', 'explain', 'explain', 'explain'])
    const essays = test.questions.filter((q) => q.type === 'explain')
    // One mark-scheme point per mark the plan gave it.
    expect(essays.map((q) => (q.type === 'explain' ? q.points.length : 0))).toEqual([6, 4, 3])
    expect(essays[2].topic).toBe('Anything')
    expect(svc.courseTestTotal(test)).toBe(3 + 6 + 4 + 3)
    expect(courseTestSummary(test)).toBe('3 multiple choice and 3 essays · 16 marks')
    // The plan stays, to start the next test from.
    expect(svc.getCourse(course.id).test_draft!.plan!.questions).toHaveLength(6)

    // Writing another keeps the first.
    const second = await svc.writeCourseTest(course.id, { setup: draft.setup, plan: edited }, ctx())
    expect(svc.getCourse(course.id).tests.map((t) => t.name)).toEqual(['Test 2', 'Test 1'])

    tests.deleteCourseTest(second.testId)
    expect(svc.getCourse(course.id).tests.map((t) => t.id)).toEqual([written.testId])
    expect(svc.getCourse(course.id).test_draft).not.toBeNull()
  })

  it('needs a kind of question and a planned week', async () => {
    const course = svc.createCourse({ name: 'Empty', level: 'first-year' })
    await expect(svc.planCourseTest(course.id, setup(), ctx())).rejects.toThrow(/Plan some weeks/)
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    await expect(svc.planCourseTest(course.id, setup({ kinds: [] }), ctx())).rejects.toThrow(/Pick multiple choice/)
    await expect(svc.writeCourseTest(course.id, { setup: setup(), plan: null }, ctx())).rejects.toThrow(/Plan the test first/)
  })

  it('sends the examples, the plan and the notes when writing', () => {
    const p = ai.renderPrompt({
      task: 'course_test_write',
      vars: { module: 'Quantum', plan: '1. Essay, 4 marks · Topic · Explain X', style: 'Essay: like the examples', difficulty: 'Hard.', examples: '### Typed in\nDiscuss Y. [10]', source_text: 'NOTES' }
    })
    expect(p.prompt).toContain('1. Essay, 4 marks · Topic · Explain X')
    expect(p.prompt).toContain('Discuss Y. [10]')
    expect(p.prompt).toContain('NOTES')
    expect(p.system).toMatch(/LOOK LIKE THE EXAMPLES/)
  })
})
