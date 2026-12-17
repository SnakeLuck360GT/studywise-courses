import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { blankCount, checkBlanks, checkCode, checkOutput, cleanWalkthrough, mixedIndexes, pickExercise, scratchIndexes, type AiWalkthrough, type Exercise } from '../../src/shared/walkthrough'

let dir: string
let svc: typeof import('../../src/main/services/course')
let walk: typeof import('../../src/main/services/walkthrough')
let share: typeof import('../../src/main/services/weekShare')
let ai: typeof import('../../src/main/ai')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-walk-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  walk = await import('../../src/main/services/walkthrough')
  share = await import('../../src/main/services/weekShare')
  ai = await import('../../src/main/ai')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

const write: Extract<Exercise, { kind: 'write' }> = {
  kind: 'write',
  task: 'Write sumTo(n).',
  hint: '',
  starter: 'int sumTo(int n) {\n}',
  solution: 'int sumTo(int n) { int t = 0; for (int i = 1; i <= n; i++) t += i; return t; }',
  must: [
    { any: ['for(', 'while('], why: 'uses a loop' },
    { any: ['return'], why: '' }
  ],
  must_not: [{ any: ['return 10;'], why: 'doesn’t hard-code the answer' }]
}

describe('checking walkthrough answers', () => {
  it('compares output line by line, forgiving trailing spaces and saying when only spacing is off', () => {
    expect(checkOutput('1\n2\n3', '1\n2\n3\n\n').ok).toBe(true)
    expect(checkOutput('1\n2\n3', '1  \r\n2\n3').ok).toBe(true)
    const spaced = checkOutput('0 2 4', '0  2 4')
    expect(spaced).toMatchObject({ ok: true, close: true })
    expect(checkOutput('Hello', 'hello')).toMatchObject({ ok: false, close: true })
    expect(checkOutput('10', '6').ok).toBe(false)
    expect(checkOutput('', '').ok).toBe(true)
  })
  it('marks each blank, however it’s spaced, accepting the alternatives', () => {
    const blanks = [
      { answer: '<=', accept: [] },
      { answer: 'i++', accept: ['++i', 'i += 1'] }
    ]
    expect(checkBlanks(blanks, ['<=', 'i+=1'])).toMatchObject({ ok: true, blanks: [true, true] })
    expect(checkBlanks(blanks, ['<', ' ++i '])).toMatchObject({ ok: false, blanks: [false, true], message: '1 of 2 right.' })
  })
  it('looks for the key pieces of code whatever the spacing, and flags what shouldn’t be there', () => {
    const ok = checkCode(write, 'int sumTo(int n) {\n  int total = 0;\n  for (int k = 1; k <= n; ++k) total += k;\n  return total;\n}')
    expect(ok.ok).toBe(true)
    expect(ok.found).toEqual(['uses a loop', '`return`'])
    const hard = checkCode(write, 'int sumTo(int n) { return 10; }')
    expect(hard.ok).toBe(false)
    expect(hard.missing).toEqual(['uses a loop', 'Shouldn’t have: doesn’t hard-code the answer'])
    expect(checkCode(write, '   ').message).toMatch(/Write some code/)
  })
  it('won’t pass a fix-the-bug answer that changes nothing', () => {
    const fix: Extract<Exercise, { kind: 'fix' }> = { kind: 'fix', task: 't', hint: '', starter: 'for (i = 0; i < 4; i++)', solution: 'for (i = 0; i <= 4; i++)', must: [{ any: ['<=4'], why: 'includes 4' }], must_not: [{ any: ['<4;'], why: 'the bug' }] }
    expect(checkCode(fix, 'for (i = 0;  i < 4; i++)').message).toMatch(/as it was/)
    expect(checkCode(fix, 'for (i = 0; i <= 4; i++)').ok).toBe(true)
  })
  it('picks either exercise at random', () => {
    expect(pickExercise(2, () => 0.1)).toBe(0)
    expect(pickExercise(2, () => 0.9)).toBe(1)
    expect(pickExercise(1, () => 0.9)).toBe(0)
  })
})

