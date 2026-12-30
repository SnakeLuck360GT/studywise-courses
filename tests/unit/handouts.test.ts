// Handouts: tidying what Claude writes, the lesson's steps, sharing without
// your marks, merging goes from two devices, and handing in: on this computer,
// through a temporary link, and from a printed question's code. The upload parts
// run against the real studywise-server when it's checked out next to this repo.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanHandout, exampleAsked, exampleDone, earlierGoes, handoutFinished, handoutMisses, handoutProgress, handoutReach, handoutScores, handoutSteps, handoutUnits, isKnown, isRight, isWordy, markable, questionLabels, sectionHeading, sharedHandout, type AiHandout, type HandoutQuestion } from '../../src/shared/handout'
import { progressFrom } from '../../src/shared/progressMerge'
import { parseTyped, typedPage } from '../../src/shared/worksheet'

const SERVER = resolve('../studywise-server')
const hasServer = existsSync(join(SERVER, 'lib/drops.js')) && existsSync(join(SERVER, 'node_modules'))
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const png = Buffer.from(PNG.split(',')[1], 'base64')
const T = '2026-01-01T00:00:00.000Z'
const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

const blank = { title: '', md: '', hint: '', stem: '', parts: [], steps: [], answer: '' }
const part = (q: string, points = ['Method: a', 'Accuracy: b']) => ({ q, working: 'work', answer: '1', points })
const ai = (blocks: unknown[]): AiHandout => ({ title: 'Sorting', aims: [' Sort ', ''], blocks: blocks as AiHandout['blocks'] })

