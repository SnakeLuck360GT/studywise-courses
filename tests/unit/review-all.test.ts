import { describe, it, expect } from 'vitest'
import { startReviewAll, reviewAllSummary, shuffle, type ReviewAllProgress } from '@shared/reviewAll'

const cards = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

describe('Review all', () => {
  it('in order keeps the deck order', () => {
    const r = startReviewAll(cards, null, 'ordered')
    expect(ids(r.left)).toEqual(['a', 'b', 'c', 'd'])
    expect(r.progress).toMatchObject({ order: 'ordered', ids: ['a', 'b', 'c', 'd'], done: [] })
    expect(r.resumed).toBe(false)
  })

  it('random order shuffles every card once', () => {
    const r = startReviewAll(cards, null, 'random', () => 0)
    expect([...ids(r.left)].sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(ids(r.left)).not.toEqual(['a', 'b', 'c', 'd'])
    expect(shuffle([1, 2, 3]).sort()).toEqual([1, 2, 3])
  })

  it('carries on a saved run without the cards already done', () => {
    const saved: ReviewAllProgress = { order: 'random', ids: ['c', 'a', 'd', 'b'], done: ['c', 'a'], at: '' }
    const r = startReviewAll(cards, saved, undefined)
    expect(r.resumed).toBe(true)
    expect(ids(r.left)).toEqual(['d', 'b'])
    expect(r.progress.order).toBe('random')
  })

  it('drops deleted cards and puts new ones at the end', () => {
    const saved: ReviewAllProgress = { order: 'ordered', ids: ['a', 'x', 'b'], done: ['a', 'x'], at: '' }
    const r = startReviewAll(cards, saved, 'ordered')
    expect(r.progress.ids).toEqual(['a', 'b', 'c', 'd'])
    expect(r.progress.done).toEqual(['a'])
    expect(ids(r.left)).toEqual(['b', 'c', 'd'])
  })

  it('starts again when the other order is asked for, or the run is finished', () => {
    const saved: ReviewAllProgress = { order: 'random', ids: ['b', 'a', 'c', 'd'], done: ['b'], at: '' }
    expect(startReviewAll(cards, saved, 'ordered').resumed).toBe(false)
    const finished = { ...saved, done: ['a', 'b', 'c', 'd'] }
    const r = startReviewAll(cards, finished, undefined)
    expect(r.resumed).toBe(false)
    expect(r.left).toHaveLength(4)
  })

  it('summarises how far a run has got', () => {
    expect(reviewAllSummary({ order: 'ordered', ids: ['a', 'b', 'c'], done: ['a'], at: '' })).toEqual({ done: 1, total: 3 })
    expect(reviewAllSummary({ order: 'ordered', ids: ['a'], done: ['a'], at: '' })).toBeNull()
    expect(reviewAllSummary(null)).toBeNull()
  })
})
