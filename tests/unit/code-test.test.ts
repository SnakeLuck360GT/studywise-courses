import { describe, it, expect } from 'vitest'
import { blankAnswer, cleanCodeTests, codeSources, codeTestSummary, markCodeAnswer, pickCodeQuestions, unanswered } from '../../src/shared/codeTest'
import type { Exercise, Walkthrough } from '../../src/shared/walkthrough'

const ex = {
  write: { kind: 'write', task: 'Print hi', hint: '', starter: '', solution: 'print("hi")', must: [{ any: ['print'], why: 'prints' }], must_not: [] },
  predict: { kind: 'predict', task: 'What prints?', hint: '', code: 'print(1+1)', output: '2' },
  fill: { kind: 'fill', task: 'Fill it', hint: '', code: 'print(___)', blanks: [{ answer: '"hi"', accept: [] }] }
} satisfies Record<string, Exercise>

const walk = (steps: Exercise[][], language = 'Python'): Walkthrough => ({
  language,
  title: 'W',
  intro: '',
  steps: steps.map((exercises, i) => ({ title: `Step ${i + 1}`, topic: '', explain: '', code: '', output: '', exercises })),
  written_at: '2026-12-01T00:00:00.000Z',
  progress: { step: 0, done: [] }
})

const weeks = [
  { id: 'w1', label: 'Week 1', walkthrough: walk([[ex.write, ex.predict], [ex.fill, ex.write]]), topics: [{ id: 't1', plan: { title: 'Loops' }, content: null, walkthrough: walk([[ex.predict]]) }] },
  { id: 'w2', label: 'Week 2', walkthrough: null, topics: [] },
  { id: 'w3', label: 'Week 3', walkthrough: walk([[ex.write], [ex.predict], [ex.fill]]), topics: [] }
]

describe('coding tests', () => {
  it('finds every exercise in a course’s walkthroughs, weeks and topics, in order', () => {
    const s = codeSources(weeks)
    expect(s.map((x) => x.key)).toEqual(['w1::0:0', 'w1::0:1', 'w1::1:0', 'w1::1:1', 'w1:t1:0:0', 'w3::0:0', 'w3::1:0', 'w3::2:0'])
    expect(s[4].from).toBe('Loops')
  })
  it('picks from the weeks and kinds asked, one a step before any step gets a second', () => {
    const s = codeSources(weeks)
    let n = 0
    const rand = () => ((n = (n * 9301 + 49297) % 233280), n / 233280)
    const four = pickCodeQuestions(s, { weekIds: [], kinds: ['write', 'predict', 'fill'], count: 6 }, rand)
    expect(four).toHaveLength(6)
    expect(new Set(four.map((q) => `${q.weekId}:${q.topicId}:${q.step}`)).size).toBe(6)
    // In course order.
    const keys = s.map((x) => x.key)
    expect(four.map((q) => keys.indexOf(q.key))).toEqual([...four.map((q) => keys.indexOf(q.key))].sort((a, b) => a - b))
    const w3 = pickCodeQuestions(s, { weekIds: ['w3'], kinds: ['predict'], count: 10 }, rand)
    expect(w3.map((q) => q.key)).toEqual(['w3::1:0'])
  })
  it('marks without running when there’s no add-on: blank is wrong, key parts or exact output right', async () => {
    const [w, p, f] = [ex.write, ex.predict, ex.fill].map((exercise) => ({ walk: walk([[exercise]]), exercise }))
    expect(unanswered(w.exercise, blankAnswer(w.exercise))).toBe(true)
    expect((await markCodeAnswer(w, blankAnswer(w.exercise), null)).check).toMatchObject({ ok: false, message: 'Not answered.' })
    expect((await markCodeAnswer(w, { ...blankAnswer(w.exercise), code: 'print("hello")' }, null)).check.ok).toBe(true)
    expect((await markCodeAnswer(p, { code: '', blanks: [], output: '2\n' }, null)).check.ok).toBe(true)
    expect((await markCodeAnswer(p, { code: '', blanks: [], output: '3' }, null)).check.ok).toBe(false)
    expect((await markCodeAnswer(f, { code: '', blanks: [' "hi" '], output: '' }, null)).check.ok).toBe(true)
  })
  it('marks by running when it can: right if it does what the answer does', async () => {
    const src = { walk: walk([[ex.write]]), exercise: ex.write }
    // A pretend Python: prints what's in print("…").
    const run = async (r: { code: string }) => {
      const m = r.code.match(/print\("([^"]*)"\)/)
      return { ok: true, output: m ? `${m[1]}\n` : '', error: null, ms: 1 }
    }
    const right = await markCodeAnswer(src, { code: 'print("hi")', blanks: [], output: '' }, run)
    expect(right).toMatchObject({ ran: true, check: { ok: true } })
    const wrong = await markCodeAnswer(src, { code: 'print("bye")', blanks: [], output: '' }, run)
    expect(wrong).toMatchObject({ ran: true, check: { ok: false } })
    expect(wrong.want?.output).toBe('hi\n')
  })
  it('keeps goes tidy and sums them up', () => {
    const go = (score: number, id: string) => ({ id, at: '2026-12-10T00:00:00.000Z', score, total: 10, seconds: 60, minutes: 10, ran: true, questions: [] })
    const kept = cleanCodeTests({ c1: [go(4, 'a'), { nope: 1 }, go(9, 'b'), go(6, 'c')], c2: 'junk', c3: [] })
    expect(Object.keys(kept)).toEqual(['c1'])
    const sum = codeTestSummary(kept.c1)
    expect(sum).toMatchObject({ goes: 3, last: { id: 'c' }, best: { id: 'b' } })
    expect(codeTestSummary(undefined)).toEqual({ goes: 0, last: null, best: null })
  })
})
