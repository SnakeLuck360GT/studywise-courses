import { describe, it, expect } from 'vitest'
import { REVISE_DAYS, cleanTarget, cooked, cookedLevel, cookedScore, type CookedTopic } from '../../src/shared/cooked'

const topic = (id: string, over: Partial<CookedTopic> = {}): CookedTopic => ({ id, title: id, week: 'Week 1', learnt: false, learntBefore: false, known: null, knownBefore: null, canTest: true, ...over })
const many = (n: number, over: Partial<CookedTopic> = {}) => Array.from({ length: n }, (_, i) => topic(`t${i}`, over))
const run = (topics: CookedTopic[], days: number, target = 70) => cooked({ courseId: 'c', name: 'C', examDate: '2026-06-01', days: days + REVISE_DAYS, target, topics })

describe('how cooked am I', () => {
  it('shares the fewest topics that reach the target over the days left', () => {
    // Blank topics count 0.2 and gone-over ones 0.9: 15 of 20 make 0.725.
    const m = run(many(20), 5)
    expect(m).toMatchObject({ left: 15, perDay: 3, now: 20, outOfReach: false, doneToday: 0 })
    expect(m.today.map((t) => t.id)).toEqual(['t0', 't1', 't2'])
    expect(m.today[0].todo).toBe('learn')
  })
  it('needs fewer for a lower mark, and gets worse as the days run out', () => {
    expect(run(many(20), 5, 40).left).toBeLessThan(run(many(20), 5, 70).left)
    expect(run(many(20), 1).score).toBeGreaterThan(run(many(20), 10).score)
  })
  it('keeps the last days before the exam to revise', () => {
    expect(run(many(20), 5)).toMatchObject({ days: 9, learnDays: 5, perDay: 3 })
    // Into them with topics left: spread over what's left, and very cooked.
    expect(run(many(20), -1)).toMatchObject({ days: 3, learnDays: 0, perDay: 5, level: 'very' })
    // The exam's today: all of it is today's.
    expect(run(many(20), -REVISE_DAYS).perDay).toBe(15)
  })
  it('puts the topics with most to gain first', () => {
    const m = run([topic('ok', { learnt: true, learntBefore: true }), topic('bad', { learnt: true, learntBefore: true, known: 0.1, knownBefore: 0.1 }), topic('good', { known: 0.95, knownBefore: 0.95 })], 3)
    expect(m.today).toMatchObject([{ id: 'bad', todo: 'practise' }])
  })
  it('ticks topics off today without moving the goalposts', () => {
    const list = many(20)
    list[0].learnt = true
    const m = run(list, 5)
    expect(m).toMatchObject({ perDay: 3, doneToday: 1, left: 14 })
    expect(m.today.map((t) => t.done)).toEqual([true, false, false])
    expect(m.score).toBeLessThan(run(many(20), 5).score)
  })
  it('has nothing to do once you’re there, and says when a target can’t be reached', () => {
    expect(run(many(5, { known: 0.8, knownBefore: 0.8 }), 5)).toMatchObject({ perDay: 0, left: 0, score: 0, level: 'not', today: [] })
    // 95% known topics can't be improved, but untouched ones only reach 0.9.
    expect(run(many(4), 2, 90).outOfReach).toBe(false)
    expect(cleanTarget(55)).toBe(70)
    expect(cleanTarget(90)).toBe(90)
  })
  it('goes up a level as the topics a day do', () => {
    expect([0, 1, 2, 4, 9].map((n) => cookedLevel(cookedScore(n)))).toEqual(['not', 'not', 'kinda', 'very', 'very'])
  })
})