describe('tidying what Claude writes', () => {
  const step = (exercises: unknown[]) => ({ title: 'Loops', topic: '', explain: 'How loops work.', code: 'x', output: '', exercises })
  it('drops exercises that can’t be asked, and steps left with none', () => {
    const w = cleanWalkthrough({
      language: ' C++ ',
      title: 'T',
      intro: '',
      steps: [
        step([
          // Two blanks but one answer: dropped.
          { kind: 'fill', task: 't', hint: '', code: 'a ___ b ___', blanks: [{ answer: 'x', accept: [] }] },
          // The "bug" is the fix: dropped.
          { kind: 'fix', task: 't', hint: '', starter: 'a  = 1', solution: 'a = 1', must: [], must_not: [] },
          { kind: 'predict', task: 't', hint: '', code: 'print(1)', output: '1\n' }
        ]),
        step([{ kind: 'write', task: '', hint: '', starter: '', solution: 'x', must: [], must_not: [] }])
      ]
    } as AiWalkthrough)
    expect(w.language).toBe('C++')
    expect(w.steps).toHaveLength(1)
    expect(w.steps[0].exercises.map((e) => e.kind)).toEqual(['predict'])
  })
  it('keeps at most two exercises a step, of different kinds', () => {
    const p = (n: number) => ({ kind: 'predict', task: 't', hint: '', code: `print(${n})`, output: String(n) })
    const f = { kind: 'fill', task: 't', hint: '', code: 'a ___ b', blanks: [{ answer: '=', accept: [] }] }
    const w = cleanWalkthrough({ language: '', title: '', intro: '', steps: [step([p(1), p(2), f, { ...f }])] } as AiWalkthrough)
    expect(w.steps[0].exercises.map((e) => e.kind)).toEqual(['predict', 'fill'])
    expect(blankCount('x ___ y _____ z __init__')).toBe(2)
  })
  it('keeps up to three from-scratch drills on top, and the random pick sees only the first', () => {
    const p = { kind: 'predict', task: 't', hint: '', code: 'print(1)', output: '1' }
    const d = (n: number) => ({ kind: 'scratch', task: `drill ${n}`, hint: '', solution: `putStrLn "${n}"`, must: [{ any: ['putStrLn'], why: 'prints a line' }], must_not: [] })
    const noAnswer = { kind: 'scratch', task: 'no answer', hint: '', solution: ' ', must: [], must_not: [] }
    const w = cleanWalkthrough({ language: '', title: '', intro: '', steps: [step([d(1), p, noAnswer, d(2), d(3), d(4)])] } as AiWalkthrough)
    const ex = w.steps[0].exercises
    expect(ex.map((e) => e.kind)).toEqual(['predict', 'scratch', 'scratch', 'scratch'])
    expect(scratchIndexes(ex)).toEqual([1, 2, 3])
    expect(mixedIndexes(ex)).toEqual([0, 1])
    // A step with only drills is still a step.
    expect(cleanWalkthrough({ language: '', title: '', intro: '', steps: [step([d(1)])] } as AiWalkthrough).steps).toHaveLength(1)
  })
  it('checks a from-scratch drill for its key pieces, from an empty editor', () => {
    const drill: Extract<Exercise, { kind: 'scratch' }> = { kind: 'scratch', task: 'Print Hello.', hint: '', solution: 'main = putStrLn "Hello"', must: [{ any: ['putStrLn', 'print'], why: 'prints it' }], must_not: [] }
    expect(checkCode(drill, '').ok).toBe(false)
    expect(checkCode(drill, 'putStrLn  "Hello"').ok).toBe(true)
    expect(checkCode(drill, 'show "Hello"')).toMatchObject({ ok: false, missing: ['prints it'] })
  })
})