describe('a handout as Claude sends it', () => {
  it('is tidied: numbers and letters Claude added go, empty blocks and unmarkable questions go', () => {
    const h = cleanHandout(
      ai([
        { ...blank, type: 'heading', title: '1. Insertion sort' },
        { ...blank, type: 'notes', md: '  ' },
        { ...blank, type: 'box', md: 'Stable' },
        { ...blank, type: 'question', kind: 'practice', parts: [part('a) Sort it'), part('(b) Again', [])] },
        { ...blank, type: 'question', parts: [{ q: 'No answer', working: '', answer: '', points: [] }] }
      ]),
      'Topic',
      T
    )!
    expect(h.blocks.map((b) => b.type)).toEqual(['heading', 'box', 'question'])
    expect(h.blocks[0]).toEqual({ type: 'heading', text: 'Insertion sort' })
    expect(h.aims).toEqual(['Sort'])
    const q = h.blocks[2] as HandoutQuestion
    expect(q.parts.map((p) => p.q)).toEqual(['Sort it', 'Again'])
    // A part with no mark scheme is worth its answer.
    expect(q.parts[1].points).toEqual(['Accuracy: 1'])
    expect(cleanHandout(ai([{ ...blank, type: 'notes', md: 'x' }]), 'T', T)).toBeNull()
  })
  it('numbers questions within their section, and steps stop at each one', () => {
    const q = (kind: string) => ({ ...blank, type: 'question', kind, parts: [part('q')] })
    const h = cleanHandout(ai([{ ...blank, type: 'heading', title: 'A' }, { ...blank, type: 'notes', md: 'n' }, { ...blank, type: 'example', stem: 'Solve it', steps: [{ say: 'Step 1: Start here', working: 'x = 1' }, { say: '', working: ' ' }], answer: '1' }, q('practice'), q('practice'), { ...blank, type: 'heading', title: 'B' }, q('practice'), { ...blank, type: 'notes', md: 'end' }]), 'T', T)!
    expect([...questionLabels(h.blocks).values()]).toEqual(['Worked Example 1.1', 'Practice 1.1', 'Practice 1.2', 'Practice 2.1'])
    expect(handoutSteps(h.blocks)).toEqual([
      // A worked example is something to read, on the way to the first question.
      { section: 'A', read: [0, 1, 2], question: 3 },
      { section: 'A', read: [], question: 4 },
      { section: 'B', read: [5], question: 6 },
      { section: 'B', read: [7], question: null }
    ])
    expect(h.blocks[2]).toEqual({ type: 'example', stem: 'Solve it', steps: [{ say: 'Start here', working: 'x = 1' }], answer: '1' })
    expect(exampleAsked(h, 2)).toMatchObject({ answer: 'Step 1. Start here\n\nx = 1\n\nAnswer: 1', points: [] })
    expect(exampleAsked(h, 3)).toBeNull()
    expect(markable(h, 2)).toEqual([])
    expect(JSON.parse(sharedHandout(JSON.stringify(h))!).blocks).toEqual(h.blocks)
    expect(markable(h, 4)).toHaveLength(1)
    expect(markable(h, 4)[0]).toMatchObject({ block: 4, q: { points: ['Method: a', 'Accuracy: b'] } })
    expect(markable(h)).toHaveLength(3)
    expect(markable(h, 0)).toEqual([])
  })
  it('is finished once every question’s been tried, whatever the marks, and says when they’re low', () => {
    const q = { ...blank, type: 'question', kind: 'practice', parts: [part('q', ['1', '2', '3', '4', '5'])] }
    const h = cleanHandout(ai([q, q]), 'T', T)!
    const go = (n: number) => ({ got: Array.from({ length: n }, (_, i) => i), read: '', feedback: '', at: T, goes: 1 })
    const after = (a: number, b?: number) => handoutFinished({ ...h, results: { 0: go(a), ...(b === undefined ? {} : { 1: go(b) }) } })
    expect(handoutFinished(h)).toBeNull()
    expect(after(5)).toBeNull()
    expect(after(0, 0)).toEqual({ percent: 0, level: 'weak' })
    expect(after(4, 0)).toEqual({ percent: 40, level: 'weak' })
    expect(after(5, 0)).toEqual({ percent: 50, level: 'shaky' })
    expect(after(5, 2)).toEqual({ percent: 70, level: 'good' })
  })
  it('is finished without its exam questions, unless they’re all it has', () => {
    const q = (kind: string) => ({ ...blank, type: 'question', kind, parts: [part('q')] })
    const go = { got: [0], read: '', feedback: '', at: T, goes: 1 }
    const h = cleanHandout(ai([q('practice'), q('exam')]), 'T', T)!
    expect(handoutFinished({ ...h, results: { 0: go } })).toEqual({ percent: 50, level: 'shaky' })
    // Getting the exam one doesn't change how the topic went, and doing only that finishes nothing.
    expect(handoutFinished({ ...h, results: { 0: go, 1: { ...go, got: [0, 1] } } })!.percent).toBe(50)
    expect(handoutFinished({ ...h, results: { 1: go } })).toBeNull()
    expect(handoutProgress({ ...h, results: { 1: go } })).toEqual({ right: 0, tried: 0, total: 1, extra: 1 })
    const exams = cleanHandout(ai([q('exam'), q('exam')]), 'T', T)!
    expect(handoutFinished({ ...exams, results: { 0: go } })).toBeNull()
    expect(handoutFinished({ ...exams, results: { 0: go, 1: go } })).not.toBeNull()
  })
  it('matches worked examples to the topic’s sections in order, and only ticks as far as you’ve done', () => {
    const ex = (stem: string) => ({ ...blank, type: 'example', stem, steps: [{ say: 'Go', working: '1' }], answer: '1' })
    const q = (kind: string) => ({ ...blank, type: 'question', kind, parts: [part('q')] })
    const sec = (heading: string, notes: string) => ({ heading, notes })
    const sections = [sec('What is a queue?', 'A queue holds nodes.'), sec('Depth-first search', 'Daughters go at the front.'), sec('Breadth-first search', 'Daughters go at the back.'), sec('Heuristics', 'An estimate orders promising nodes.')]
    const h = cleanHandout(ai([{ ...blank, type: 'notes', md: 'A queue. Depth-first puts daughters at the front.' }, ex('Trace depth-first search'), q('practice'), { ...blank, type: 'heading', title: 'Breadth-first search' }, { ...blank, type: 'notes', md: 'Daughters at the back.' }, ex('Trace breadth-first'), q('practice'), { ...blank, type: 'notes', md: 'A heuristic is an estimate of the promising nodes.' }, ex('Use the heuristic'), q('exam')]), 'T', T)!
    expect(handoutUnits(h.blocks, sections)).toEqual([{ block: 1, from: 0, to: 2 }, { block: 5, from: 2, to: 3 }, { block: 8, from: 3, to: 4 }])
    const on = { on: true, at: T }
    const go = { got: [], read: '', feedback: '', at: T, goes: 1 }
    expect(handoutReach(h, sections, 0)).toBe(0)
    expect(handoutReach({ ...h, ticks: { 1: on } }, sections, 0)).toBe(2)
    // Trying the question after it does the same, for one done on paper.
    expect(handoutReach({ ...h, results: { 2: go } }, sections, 0)).toBe(2)
    // A later one waits for the ones before, however you cover those.
    expect(handoutReach({ ...h, ticks: { 5: on } }, sections, 0)).toBe(0)
    expect(handoutReach({ ...h, ticks: { 5: on } }, sections, 2)).toBe(3)
    // The last section waits for the questions, and an exam question isn't one of those.
    expect(handoutReach({ ...h, ticks: { 1: on, 5: on, 8: on } }, sections, 0)).toBe(3)
    // Never back from where you'd got to.
    expect(handoutReach({ ...h, ticks: { 1: on } }, sections, 3)).toBe(3)
    // Fewer sections than examples: ticked with the last example on it.
    const two = sections.slice(1, 3)
    const units = handoutUnits(h.blocks, two)
    expect(units.map((u) => u.to - u.from).reduce((a, b) => a + b)).toBe(2)
    expect(units.at(-1)!.to).toBe(2)
    expect(handoutUnits(h.blocks, [])).toEqual([])
  })
  it('leaves out the questions of a section you know, but not ones you tried anyway', () => {
    const head = (title: string) => ({ ...blank, type: 'heading', title })
    const q = { ...blank, type: 'question', kind: 'practice', parts: [part('q')] }
    const h = cleanHandout(ai([q, head('A'), { ...blank, type: 'example', stem: 's', steps: [{ say: 'Go', working: '1' }], answer: '1' }, q, head('B'), q]), 'T', T)!
    const on = { on: true, at: T }
    const go = { got: [0], read: '', feedback: '', at: T, goes: 1 }
    expect([0, 1, 3, 5].map((i) => sectionHeading(h.blocks, i))).toEqual([-1, 1, 1, 4])
    expect(isKnown({ ...h, known: { 1: on } }, 0)).toBe(false)
    expect(handoutProgress({ ...h, known: { 1: on } })).toMatchObject({ total: 2, tried: 0 })
    expect(handoutProgress({ ...h, known: { 1: { ...on, on: false } } })).toMatchObject({ total: 3 })
    expect(exampleDone({ ...h, known: { 1: on } }, 2)).toBe(true)
    expect(handoutFinished({ ...h, known: { 1: on, 4: on } })).toBeNull()
    expect(handoutFinished({ ...h, known: { 1: on, 4: on }, results: { 0: go } })).toEqual({ percent: 50, level: 'shaky' })
    expect(handoutFinished({ ...h, known: { 1: on }, results: { 0: { ...go, got: [0, 1] }, 3: { ...go, got: [] }, 5: { ...go, got: [0, 1] } } })!.percent).toBe(66)
    // Knowing all of it finishes it, with no marks to go by.
    const all = cleanHandout(ai([head('A'), q]), 'T', T)!
    expect(handoutFinished({ ...all, known: { 0: on } })).toEqual({ percent: null, level: 'good' })
    expect(JSON.parse(sharedHandout(JSON.stringify({ ...h, known: { 1: on } }))!).known).toBeUndefined()
  })
  it('knows which answers take words, so are worth sending to the marker', () => {
    expect(isWordy({ answer: '$3.3 \\times 10^{-19}$ J', points: ['a'] })).toBe(false)
    expect(isWordy({ answer: 'Merge sort', points: ['a'] })).toBe(false)
    expect(isWordy({ answer: '$5$', points: ['a', 'b'] })).toBe(true)
    expect(isWordy({ answer: 'Because each photon only gives its energy to one electron.', points: ['a'] })).toBe(true)
  })
  it('remembers what you missed after you get it right', () => {
    const h = cleanHandout(ai([{ ...blank, type: 'question', kind: 'practice', stem: 'Sort it', parts: [part('How?', ['one', 'two', 'three'])] }]), 'T', T)!
    const first = { got: [0], read: '', feedback: '', at: '2026-01-02', goes: 1 }
    const second = { got: [0, 1], read: '', feedback: '', at: '2026-01-03', goes: 2, ...earlierGoes(first) }
    const results = { 0: second }
    expect(handoutMisses({ ...h, results }).map((m) => [m.point, m.since])).toEqual([['three', false], ['two', true]])
    expect(handoutScores([{ title: 'T', handout: { ...h, results } }, { title: 'U', handout: h }])).toEqual([{ questions: [{ topic: 'T' }], result: { answers: [{ got: 2, of: 3 }] } }])
    let r = first as Parameters<typeof earlierGoes>[0]
    for (let i = 0; i < 9; i++) r = { ...first, ...earlierGoes(r) }
    expect(r!.earlier).toHaveLength(5)
  })
  it('is shared without your marks, and anything malformed is refused', () => {
    const h = cleanHandout(ai([{ ...blank, type: 'question', kind: 'exam', parts: [part('q')] }]), 'T', T)!
    const mine = { ...h, results: { 0: { got: [0], read: 'my working', feedback: '', at: T, goes: 1 } } }
    const shared = sharedHandout(JSON.stringify(mine))!
    expect(shared).not.toContain('my working')
    expect(JSON.parse(shared).results).toEqual({})
    for (const bad of [null, '', 'x', '{}', JSON.stringify({ ...h, blocks: [{ type: 'question', kind: 'exam', stem: '', parts: [] }] }), JSON.stringify({ ...h, blocks: [{ type: 'notes', md: 'x', hint: {} }, ...h.blocks] }), JSON.stringify({ ...h, blocks: [{ type: 'script' }] })]) expect(sharedHandout(bad)).toBeNull()
  })
  it('keeps the later go at each question from two devices, but not across a rewrite', () => {
    const go = (at: string, got: number[]) => ({ got, read: '', feedback: '', at, goes: 1 })
    const row = (results: object, written_at = T) => ({ id: 't', progress: '{}', handout: JSON.stringify({ title: '', aims: [], blocks: [1], written_at, results }) })
    const out = progressFrom('topics', row({ 1: go('2026-01-02', [0]), 2: go('2026-01-05', [1]) }), row({ 1: go('2026-01-03', [0, 1]), 2: go('2026-01-04', []) }))
    expect(JSON.parse(String(out.handout)).results).toEqual({ 1: go('2026-01-03', [0, 1]), 2: go('2026-01-05', [1]) })
    expect(progressFrom('topics', row({}), row({ 1: go('2026-01-03', [0]) }, '2026-02-01')).handout).toBeUndefined()
    // Ticks the same way: the later of ticking it and taking it back.
    const ticked = (ticks: object) => ({ id: 't', progress: '{}', handout: JSON.stringify({ title: '', aims: [], blocks: [1], written_at: T, results: {}, ticks }) })
    const on = (at: string, v = true) => ({ on: v, at })
    expect(JSON.parse(String(progressFrom('topics', ticked({ 1: on('2026-01-02') }), ticked({ 1: on('2026-01-03', false), 4: on('2026-01-01') })).handout)).ticks).toEqual({ 1: on('2026-01-03', false), 4: on('2026-01-01') })
    expect(progressFrom('topics', ticked({ 1: on('2026-01-02') }), row({})).handout).toBeUndefined()
    const known = (k: object) => ({ id: 't', progress: '{}', handout: JSON.stringify({ title: '', aims: [], blocks: [1], written_at: T, results: {}, known: k }) })
    expect(JSON.parse(String(progressFrom('topics', known({ 1: on('2026-01-02') }), known({ 1: on('2026-01-03', false) })).handout)).known).toEqual({ 1: on('2026-01-03', false) })
  })
})

