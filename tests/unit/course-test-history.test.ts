import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defaultCourseTestSetup, type CourseTestQuestion } from '../../src/shared/course'
import { attemptFrom, dealOrder, dealtQuestion, groupMistakes, mistakeLog, mistakesForPrompt, testInfo, weekForTopic, type CourseTestProgress, type SavedCourseTest } from '../../src/shared/courseTests'

// End-of-course tests are kept: a go in progress is saved, each finished go is
// kept with what you guessed, wrong or guessed questions make a log by week and
// topic, and Claude writes a revision guide (a note) from it.

let dir: string
let svc: typeof import('../../src/main/services/course')
let tests: typeof import('../../src/main/services/courseTests')
let ai: typeof import('../../src/main/ai')
let db: typeof import('../../src/main/db')

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-testhistory-'))
  process.env.STUDYWISE_DATA_DIR = dir
  db = await import('../../src/main/db')
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  tests = await import('../../src/main/services/courseTests')
  ai = await import('../../src/main/ai')
})
afterAll(() => {
  db?.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

const mcq = (topic: string, n: number): CourseTestQuestion => ({ type: 'mcq', q: `Question ${n}?`, options: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, hint: '', why: `Because ${n}.`, topic })
const essay = (topic: string): CourseTestQuestion => ({ type: 'explain', q: 'Explain it. [2 marks]', model: 'A model answer.', points: ['Point one', 'Point two'], hint: '', why: '', topic })
const fakeTest = (questions: CourseTestQuestion[], attempts: SavedCourseTest['attempts'] = []): SavedCourseTest => ({
  id: 't1',
  course_id: 'c1',
  name: 'Test 1',
  setup: defaultCourseTestSetup(),
  questions,
  written_at: '2026-01-01T00:00:00.000Z',
  attempts,
  progress: null,
  updated_at: ''
})

describe('dealing and finishing a go', () => {
  it('deals multiple choice first with options shuffled, essays last, and maps answers back', () => {
    const qs = [essay('A'), mcq('A', 1), mcq('B', 2)]
    let n = 0
    const order = dealOrder(qs, () => ((n += 0.37) % 1))
    expect(order.map((o) => o.i).slice(-1)).toEqual([0])
    expect(order.slice(0, 2).map((o) => o.i).sort()).toEqual([1, 2])
    const first = order[0]
    const shown = dealtQuestion(qs[first.i], first.options)
    expect(shown.type === 'mcq' && shown.options[shown.answer]).toBe('right')

    // Answer the first wrong (guessed), the second right, skip the essay.
    const wrongIndex = shown.type === 'mcq' ? (shown.answer + 1) % 4 : 0
    const second = dealtQuestion(qs[order[1].i], order[1].options)
    const p: CourseTestProgress = {
      started_at: 'start',
      saved_at: '',
      order,
      at: 3,
      slots: {
        0: { answer: { type: 'multiple_choice', index: wrongIndex }, mark: { score: 0, verdict: 'wrong', by: 'code' }, hint: false, guessed: true },
        1: { answer: { type: 'multiple_choice', index: second.type === 'mcq' ? second.answer : 0 }, mark: { score: 10, verdict: 'correct', by: 'code' }, hint: false, guessed: false }
      }
    }
    const a = attemptFrom({ questions: qs }, p, 'a1', 'end')
    expect(a.score).toBe(1)
    expect(a.total).toBe(4)
    expect(a.answers[0]).toMatchObject({ i: first.i, got: 0, of: 1, guessed: true })
    expect(a.answers[0].answer).not.toBe('right')
    expect(a.answers[1]).toMatchObject({ got: 1, answer: 'right' })
    expect(a.answers[2]).toMatchObject({ i: 0, got: 0, of: 2, answer: '' })
  })
})

describe('the log of questions to revise', () => {
  const weeks = [
    { id: 'w1', label: 'Week 1', topics: ['Photons', 'Work function'] },
    { id: 'w2', label: 'Week 2', topics: ['Spectra'] }
  ]
  it('finds a topic’s week by title, also for linked topics', () => {
    expect(weekForTopic('work FUNCTION', weeks)?.label).toBe('Week 1')
    expect(weekForTopic('Unknown + Spectra', weeks)?.label).toBe('Week 2')
    expect(weekForTopic('Nope', weeks)).toBeNull()
  })

  it('keeps wrong and guessed questions, one per question, by week and topic, and says when you’ve since got one right', () => {
    const qs = [mcq('Spectra', 1), mcq('Photons', 2), mcq('Work function', 3), essay('Photons')]
    const t = fakeTest(qs, [
      {
        id: 'a1',
        started_at: '',
        at: '2026-01-02',
        score: 1,
        total: 5,
        answers: [
          { i: 0, got: 0, of: 1, answer: 'wrong a', feedback: '', guessed: false },
          { i: 1, got: 1, of: 1, answer: 'right', feedback: '', guessed: true },
          { i: 2, got: 1, of: 1, answer: 'right', feedback: '', guessed: false },
          { i: 3, got: 0, of: 2, answer: 'Something vague', feedback: 'Missed both points', guessed: false }
        ]
      },
      {
        id: 'a2',
        started_at: '',
        at: '2026-01-03',
        score: 3,
        total: 5,
        answers: [
          { i: 0, got: 1, of: 1, answer: 'right', feedback: '', guessed: false },
          { i: 1, got: 1, of: 1, answer: 'right', feedback: '', guessed: true },
          { i: 2, got: 1, of: 1, answer: 'right', feedback: '', guessed: false },
          { i: 3, got: 1, of: 2, answer: 'Half of it', feedback: 'Missed point two', guessed: false }
        ]
      }
    ])
    const log = mistakeLog([t], weeks)
    // Q3 (always right, never guessed) isn't in it; Week 1's topics come first, in topic order.
    expect(log.map((m) => [m.week, m.topic, m.i])).toEqual([
      ['Week 1', 'Photons', 1],
      ['Week 1', 'Photons', 3],
      ['Week 2', 'Spectra', 0]
    ])
    const [guess, essayItem, fixed] = log
    expect(guess).toMatchObject({ status: 'guessed', guessed: 2, wrong: 0, goes: 2 })
    expect(essayItem).toMatchObject({ status: 'wrong', wrong: 2 })
    expect(essayItem.lastMiss.answer).toBe('Half of it')
    // Wrong the first time, right the second: still logged, but marked as since got right.
    expect(fixed).toMatchObject({ status: 'fixed', wrong: 1 })
    expect(fixed.lastMiss.answer).toBe('wrong a')

    expect(groupMistakes(log).map((w) => [w.week, w.topics.map((x) => x.topic)])).toEqual([
      ['Week 1', ['Photons']],
      ['Week 2', ['Spectra']]
    ])
    const text = mistakesForPrompt(log)
    expect(text).toContain('## Week 1')
    expect(text).toContain('### Topic: Photons')
    expect(text).toMatch(/GUESSED/)
    expect(text).toMatch(/WRONG \(1\/2 marks\)/)
    expect(text).toContain('Mark scheme:\n- Point one\n- Point two')
    expect(text).toContain("Marker's feedback: Missed point two")
    expect(text).toContain('I picked: wrong a')
    expect(text).toContain('Right answer: right')
  })

  it('sums up a test for the course page', () => {
    const t = fakeTest([mcq('A', 1), essay('A')], [
      { id: 'a', started_at: '', at: '1', score: 2, total: 3, answers: [] },
      { id: 'b', started_at: '', at: '2', score: 1, total: 3, answers: [] }
    ])
    const info = testInfo({ ...t, progress: { started_at: '', saved_at: 'x', order: [{ i: 0 }, { i: 1 }], at: 1, slots: { 0: { answer: null, mark: { score: 10, verdict: 'correct', by: 'code' }, hint: false, guessed: false } } } })
    expect(info).toMatchObject({ mcq: 1, essay: 1, marks: 3, goes: 2, best: { score: 2 }, last: { score: 1 }, progress: { answered: 1, of: 2 } })
  })
})

describe('kept tests (mock AI)', () => {
  it('saves a go in progress, keeps finished goes with guesses, logs mistakes and writes a revision guide as a note', async () => {
    const course = svc.createCourse({ name: 'Quantum', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    const s = { ...defaultCourseTestSetup(), kinds: ['mcq' as const], mcqCount: 3 }
    await svc.planCourseTest(course.id, s, ctx())
    const draft = svc.getCourse(course.id).test_draft!
    const { testId } = await svc.writeCourseTest(course.id, draft, ctx())
    const t = tests.getCourseTest(testId)
    expect(t.questions).toHaveLength(3)
    expect(tests.revisionLog(course.id)).toEqual([])

    // Start a go, answer one (wrong, and say it was a guess), leave.
    const order = dealOrder(t.questions)
    const q0 = dealtQuestion(t.questions[order[0].i], order[0].options)
    const wrong = q0.type === 'mcq' ? (q0.answer + 1) % q0.options.length : 0
    const progress: CourseTestProgress = {
      started_at: new Date().toISOString(),
      saved_at: '',
      order,
      at: 1,
      slots: { 0: { answer: { type: 'multiple_choice', index: wrong }, mark: { score: 0, verdict: 'wrong', by: 'code' }, hint: false, guessed: true } }
    }
    tests.saveTestProgress(testId, progress)
    // Carry on later: it's all there, and the course page knows.
    expect(tests.getCourseTest(testId).progress).toMatchObject({ at: 1, order })
    expect(svc.getCourse(course.id).tests[0].progress).toMatchObject({ answered: 1, of: 3 })

    // Answer the rest right (one a guess), and finish.
    const done: CourseTestProgress = { ...progress, at: 3, slots: { ...progress.slots } }
    for (const pos of [1, 2]) {
      const q = dealtQuestion(t.questions[order[pos].i], order[pos].options)
      done.slots[pos] = { answer: { type: 'multiple_choice', index: q.type === 'mcq' ? q.answer : 0 }, mark: { score: 10, verdict: 'correct', by: 'code' }, hint: false, guessed: pos === 2 }
    }
    const finished = tests.finishCourseTest(testId, done)
    expect(finished.progress).toBeNull()
    expect(finished.attempts).toHaveLength(1)
    expect(finished.attempts[0]).toMatchObject({ score: 2, total: 3 })
    expect(svc.getCourse(course.id).tests[0]).toMatchObject({ goes: 1, last: { score: 2, total: 3 }, progress: null })

    const log = tests.revisionLog(course.id)
    expect(log.map((m) => m.status).sort()).toEqual(['guessed', 'wrong'])
    expect(log.every((m) => m.week === 'Week 1')).toBe(true)

    // Unsay the guess after the go: it leaves the log.
    const guessed = log.find((m) => m.status === 'guessed')!
    tests.setGuessed(testId, finished.attempts[0].id, guessed.i, false)
    expect(tests.revisionLog(course.id).map((m) => m.status)).toEqual(['wrong'])

    // A revision guide from the log: a note in the course's "Revision guides" folder.
    const r = await tests.writeRevisionGuide(course.id, { keys: [], testId: null, instructions: '' }, ctx())
    expect(r.questions).toBe(1)
    const repo = await import('../../src/main/db/repo')
    const note = repo.getNote(r.noteId)
    expect(note.title).toMatch(/^Revision guide · /)
    expect(note.content).toContain('## What to fix first:')
    expect(note.content).toContain('## Test yourself:')
    const folder = repo.listFolders('note').find((f) => f.id === note.folder_id)!
    expect(folder.name).toBe('Revision guides')
    expect(tests.revisionGuides(course.id).map((g) => g.note_id)).toEqual([r.noteId])
    // It was sent the question, what was picked, and the notes on its topic.
    const { mockPrompts } = await import('../../src/main/ai/mock')
    const sent = mockPrompts.course_revision_guide!.at(-1)!
    expect(sent).toContain('I picked:')
    expect(sent).toContain('### Topic:')
    expect(sent).toContain('<source>')

    // A guide whose note you deleted drops off the list.
    repo.deleteNote(r.noteId)
    expect(tests.revisionGuides(course.id)).toEqual([])

    // Rename and nothing-to-revise.
    expect(tests.renameCourseTest(testId, '  Mock exam ').name).toBe('Mock exam')
    await expect(tests.writeRevisionGuide(course.id, { keys: ['nope'], testId: null, instructions: '' }, ctx())).rejects.toThrow(/nothing to revise/)
  })

  it('turns the one test a course had before into its first kept test, with its scores', () => {
    const course = svc.createCourse({ name: 'Old one', level: '' })
    const old = { setup: defaultCourseTestSetup(), questions: [mcq('A', 1)], written_at: '2025-05-01T10:00:00.000Z', last: { score: 0, total: 1, at: '2025-05-03' }, best: { score: 1, total: 1, at: '2025-05-02' } }
    db.getDb().prepare('UPDATE courses SET test = ? WHERE id = ?').run(JSON.stringify(old), course.id)
    const list = svc.getCourse(course.id).tests
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'Test 1', goes: 2, best: { score: 1 }, last: { score: 0 } })
    expect((db.getDb().prepare('SELECT test FROM courses WHERE id = ?').get(course.id) as { test: string | null }).test).toBeNull()
    // Asking again doesn't make another.
    expect(svc.getCourse(course.id).tests).toHaveLength(1)
  })

  it('sends the mistakes and the notes to the revision-guide prompt', () => {
    const p = ai.renderPrompt({ task: 'course_revision_guide', vars: { module: 'Quantum', count: '2', summary: '1 got wrong, 1 guessed', mistakes: '## Week 1\n\n### Topic: Photons\n\nQ1. WRONG', source_text: 'NOTES' } })
    expect(p.mode).toBe('markdown')
    expect(p.prompt).toContain('### Topic: Photons')
    expect(p.prompt).toContain('NOTES')
    expect(p.system).toMatch(/DIAGNOSE FIRST/)
    expect(p.system).toMatch(/Test yourself/)
  })
})
