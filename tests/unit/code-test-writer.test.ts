import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AiCodeTest,
  blankAnswer,
  cleanCodeTestSetup,
  codeTestQuestionsFrom,
  kindCounts,
  markCodeAnswer,
  savedCodeTestSummary,
  sourceOf,
  type CodeTestQuestion
} from '../../src/shared/codeTest'
import { isCodeExercise } from '../../src/shared/walkthrough'

// Coding tests Claude writes from the weeks you pick: what goes into the
// prompt (weeks, notes, kinds, count, difficulty, example questions), what
// comes back, and keeping goes at them (a go in progress, finished goes).

let dir: string
let svc: typeof import('../../src/main/services/course')
let tests: typeof import('../../src/main/services/codeTests')
let examples: typeof import('../../src/main/services/examples')
let mock: typeof import('../../src/main/ai/mock')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-codetest-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  tests = await import('../../src/main/services/codeTests')
  examples = await import('../../src/main/services/examples')
  mock = await import('../../src/main/ai/mock')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })
const lastPrompt = () => mock.mockPrompts.course_code_test!.at(-1)!
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/** A course with two weeks, each with a notes file of its own. */
async function course(name: string, week1: string, week2: string) {
  const c = svc.createCourse({ name, level: 'first-year' })
  const w1 = svc.addWeek(c.id, 'Week 1')
  const w2 = svc.addWeek(c.id, 'Week 2')
  const f1 = join(dir, `${name}-w1.md`)
  const f2 = join(dir, `${name}-w2.md`)
  writeFileSync(f1, week1)
  writeFileSync(f2, week2)
  await svc.addFiles(w1.id, [f1])
  await svc.addFiles(w2.id, [f2])
  return { c, w1, w2 }
}

describe('setting up a coding test', () => {
  it('shares the questions out between the kinds as evenly as they go', () => {
    expect(kindCounts(['predict', 'write'], 5)).toEqual({ predict: 3, write: 2 })
    expect(kindCounts(['write', 'fix', 'fill', 'predict'], 10)).toEqual({ write: 3, fix: 3, fill: 2, predict: 2 })
    expect(kindCounts(['scratch'], 3)).toEqual({ scratch: 3 })
    expect(kindCounts(['write', 'fix', 'fill'], 2)).toEqual({ write: 1, fix: 1 })
  })
  it('puts an odd setup right', () => {
    const s = cleanCodeTestSetup({ kinds: ['write', 'nope' as never, 'write'], count: 999, minutes: 7, difficulty: 'impossible' as never, examples: 1 as never })
    expect(s).toMatchObject({ kinds: ['write'], count: 20, minutes: 20, difficulty: 'medium', examples: true, weekIds: [] })
    expect(cleanCodeTestSetup(null).kinds).toEqual(['write', 'fix', 'fill', 'predict'])
  })
  it('keeps only usable questions of the kinds asked, tied to the week they name, at most the count', () => {
    const ai = AiCodeTest.parse({
      databases: [
        { name: 'a', setup: 'CREATE TABLE t (x INT);', variants: ['INSERT INTO t VALUES (1);'] },
        { name: 'b', setup: 'CREATE TABLE u (y INT);', variants: ['INSERT INTO u VALUES (2);'] }
      ],
      questions: [
        { week: 'week 2', language: 'SQL', exercise: { kind: 'write', db: 'b', task: 'Get y.', solution: 'SELECT y FROM u;' } },
        { week: 'Week 1', language: 'SQL', exercise: { kind: 'fill', task: 'Fill', code: 'SELECT ___ FROM t;', blanks: [{ answer: 'x' }] } },
        { week: 'Week 9', language: 'SQL', exercise: { kind: 'write', task: 'No answer', solution: '' } },
        { week: 'Week 1', language: 'SQL', exercise: { kind: 'write', task: 'Get x.', solution: 'SELECT x FROM t;' } },
        { week: 'Week 1', language: 'SQL', exercise: { kind: 'write', task: 'One too many.', solution: 'SELECT 1;' } }
      ]
    })
    const qs = codeTestQuestionsFrom(ai, { weeks: [{ id: 'w1', label: 'Week 1' }, { id: 'w2', label: 'Week 2' }], kinds: ['write'], count: 2 })
    expect(qs.map((q) => q.q)).toEqual(['Get y.', 'Get x.'])
    expect(qs[0]).toMatchObject({ weekId: 'w2', week: 'Week 2', language: 'SQL' })
    // Only the database it uses goes with it.
    expect(qs[0].databases!.map((d) => d.name)).toEqual(['b'])
  })
})