let dir: string
let child: ChildProcess | null = null
let base = ''
let db: typeof import('../../src/main/db')
let hs: typeof import('../../src/main/services/handouts')
let hi: typeof import('../../src/main/services/handins')
let svc: typeof import('../../src/main/services/course')
let courseId: string

const until = async (ok: () => unknown, ms = 15_000) => {
  const end = Date.now() + ms
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('Timed out waiting')
    await new Promise((r) => setTimeout(r, 50))
  }
}
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
const count = (t: string) => (db.getDb().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
const handout = () => svc.getTopic('t0').handout!
/** What the phone does with a link. */
const send = async (id: string, files: Buffer[], note = '') => {
  const post = (p: string, body: BodyInit | undefined, type: string) => fetch(`${base}/api/drops/${id}${p}`, { method: 'POST', body, headers: { 'content-type': type } })
  for (const r of [await post('/clear', undefined, 'application/json')]) expect(r.status).toBe(200)
  for (const f of files) expect((await post('/files', new Uint8Array(f), 'application/octet-stream')).status).toBe(200)
  expect((await post('/send', JSON.stringify({ note }), 'application/json')).status).toBe(200)
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-handouts-'))
  process.env.STUDYWISE_DATA_DIR = dir
  process.env.STUDYWISE_HANDIN_POLL_MS = '150'
  db = await import('../../src/main/db')
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  hs = await import('../../src/main/services/handouts')
  hi = await import('../../src/main/services/handins')
  svc = await import('../../src/main/services/course')
  courseId = svc.createCourse({ name: 'Optics', level: 'first-year' }).id
  const w = svc.addWeek(courseId, 'Week 1')
  const content = { title: 'Photons', goal: 'g', sections: [{ heading: 'Basics', notes: 'Light comes in packets.', figure: null, questions: [] }], check: [] }
  db.getDb()
    .prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, content, status, updated_at) VALUES ('t0', ?, ?, 'w1t0', 0, ?, ?, 'ready', ?)")
    .run(courseId, w.id, JSON.stringify({ id: 'w1t0', title: 'Photons', goal: 'g', sections: ['Basics'], needs: [], sources: [] }), JSON.stringify(content), T)
  if (hasServer) {
    const port = await freePort()
    base = `http://127.0.0.1:${port}`
    child = spawn(process.env.NODE_BIN ?? 'node', ['server.js'], { cwd: SERVER, env: { PATH: process.env.PATH, HOME: dir, PORT: String(port), DATA_DIR: join(dir, 'server'), PUBLIC_URL: base }, stdio: 'ignore' })
    await until(() => fetch(`${base}/send`).then((r) => r.ok, () => false))
    const { setSetting } = await import('../../src/main/db/repo')
    setSetting('market.url', base)
    expect((await import('../../src/main/services/market')).marketUrl()).toBe(base)
  }
}, 30_000)
afterAll(() => {
  hi?.stopHandIns()
  child?.kill()
  db?.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

describe('a topic’s handout', () => {
  it('is written from the topic, and refuses a hand-in before there is one', async () => {
    expect(() => hi.submitHandIn({ kind: 'handout', id: 't0', block: null }, { pages: [{ name: 'p', data: PNG }] })).toThrow(/handout/)
    const r = await hs.writeHandout('t0', ctx())
    expect(r.questions).toBe(3)
    expect(handout().title).toBe('Photons')
    expect(handoutProgress(handout())).toEqual({ right: 0, tried: 0, total: 2, extra: 1 })
  })
  it('is marked from pages added on this computer, which go once it’s marked; another go gets it right', async () => {
    const i = handout().blocks.findIndex((b) => b.type === 'question')
    const of = { kind: 'handout' as const, id: 't0', block: i }
    expect(() => hi.submitHandIn(of, { pages: [] })).toThrow(/Add a photo/)
    expect(() => hi.submitHandIn({ ...of, block: 0 }, { pages: [{ name: 'p', data: PNG }] })).toThrow(/isn’t in the handout/)
    hi.submitHandIn(of, { pages: [{ name: 'p', data: PNG }] })
    await until(() => handout().results[i])
    expect(isRight(handout().blocks[i] as HandoutQuestion, handout().results[i])).toBe(false)
    await until(() => count('handins') === 0)
    expect(count('handin_pages')).toBe(0)
    hi.submitHandIn(of, { pages: [{ name: 'p', data: PNG }] })
    await until(() => handout().results[i].goes === 2)
    expect(isRight(handout().blocks[i] as HandoutQuestion, handout().results[i])).toBe(true)
    // It counts towards what you know.
    const { courseEvidence, handoutMissesText } = await import('../../src/main/services/mastery')
    const known = courseEvidence(courseId).filter((e) => e.topic === 'Photons')
    expect(known).toHaveLength(2)
    // The go that wasn't right counts too, and cram papers are told what was missed.
    expect(known[0].got).toBeLessThan(known[0].of)
    expect(known[1]).toMatchObject({ got: 2, of: 2 })
    expect(handoutMissesText(svc.getCourse(courseId), ['photons + Waves'])).toMatch(/^- Photons: missed ".+" on ".+" \(got it on a later go\)$/)
    expect(handoutMissesText(svc.getCourse(courseId), ['Waves'])).toBe('')
    // A mark corrected by hand.
    expect(hs.setHandoutMark('t0', i, [1, 1, 9]).results[i].got).toEqual([1])
    await until(() => count('handins') === 0)
  })
  it('can be marked by you, with no Claude, which ticks the topic off the same', () => {
    hs.resetHandout('t0')
    const was = svc.getTopic('t0').progress
    svc.saveProgress('t0', { ...was, done: false })
    const all = handout().blocks.flatMap((b, i) => (b.type === 'question' ? [i] : []))
    expect(() => hs.setHandoutMark('t0', 0, [0])).toThrow(/isn’t in the handout/)
    for (const i of all) hs.setHandoutMark('t0', i, [0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(handout().results[all[0]]).toMatchObject({ goes: 0, read: '', feedback: '' })
    expect(handoutProgress(handout()).right).toBe(all.length - 1)
    expect(svc.getTopic('t0').progress.done).toBe(true)
    hs.resetHandout('t0')
    svc.saveProgress('t0', { ...was, done: false })
  })
  it('ticks off the topic’s sections as you do the worked examples, and carries on from the app’s place', () => {
    const { content, progress } = svc.getTopic('t0')
    const put = (c: unknown) => db.getDb().prepare('UPDATE topics SET content = ? WHERE id = ?').run(JSON.stringify(c), 't0')
    const sec = (heading: string) => ({ heading, notes: heading, figure: null, questions: [] })
    put({ ...content, sections: [sec('Photon energy'), sec('The formula'), sec('The work function')] })
    svc.saveProgress('t0', { ...progress, done: false, section: 0, answered: 4 })
    const i = handout().blocks.findIndex((b) => b.type === 'example')
    expect(() => hs.tickHandoutExample('t0', 0, true)).toThrow(/isn’t in the handout/)
    hs.tickHandoutExample('t0', i, true)
    // The last section waits for the questions.
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 2, done: false, step: null, answered: 4 })
    hs.tickHandoutExample('t0', i, false)
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 0, done: false })
    // Gone on in the app since: taking the tick back leaves that alone.
    hs.tickHandoutExample('t0', i, true)
    svc.saveProgress('t0', { ...svc.getTopic('t0').progress, section: 1 })
    hs.tickHandoutExample('t0', i, false)
    expect(svc.getTopic('t0').progress.section).toBe(1)
    // Every practice question tried, the exam one not: done.
    const qs = handout().blocks.flatMap((b, n) => (b.type === 'question' && b.kind !== 'exam' ? [n] : []))
    hs.setHandoutMark('t0', qs[0], [])
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 2, done: false })
    for (const n of qs.slice(1)) hs.setHandoutMark('t0', n, [])
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 3, done: true })
    hs.resetHandout('t0')
    expect(handout().ticks).toEqual({})
    put(content)
    svc.saveProgress('t0', { ...progress, done: false, section: 0 })
  })
  it('keeps each go you mark yourself, with what you typed, and lets you correct it without that being a new go', () => {
    hs.resetHandout('t0')
    const i = handout().blocks.findIndex((b) => b.type === 'question')
    const first = hs.setHandoutMark('t0', i, [0], { read: ' my answer ' }).results[i]
    expect(first).toMatchObject({ got: [0], read: 'my answer', goes: 1, self: true })
    expect(hs.setHandoutMark('t0', i, []).results[i]).toMatchObject({ got: [], read: 'my answer', goes: 1, self: true })
    expect(hs.setHandoutMark('t0', i, [0, 1], { read: 'better' }).results[i]).toMatchObject({ got: [0, 1], read: 'better', goes: 2, earlier: [{ got: [] }] })
    hs.resetHandout('t0')
  })
  it('has a typed answer marked by the AI marker, like a photo', async () => {
    hs.resetHandout('t0')
    const i = handout().blocks.findIndex((b) => b.type === 'question')
    const of = { kind: 'handout' as const, id: 't0', block: i }
    expect(Buffer.from(parseTyped(typedPage('E = hf, naïve ✓').data)!, 'base64').toString('utf8')).toBe('E = hf, naïve ✓')
    expect(parseTyped(typedPage('').data)).toBeNull()
    expect(() => hi.submitHandIn(of, { pages: [typedPage('')] })).toThrow(/isn’t a photo/)
    hi.submitHandIn(of, { pages: [typedPage('E = hf')] })
    await until(() => handout().results[i])
    expect(handout().results[i]).toMatchObject({ goes: 1, got: [0] })
    expect(handout().results[i].self).toBeUndefined()
    await until(() => count('handins') === 0)
    hs.resetHandout('t0')
  })
  it('lets you tick a section as already known, which carries the topic on, and take it back', () => {
    const { content, progress } = svc.getTopic('t0')
    const week = () => svc.getCourse(courseId).weeks[0]
    const put = (c: unknown) => db.getDb().prepare('UPDATE topics SET content = ? WHERE id = ?').run(JSON.stringify(c), 't0')
    const sec = (heading: string) => ({ heading, notes: heading, figure: null, questions: [] })
    put({ ...content, sections: [sec('Photon energy'), sec('The formula'), sec('The work function')] })
    svc.saveProgress('t0', { ...progress, done: false, section: 1 })
    svc.setWeekTrack(week().id, { learnt: false })
    const [a, b] = handout().blocks.flatMap((x, i) => (x.type === 'heading' ? [i] : []))
    const q = handout().blocks.findIndex((x) => x.type === 'question')
    expect(() => hs.setHandoutKnown('t0', q, true)).toThrow(/isn’t in the handout/)
    // The second one has only an exam question, which nothing waits for.
    hs.setHandoutKnown('t0', b, true)
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 1, done: false })
    hs.setHandoutKnown('t0', b, false)
    // The first has every practice question, so knowing it finishes the topic, and the week with it.
    hs.setHandoutKnown('t0', a, true)
    expect(handoutProgress(handout())).toMatchObject({ total: 0 })
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 3, done: true })
    expect(week().learnt).toBe(true)
    // It isn't taken as marks.
    expect(handoutScores([{ title: 'T', handout: handout() }])).toEqual([])
    hs.setHandoutKnown('t0', a, false)
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 1, done: false })
    expect(week().learnt).toBe(false)
    // Tried since: taking the tick back keeps what those earned.
    hs.setHandoutKnown('t0', a, true)
    handout().blocks.forEach((x, i) => x.type === 'question' && x.kind === 'practice' && hs.setHandoutMark('t0', i, [0], { read: '' }))
    hs.setHandoutKnown('t0', a, false)
    expect(svc.getTopic('t0').progress).toMatchObject({ section: 3, done: true })
    hs.resetHandout('t0')
    expect(handout().known).toEqual({})
    put(content)
    svc.saveProgress('t0', { ...progress, done: false, section: 0 })
  })
  it('has a tutor who knows the question, and only for questions that exist', async () => {
    const i = handout().blocks.findIndex((b) => b.type === 'question')
    let said = ''
    const r = await hs.questionHelp({ kind: 'handout', id: 't0', index: i }, 'hint', [{ role: 'me', content: 'hi' }], (d) => (said += d))
    expect(r.text).toContain('pointer')
    // And a worked example can be asked about.
    expect((await hs.questionHelp({ kind: 'handout', id: 't0', index: handout().blocks.findIndex((b) => b.type === 'example') }, 'explain', [], () => {})).text).toContain('Explain')
    await expect(hs.questionHelp({ kind: 'handout', id: 't0', index: 0 }, 'hint', [], () => {})).rejects.toThrow(/isn’t in the handout/)
  })
  it('says when the upload server can’t be reached', async () => {
    const { setSetting, getSetting } = await import('../../src/main/db/repo')
    const was = getSetting('market.url', '')
    setSetting('market.url', 'http://127.0.0.1:9')
    await expect(hi.openDrop({ kind: 'handout', id: 't0', block: null })).rejects.toThrow(/Couldn’t reach 127\.0\.0\.1.*on this computer/)
    setSetting('market.url', was)
  })
})

