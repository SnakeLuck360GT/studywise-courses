import { describe, it, expect } from 'vitest'
import { wrongCardIds, WRONG_CLEARED_SETTING, type LoggedRating } from '@shared/wrongCards'

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, 0) + min * 60_000).toISOString()
const log = (card_id: string, rating: number, min: number): LoggedRating => ({ card_id, rating, at: at(min) })
const ids = (s: Set<string>) => [...s].sort()

describe('Cards you got wrong', () => {
  it('a red card is wrong, even after going green in the same session', () => {
    const logs = [log('a', 1, 0), log('a', 3, 2), log('a', 3, 5), log('b', 3, 0), log('c', 2, 1)]
    expect(ids(wrongCardIds(logs))).toEqual(['a'])
  })

  it('knowing it in a later session takes it off', () => {
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 3, 61)]))).toEqual([])
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 2, 120)]))).toEqual(['a'])
  })

  it('only the last red counts', () => {
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 3, 100), log('a', 1, 200)]))).toEqual(['a'])
  })

  it('finishing it in a review of wrong cards takes it off, until it goes red again', () => {
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 3, 10)], { a: at(10) }))).toEqual([])
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 1, 20)], { a: at(10) }))).toEqual(['a'])
  })

  it('Learn ratings count too (4 is knew it)', () => {
    expect(ids(wrongCardIds([log('a', 1, 0), log('a', 4, 90)]))).toEqual([])
  })
})

describe('Cards you got wrong, from the database', () => {
  it('lists a deck’s red cards in deck order, and drops one cleared in a review of wrong cards', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = mkdtempSync(join(tmpdir(), 'sw-wrong-'))
    process.env.STUDYWISE_DATA_DIR = dir
    const db = await import('../../src/main/db')
    db.openDb(join(dir, 't.db'))
    try {
      const repo = await import('../../src/main/db/repo')
      const deck = repo.createDeck({ name: 'Week 1' })
      const other = repo.createDeck({ name: 'Week 2' })
      const [a, b, c] = repo.createCards(['A', 'B', 'C'].map((front) => ({ deck_id: deck.id, front, back: front.toLowerCase() })))
      const [d] = repo.createCards([{ deck_id: other.id, front: 'D', back: 'd' }])
      const t = new Date('2026-12-01T10:00:00Z')
      const later = (min: number) => new Date(t.getTime() + min * 60_000)
      repo.applyReview(c.id, 1, 'flashcard', t)
      repo.applyReview(a.id, 1, 'flashcard', later(1))
      repo.applyReview(a.id, 3, 'flashcard', later(3))
      repo.applyReview(b.id, 3, 'flashcard', later(2))
      repo.applyReview(d.id, 1, 'flashcard', later(4))
      expect(repo.wrongCards([deck.id]).map((x) => x.front)).toEqual(['A', 'C'])
      expect(repo.wrongCards([other.id, deck.id]).map((x) => x.front)).toEqual(['D', 'A', 'C'])
      repo.setSetting(WRONG_CLEARED_SETTING, { [a.id]: later(10).toISOString() })
      expect(repo.wrongCards([deck.id]).map((x) => x.front)).toEqual(['C'])
    } finally {
      db.closeDb()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
