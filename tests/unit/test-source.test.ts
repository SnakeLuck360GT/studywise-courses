import { describe, expect, it } from 'vitest'
import { TEST_SOURCE_MAX, TEST_SOURCE_MIN, testSourceChars, topicShares } from '../../src/shared/testSource'

const t = (title: string, length: number) => ({ title, length })

describe('testSourceChars', () => {
  it('sizes the notes to the questions, within bounds', () => {
    expect(testSourceChars(1)).toBe(TEST_SOURCE_MIN)
    expect(testSourceChars(10)).toBe(40_000)
    expect(testSourceChars(500)).toBe(TEST_SOURCE_MAX)
    expect(testSourceChars(10, 2_000)).toBe(20_000)
  })
})

describe('topicShares', () => {
  it('leaves out topics no question is on', () => {
    const s = topicShares([t('A', 50_000), t('B', 50_000), t('C', 50_000)], ['A', 'a', 'B'], 30_000)
    expect(s[2]).toBe(0)
    expect(s[0]).toBe(20_000)
    expect(s[1]).toBe(10_000)
  })

  it('shares evenly when the plan names no topic it knows', () => {
    expect(topicShares([t('A', 50_000), t('B', 50_000)], ['Elsewhere'], 20_000)).toEqual([10_000, 10_000])
    expect(topicShares([t('A', 50_000), t('B', 50_000)], null, 20_000)).toEqual([10_000, 10_000])
  })

  it('passes what a short topic doesn’t need to the others', () => {
    expect(topicShares([t('A', 2_000), t('B', 50_000)], null, 20_000)).toEqual([2_000, 18_000])
    // Everything fits: everything goes, whole.
    expect(topicShares([t('A', 2_000), t('B', 3_000)], null, 20_000)).toEqual([2_000, 3_000])
  })

  it('counts a question across topics toward each, and one on any topic toward all', () => {
    const s = topicShares([t('A', 90_000), t('B', 90_000), t('C', 90_000)], ['A + B', ''], 30_000)
    expect(s[0]).toBe(s[1])
    expect(s[2]).toBeGreaterThan(0)
    expect(s[2]).toBeLessThan(s[0])
    expect(s.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(30_000)
  })
})