describe('coding walkthroughs (mock AI)', () => {
  it('writes a walkthrough for any week, saves progress and reviews code', async () => {
    const course = svc.createCourse({ name: 'Programming', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())

    // No course setting to turn on first, and no language to give: Claude reads it off the slides (the mock answers C++ only when asked to work it out).
    expect((await walk.writeWalkthrough(w.id, ctx())).steps).toBe(2)
    const wt = svc.getCourse(course.id).weeks[0].walkthrough!
    expect(wt.language).toBe('C++')
    expect(wt.steps[0].exercises.map((e) => e.kind)).toEqual(['predict', 'fill', 'scratch', 'scratch'])
    expect(wt.steps[1].exercises.map((e) => e.kind)).toEqual(['write', 'fix', 'scratch'])
    // Every drill passes the quick check with its own answer.
    for (const e of wt.steps.flatMap((s) => s.exercises)) if (e.kind === 'scratch') expect(checkCode(e, e.solution).ok).toBe(true)
    expect(wt.progress).toEqual({ step: 0, done: [] })

    // Progress: out-of-range and repeated steps are dropped.
    walk.saveWalkProgress(w.id, { step: 1, done: [1, 0, 1, 7, -1] })
    expect(svc.getCourse(course.id).weeks[0].walkthrough!.progress).toMatchObject({ step: 1, done: [0, 1] })

    // The exercises the mock wrote pass the app's own checks with their answers.
    const [predict, fill] = wt.steps[0].exercises
    if (predict.kind === 'predict') expect(checkOutput(predict.output, '0 2 4').ok).toBe(true)
    if (fill.kind === 'fill') expect(checkBlanks(fill.blanks, fill.blanks.map((b) => b.answer)).ok).toBe(true)
    const [wr, fx] = wt.steps[1].exercises
    if (wr.kind === 'write') expect(checkCode(wr, wr.solution).ok).toBe(true)
    if (fx.kind === 'fix') {
      expect(checkCode(fx, fx.solution).ok).toBe(true)
      expect(checkCode(fx, fx.starter).ok).toBe(false)
    }

    // Claude reviews code you wrote (write, fix and from-scratch drills).
    expect((await walk.reviewCode(w.id, 1, 2, 'total += 5;')).feedback).toBeTruthy()
    const good = await walk.reviewCode(w.id, 1, 0, 'int sumTo(int n) {\n  int t = 0;\n  for (int i = 1; i <= n; i++) t += i;\n  return t;\n}')
    expect(good.pass).toBe(true)
    const bad = await walk.reviewCode(w.id, 1, 0, 'int sumTo(int n) {\n}')
    expect(bad.pass).toBe(false)
    expect(bad.issues[0].line).toBe(2)
    expect((await walk.reviewCode(w.id, 1, 0, '  ')).pass).toBe(false)
    await expect(walk.reviewCode(w.id, 0, 0, 'x')).rejects.toThrow(/Only code you write/)
    await expect(walk.reviewCode(w.id, 9, 0, 'x')).rejects.toThrow(/isn’t in the walkthrough/)

    // Shared weeks take the walkthrough without your progress, and progress doesn't count as a change to publish.
    const before = share.weekContentHash(w.id)
    walk.saveWalkProgress(w.id, { step: 0, done: [0] })
    expect(share.weekContentHash(w.id)).toBe(before)
    const file = join(dir, 'week.studyweek')
    await share.exportWeek(w.id, file)
    const r = await share.importWeek(file, { courseId: course.id })
    const copy = svc.getCourse(course.id).weeks.find((x) => x.id === r.weekId)!
    expect(copy.walkthrough!.steps).toHaveLength(2)
    expect(copy.walkthrough!.progress).toEqual({ step: 0, done: [] })

    walk.deleteWalkthrough(w.id)
    expect(svc.getCourse(course.id).weeks[0].walkthrough).toBeNull()
  })

  it('writes one topic’s own walkthrough, separate from the week’s', { timeout: 20_000 }, async () => {
    const course = svc.createCourse({ name: 'Programming topics', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    const week = () => svc.getCourse(course.id).weeks[0]
    const [a, b] = week().topics
    const hash = share.weekContentHash(w.id)
    const meta: Record<string, unknown>[] = []
    // A topic that isn't written yet can have one too, from its slides.
    expect((await walk.writeWalkthrough(w.id, { ...ctx(), meta: (m: Record<string, unknown>) => void meta.push(m) }, '', a.id)).steps).toBe(2)
    expect(meta[0]).toMatchObject({ weekId: w.id, topicId: a.id })
    expect(week().topics[0].walkthrough!.steps).toHaveLength(2)
    expect(week().walkthrough).toBeNull()
    expect(week().topics[1].walkthrough).toBeNull()
    // Only a new walkthrough counts as a change to publish, not your progress in it.
    const after = share.weekContentHash(w.id)
    expect(after).not.toBe(hash)
    walk.saveWalkProgress(w.id, { step: 1, done: [0, 9] }, a.id)
    expect(week().topics[0].walkthrough!.progress).toMatchObject({ step: 1, done: [0] })
    expect(share.weekContentHash(w.id)).toBe(after)
    expect(() => walk.saveWalkProgress(w.id, { step: 0, done: [] }, b.id)).toThrow(/This topic has no/)
    expect(() => walk.saveWalkProgress(w.id, { step: 0, done: [] })).toThrow(/This week has no/)
    expect((await walk.reviewCode(w.id, 1, 2, 'total += 5;', a.id)).feedback).toBeTruthy()
    // Both at once, each with its own progress; writing the topic's notes leaves it alone.
    await walk.writeWalkthrough(w.id, ctx())
    expect(week().walkthrough!.progress).toEqual({ step: 0, done: [] })
    expect(week().topics[0].walkthrough!.progress).toMatchObject({ step: 1, done: [0] })
    await svc.writeTopic(a.id, ctx())
    expect(week().topics[0]).toMatchObject({ status: 'ready', walkthrough: { progress: { step: 1 } } })
    // Shared without your progress.
    const file = join(dir, 'topic-walk.studyweek')
    await share.exportWeek(w.id, file)
    const r = await share.importWeek(file, { courseId: course.id })
    const copy = svc.getCourse(course.id).weeks.find((x) => x.id === r.weekId)!
    expect(copy.topics[0].walkthrough!.progress).toEqual({ step: 0, done: [] })
    expect(copy.topics[1].walkthrough).toBeNull()
    walk.deleteWalkthrough(w.id, a.id)
    expect(week().topics[0].walkthrough).toBeNull()
    expect(week().walkthrough).not.toBeNull()
  })

  it('sends the language, the step count and the week’s material', () => {
    const p = ai.renderPrompt({ task: 'course_walkthrough', vars: { module: 'Programming', week: 'Week 3', language: 'Java', steps: 'about 6', topics: '- Loops', files: 'w3.pdf', source_text: 'SLIDES' } })
    expect(p.prompt).toContain('Language: Java')
    expect(p.prompt).toContain('Steps: about 6')
    expect(p.prompt).toContain('SLIDES')
    expect(p.system).toMatch(/THE QUICK CHECK/)
    expect(p.system).toMatch(/FIVE KINDS OF EXERCISE/)
    expect(p.system).toMatch(/"scratch": write a small piece of code from memory/)
  })
})

describe('walkthroughs count', () => {
  it('pays experience once a step and for finishing, counts coding topics as done, and catches up on earlier ones', { timeout: 20_000 }, async () => {
    const { getDb } = await import('../../src/main/db')
    const profile = await import('../../src/main/services/profile')
    const course = svc.createCourse({ name: 'Coding XP', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    const topics = svc.listTopics(course.id)
    const [code, theory, ...rest] = topics
    const setNotes = (id: string, title: string, notes: string) =>
      getDb()
        .prepare("UPDATE topics SET content = ?, status = 'ready' WHERE id = ?")
        .run(JSON.stringify({ title, goal: '', sections: [{ heading: 'A', notes, figure: null, questions: [] }], check: [] }), id)
    setNotes(code.id, code.plan.title, 'Like this:\n```cpp\nint x = 1;\n```')
    setNotes(theory.id, theory.plan.title, 'Light comes in packets called photons.')
    await walk.writeWalkthrough(w.id, ctx())
    const wt = svc.getCourse(course.id).weeks.find((x) => x.id === w.id)!.walkthrough!
    wt.steps[0].topic = code.plan.title
    wt.steps[1].topic = theory.plan.title
    getDb().prepare('UPDATE weeks SET walkthrough = ? WHERE id = ?').run(JSON.stringify(wt), w.id)
    const xp = (like: string) => (getDb().prepare('SELECT COALESCE(SUM(xp), 0) n FROM profile_events WHERE id LIKE ?').get(like) as { n: number }).n
    const topic = (id: string) => svc.listTopics(course.id).find((t) => t.id === id)!
    const key = `${w.id}:${wt.written_at}`

    // A step done: 5 XP, and the coding topic it's on counts as done (with its own topic XP); the theory one doesn't.
    walk.saveWalkProgress(w.id, { step: 1, done: [0] })
    expect(xp(`walkstep:${key}:%`)).toBe(5)
    expect(topic(code.id).progress.done).toBe(true)
    expect(xp(`topic:${code.id}`)).toBe(50)
    // Every step: the finishing bonus. A topic with no code in it still needs going through.
    walk.saveWalkProgress(w.id, { step: 2, done: [0, 1] })
    expect(xp(`walkstep:${key}:%`)).toBe(10)
    expect(xp(`walk:${key}`)).toBe(40)
    expect(topic(theory.id).progress.done).toBe(false)
    // Going through again pays nothing more.
    walk.saveWalkProgress(w.id, { step: 0, done: [] })
    walk.saveWalkProgress(w.id, { step: 2, done: [0, 1] })
    expect(xp(`walk%${key}%`)).toBe(50)

    // Catching up (walkthroughs done before this counted): the experience, undated, and coding topics done; the week is learnt once every topic is.
    getDb().prepare("DELETE FROM profile_events WHERE kind = 'walk'").run()
    for (const t of rest) svc.saveProgress(t.id, { ...t.progress, done: true })
    setNotes(theory.id, theory.plan.title, '```cpp\ncout << "photon";\n```')
    expect(svc.getCourse(course.id).weeks.find((x) => x.id === w.id)!.learnt).toBe(false)
    walk.catchUpWalkthroughs()
    expect(topic(theory.id).progress.done).toBe(true)
    expect(svc.getCourse(course.id).weeks.find((x) => x.id === w.id)!.learnt).toBe(true)
    profile.checkIn()
    expect(xp(`walk%${key}%`)).toBe(50)
    expect((getDb().prepare("SELECT DISTINCT at FROM profile_events WHERE kind = 'walk'").all() as { at: string }[]).map((r) => r.at)).toEqual(['2000-01-01T00:00:00.000Z'])
  })

  it('answers a request for help with a step', async () => {
    const course = svc.createCourse({ name: 'Coding help', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    await walk.writeWalkthrough(w.id, ctx())
    let streamed = ''
    const r = await walk.walkHelp(w.id, 1, 0, 'hint', { attempt: 'int sumTo(int n) {}', history: [{ role: 'me', content: 'hi' }] }, (t) => (streamed += t))
    expect(r.text).toMatch(/hint for this exercise/)
    expect((await walk.walkHelp(w.id, 0, null, 'Why does the loop stop at 3?', {}, () => {})).text).toMatch(/Why does the loop stop/)
    await expect(walk.walkHelp(w.id, 9, 0, 'hint', {}, () => {})).rejects.toThrow(/isn’t in the walkthrough/)
  })
})