describe('Claude writing a coding test', () => {
  it('writes from only the weeks picked, with their notes, the kinds and count asked, at the difficulty, like your examples', async () => {
    const { c, w2 } = await course('Python', 'Week one is about print statements and variables.', 'Week two is about for loops and range(). Unique marker: LOOPY-42.')
    examples.setTypedExamples(c.id, 'Q1. Write a function evens(xs) returning the even numbers. [4 marks]', 'code')
    examples.addExamples(c.id, [{ kind: 'image', name: 'past-paper.png', data: PNG }], 'code')
    const r = await tests.writeCodeTest(c.id, { weekIds: [w2.id], kinds: ['predict', 'write'], count: 5, minutes: 30, difficulty: 'hard', examples: true, instructions: 'Mostly nested loops please' }, ctx())
    const p = lastPrompt()
    // The week picked, and its notes; not the other week's.
    expect(p).toContain('- Week 2')
    expect(p).not.toContain('- Week 1')
    expect(p).toContain('LOOPY-42')
    expect(p).not.toContain('print statements and variables')
    // Exactly the kinds and how many of each.
    expect(p).toContain('3 × "predict"')
    expect(p).toContain('2 × "write"')
    expect(p).not.toMatch(/× "(fix|fill|scratch)"/)
    expect(p).toContain('Questions: 5')
    // The difficulty's rules, not the others'.
    expect(p).toContain('HARD (the hardest')
    expect(p).not.toContain('EASY. Each question')
    // The example questions: the typed ones, and the screenshot attached for Claude to read.
    expect(p).toContain('evens(xs)')
    expect(p).toMatch(/code-example-1\.png/)
    // What else you asked.
    expect(p).toContain('Mostly nested loops please')

    const t = tests.getCodeTest(r.testId)
    expect(r.questions).toBe(5)
    expect(t.questions).toHaveLength(5)
    expect(t.questions.filter((q) => q.exercise.kind === 'predict')).toHaveLength(3)
    expect(t.questions.filter((q) => q.exercise.kind === 'write')).toHaveLength(2)
    expect(t.questions.every((q) => q.weekId === w2.id && q.language === 'Python')).toBe(true)
    // The mock writes its questions at the difficulty it was asked for, in the examples' style.
    expect(t.questions.every((q) => q.exercise.task.startsWith('[Hard] (like your examples)'))).toBe(true)
    expect(t.setup).toMatchObject({ weekIds: [w2.id], kinds: ['predict', 'write'], count: 5, minutes: 30, difficulty: 'hard', examples: true })
    expect(t.attempts).toEqual([])
    expect(t.progress).toBeNull()
  })

  it('asks differently at each difficulty, and leaves examples out when not asked', async () => {
    const { c } = await course('Easy Python', 'Lists and append.', 'Dictionaries.')
    examples.setTypedExamples(c.id, 'EXAMPLE-SHOULD-NOT-SHOW', 'code')
    const r = await tests.writeCodeTest(c.id, { weekIds: [], kinds: ['scratch'], count: 3, difficulty: 'easy', examples: false }, ctx())
    const p = lastPrompt()
    expect(p).toContain('EASY. Each question tests ONE idea')
    expect(p).not.toContain('HARD (the hardest')
    expect(p).not.toContain('EXAMPLE-SHOULD-NOT-SHOW')
    expect(p).toContain('None: write them like a university coding exam')
    // No weeks picked: all of them.
    expect(p).toContain('- Week 1')
    expect(p).toContain('- Week 2')
    const t = tests.getCodeTest(r.testId)
    expect(t.questions.map((q) => q.exercise.kind)).toEqual(['scratch', 'scratch', 'scratch'])
    expect(t.questions[0].exercise.task).toMatch(/^\[Easy\] /)

    await tests.writeCodeTest(c.id, { kinds: ['fix'], count: 1, difficulty: 'medium' }, ctx())
    expect(lastPrompt()).toContain('MEDIUM (exam standard)')
  })

  it('won’t copy examples there aren’t, or write from weeks with nothing in them', async () => {
    const { c } = await course('No examples', 'a', 'b')
    await expect(tests.writeCodeTest(c.id, { examples: true }, ctx())).rejects.toThrow(/no coding example questions/)
    const empty = svc.createCourse({ name: 'Empty', level: 'first-year' })
    svc.addWeek(empty.id, 'Week 1')
    await expect(tests.writeCodeTest(empty.id, {}, ctx())).rejects.toThrow(/no notes or files/)
  })

  it('writes SQL questions on example databases when the notes are SQL', async () => {
    const { c, w1 } = await course('Databases', 'SELECT name FROM staff WHERE pay > 10; the WHERE clause filters rows.', 'Joins.')
    const r = await tests.writeCodeTest(c.id, { weekIds: [w1.id], kinds: ['write', 'fill', 'fix'], count: 3, difficulty: 'medium' }, ctx())
    const t = tests.getCodeTest(r.testId)
    expect(t.questions.map((q) => q.language)).toEqual(['SQL', 'SQL', 'SQL'])
    expect(t.questions.every((q) => q.databases?.[0]?.name === 'shop')).toBe(true)
  })
})