describe.skipIf(!hasServer)('handing in from a phone', () => {
  const qs = () => handout().blocks.flatMap((b, i) => (b.type === 'question' ? [i] : []))
  it('through one link that follows the lesson, marked and deleted from everywhere', async () => {
    hs.resetHandout('t0')
    const [a, b] = qs()
    const { link } = await hi.openDrop({ kind: 'handout', id: 't0', block: a })
    const id = link.split('#')[1]
    const title = async () => ((await (await fetch(`${base}/api/drops/${id}`)).json()) as { title: string; online: boolean }).title
    expect(await title()).toBe('Practice 1.1: Photons')
    await send(id, [png, png], 'ran out of time')
    await until(() => handout().results[a])
    expect(handout().results[b]).toBeUndefined()
    // The next question: the same link, under its new name.
    expect((await hi.openDrop({ kind: 'handout', id: 't0', block: b })).link).toBe(link)
    expect(await title()).toBe('Practice 1.2: Photons')
    await send(id, [png])
    await until(() => handout().results[b])
    expect(handout().results[b].goes).toBe(1)
    await until(() => count('handins') === 0)
    // The computer moves the link on straight after: nothing's left there.
    await until(async () => !((await (await fetch(`${base}/api/drops/${id}`)).json()) as { sent: boolean }).sent)
  }, 40_000)
  it('all at once, on its own link with the PDF to open on an iPad', async () => {
    hs.resetHandout('t0')
    // Both practice questions came in through the last link, which was enough.
    expect(svc.getTopic('t0').progress.done).toBe(true)
    svc.saveProgress('t0', { ...svc.getTopic('t0').progress, done: false })
    const { link } = await hi.sendSheet({ kind: 'handout', id: 't0', block: null }, Buffer.from('%PDF-1.4\n%%EOF\n'))
    const id = link.split('#')[1]
    expect((await fetch(`${base}/api/drops/${id}/sheet`)).headers.get('content-type')).toBe('application/pdf')
    expect(svc.getTopic('t0').progress.done).toBe(false)
    await send(id, [Buffer.from('%PDF-1.4\n%%EOF\n')])
    await until(() => qs().every((i) => handout().results[i]))
    // All tried: the topic's ticked off, and its week with it. Starting the handout again doesn't undo that.
    expect(svc.getTopic('t0').progress).toMatchObject({ done: true, marked: false, section: 1 })
    expect(svc.getCourse(courseId).weeks[0].learnt).toBe(true)
  }, 40_000)
  it('from a printed question’s code, any time, straight to that question', async () => {
    hs.resetHandout('t0')
    const codes = await hi.printCodes('t0')
    expect(Object.keys(codes).map(Number)).toEqual(qs())
    // Printed again: the same codes, so older paper carries on working.
    expect(await hi.printCodes('t0')).toEqual(codes)
    const last = qs().at(-1)!
    const [, print, q] = /#p([\w-]{22})\.(\d+)$/.exec(codes[last])!
    for (let go = 1; go <= 2; go++) {
      const { id } = (await (await fetch(`${base}/api/drops/prints/${print}/${q}`, { method: 'POST' })).json()) as { id: string }
      await send(id, [png])
      await until(() => handout().results[last]?.goes === go)
      await until(async () => (await fetch(`${base}/api/drops/${id}`)).status === 404)
    }
    expect(Object.keys(handout().results)).toEqual([String(last)])
    // Written again: that paper's questions are gone, so its codes stop.
    await new Promise((r) => setTimeout(r, 5))
    await hs.writeHandout('t0', ctx())
    await until(async () => (await fetch(`${base}/api/drops/prints/${print}/${q}`)).status === 404)
  }, 60_000)
  it('for a worksheet: marked onto it as a go with no photos kept, and the link finishes', async () => {
    const ws = await import('../../src/main/services/worksheets')
    const { worksheetId } = await ws.writeWorksheet(courseId, { count: 1 }, ctx(), 'this-mac')
    const { link } = await hi.openDrop({ kind: 'worksheet', id: worksheetId, block: null })
    const id = link.split('#')[1]
    await send(id, [png], 'hello')
    await until(() => ws.getWorksheet(worksheetId).submissions.length)
    expect(ws.getWorksheet(worksheetId).submissions[0]).toMatchObject({ pages: 0, note: 'hello', result: { total: 3 } })
    expect(count('worksheet_pages')).toBe(0)
    await until(async () => (await fetch(`${base}/api/drops/${id}`)).status === 404)
  }, 40_000)
})

describe.skipIf(!hasServer)('handouts on the marketplace', () => {
  it('are given out as tasks for a handout course, written, put in the week, and reach whoever published it', async () => {
    const market = await import('../../src/main/services/market')
    const tasks = await import('../../src/main/services/marketTasks')
    const post = async (p: string, body: object, headers: Record<string, string> = {}) => {
      const r = await fetch(`${base}${p}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: base, ...headers } })
      expect(r.status, p).toBeLessThan(300)
      return { data: (await r.json()) as { key: string }, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] }
    }
    const account = async (name: string) => {
      const { cookie } = await post('/api/signup', { name, password: 'correct horse', acceptTerms: true })
      return (await post('/api/keys', { label: 'Mac' }, { cookie })).data.key
    }
    // The first account runs the marketplace.
    const boss = await account('boss')
    const max = await account('max')
    hs.deleteHandout('t0')
    await market.configure({ url: base, key: boss })
    const weekId = svc.getTopic('t0').week_id
    const { week } = await market.publish(weekId)
    if (!(await market.test()).owner) {
      const { readFileSync, writeFileSync } = await import('node:fs')
      const file = join(dir, 'server/db.json')
      const j = JSON.parse(readFileSync(file, 'utf8')) as { users: { name: string; owner?: boolean }[] }
      j.users.find((u) => u.name === 'boss')!.owner = true
      writeFileSync(file, JSON.stringify(j))
    }
    expect(await market.setHandouts(week.courseId, true)).toBe(true)

    await market.configure({ url: base, key: max })
    const { task } = await tasks.todayTask()
    expect(task?.request).toMatchObject({ kind: 'hand', topic: 'Photons', weekId: week.id })
    await tasks.runTask(task!.id, ctx())
    const after = await market.getCourse(week.courseId)
    expect(after.weeks[0].topics[0].handout).toBeTruthy()
    // Written on the copy of the week already here, not a second one.
    expect(count('topics')).toBe(1)
    expect(handoutProgress(handout()).total).toBe(2)
    expect((await tasks.todayTask()).task?.status).toBe('done')

    // Whoever published the week gets it when they've none...
    await market.configure({ url: base, key: boss })
    db.getDb().prepare("UPDATE topics SET handout = NULL WHERE id = 't0'").run()
    await market.news()
    await until(() => svc.getTopic('t0').handout)
    expect(handout().results).toEqual({})
    // ...but not back again once they've deleted it. (One deleted earlier and written again since counts as had.)
    hs.deleteHandout('t0')
    expect(market.missingHandouts(weekId, 'Photons')).toEqual([])
    await hs.writeHandout('t0', ctx())
    db.getDb().prepare("UPDATE topics SET handout = NULL WHERE id = 't0'").run()
    expect(market.missingHandouts(weekId, 'Photons')).toEqual(['t0'])
  }, 60_000)
})