describe('sitting a coding test', () => {
  it('keeps a go in progress to carry on with, then the finished go with its score', async () => {
    const { c } = await course('Goes', 'Loops.', 'More loops.')
    const { testId } = await tests.writeCodeTest(c.id, { kinds: ['write', 'predict'], count: 2, difficulty: 'easy' }, ctx())
    const t = tests.getCodeTest(testId)
    const answers = t.questions.map((q) => blankAnswer(q.exercise))
    answers[1] = { ...answers[1], output: '3\n1' }
    const progress = { answers, variants: [0, 0], at: 1, started_at: '2026-12-12T10:00:00.000Z', used: 95, saved_at: '2026-12-12T10:01:35.000Z' }
    expect(tests.saveCodeTestProgress(testId, progress).progress).toEqual(progress)
    // Quit by accident: it's still there.
    expect(tests.getCodeTest(testId).progress).toMatchObject({ at: 1, used: 95 })
    expect(() => tests.saveCodeTestProgress(testId, { ...progress, answers: answers.slice(0, 1) })).toThrow(/doesn’t match/)

    const done = tests.finishCodeTest(testId, {
      started_at: progress.started_at,
      at: '2026-12-12T10:05:00.000Z',
      score: 99,
      total: 99,
      seconds: 300,
      ran: false,
      answers,
      results: [
        { ok: false, message: 'Not answered.', ran: false },
        { ok: true, message: 'Exactly right.', ran: false }
      ]
    })
    // The score comes from the results, not what was sent.
    expect(done.attempt).toMatchObject({ score: 1, total: 2 })
    expect(done.test.progress).toBeNull()
    expect(done.test.attempts).toHaveLength(1)

    // Sit it again: a second go, and the summary tracks the latest and the best.
    tests.finishCodeTest(testId, { ...done.attempt, results: done.attempt.results.map((x) => ({ ...x, ok: false })) })
    const s = savedCodeTestSummary(tests.getCodeTest(testId))
    expect(s.goes).toBe(2)
    expect(s.last!.score).toBe(0)
    expect(s.best!.score).toBe(1)
  })

  it('lists a course’s tests newest first, and renames and deletes them', async () => {
    const { c } = await course('List', 'a', 'b')
    const a = await tests.writeCodeTest(c.id, { kinds: ['scratch'], count: 1, difficulty: 'easy' }, ctx())
    await new Promise((r) => setTimeout(r, 5))
    const b = await tests.writeCodeTest(c.id, { kinds: ['scratch'], count: 1, difficulty: 'hard' }, ctx())
    expect(tests.listCodeTests(c.id).map((t) => t.id)).toEqual([b.testId, a.testId])
    expect(tests.renameCodeTest(a.testId, '  Mock exam  ').name).toBe('Mock exam')
    tests.deleteCodeTest(b.testId)
    expect(tests.listCodeTests(c.id).map((t) => t.id)).toEqual([a.testId])
    expect(() => tests.getCodeTest(b.testId)).toThrow(/isn’t there/)
  })

  it('marks a written question’s answers without running them when there’s no add-on', async () => {
    const { c } = await course('Marking', 'a', 'b')
    const { testId } = await tests.writeCodeTest(c.id, { kinds: ['write', 'fix', 'fill', 'predict', 'scratch'], count: 5, difficulty: 'medium' }, ctx())
    const qs = tests.getCodeTest(testId).questions
    const right = (q: CodeTestQuestion) => {
      const e = q.exercise
      const a = blankAnswer(e)
      if (isCodeExercise(e)) return { ...a, code: e.solution }
      if (e.kind === 'fill') return { ...a, blanks: e.blanks.map((b) => b.answer) }
      return { ...a, output: e.kind === 'predict' ? e.output : '' }
    }
    for (const q of qs) {
      expect((await markCodeAnswer(sourceOf(q), right(q), null)).check.ok).toBe(true)
      expect((await markCodeAnswer(sourceOf(q), blankAnswer(q.exercise), null)).check.ok).toBe(false)
    }
  })
})
