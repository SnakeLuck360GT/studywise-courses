import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, closeDb, getDb } from '../../src/main/db'
import * as repo from '../../src/main/db/repo'
import { schedule, newState, type SchedState } from '@shared/scheduler'

const t0 = new Date('2026-03-01T09:00:00Z')
const day = (n: number) => new Date(t0.getTime() + n * 86_400_000)
const fsrs = (s: SchedState, r: 1 | 2 | 3 | 4, at: Date, retention?: number) => schedule('fsrs', s, r, at, { retention })

describe('FSRS scheduler', () => {
  it('schedules a new card from its first rating, and learns it after two greens', () => {
    const first = fsrs(newState(t0), 3, t0)
    expect(first.stability).toBeGreaterThan(0)
    expect(first.interval).toBeGreaterThanOrEqual(1)
    expect(first.sr_state).toBe(0)
    expect(first.good_count).toBe(1)
    const second = fsrs(first, 3, new Date(first.due))
    expect(second.sr_state).toBe(1)
    expect(second.stability).toBeGreaterThan(first.stability)
    expect(second.interval).toBeGreaterThan(first.interval)
  })

  it('gives easy cards longer gaps than hard ones', () => {
    const easy = fsrs(newState(t0), 4, t0)
    const hard = fsrs(newState(t0), 2, t0)
    expect(easy.interval).toBeGreaterThan(hard.interval)
    expect(easy.difficulty).toBeLessThan(hard.difficulty)
  })

  it('shrinks the gap when you forget a card, without starting it over', () => {
    let s = fsrs(newState(t0), 3, t0)
    for (let i = 0; i < 4; i++) s = fsrs(s, 3, new Date(s.due))
    const before = s
    const after = fsrs(s, 1, new Date(s.due))
    expect(after.sr_state).toBe(-1)
    expect(after.lapses).toBe(before.lapses + 1)
    expect(after.stability).toBeGreaterThan(0)
    expect(after.stability).toBeLessThan(before.stability)
    expect(after.interval).toBeLessThan(before.interval)
  })

  it('brings cards back sooner for a higher target chance of remembering', () => {
    let s = fsrs(newState(t0), 3, t0)
    s = fsrs(s, 3, new Date(s.due))
    const at = new Date(s.due)
    expect(fsrs(s, 3, at, 0.95).interval).toBeLessThan(fsrs(s, 3, at, 0.85).interval)
  })

  it('works out a card another scheduler looked after from its past ratings', () => {
    const ratings: [1 | 2 | 3 | 4, Date][] = [
      [3, t0],
      [3, day(3)],
      [1, day(12)],
      [3, day(13)]
    ]
    // Rated with FSRS all along.
    let direct = newState(t0)
    for (const [r, at] of ratings) direct = fsrs(direct, r, at)
    // The same history, but the card was on another scheduler until the last rating.
    let other = newState(t0)
    for (const [r, at] of ratings.slice(0, -1)) other = schedule('studysmarter', other, r, at)
    expect(other.stability).toBe(0)
    const history = ratings.slice(0, -1).map(([rating, at]) => ({ rating, at: at.toISOString() }))
    const [r, at] = ratings[ratings.length - 1]
    const replayed = schedule('fsrs', other, r, at, { history })
    expect(replayed.stability).toBeCloseTo(direct.stability, 6)
    expect(replayed.due).toBe(direct.due)
  })

  it('forgets its stability when another scheduler takes over, so switching back starts from the history', () => {
    const s = fsrs(newState(t0), 3, t0)
    expect(schedule('sm2', s, 3, new Date(s.due)).stability).toBe(0)
    expect(schedule('adaptive', s, 3, new Date(s.due)).stability).toBe(0)
  })
})

describe('FSRS in the database', () => {
  let dir: string
  let cardId: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-fsrs-'))
    openDb(join(dir, 't.db'))
    const deckId = repo.createDeck({ name: 'FSRS' }).id
    cardId = repo.createCards([{ deck_id: deckId, front: 'Unit of frequency?', back: 'hertz' }])[0].id
  })
  afterAll(() => {
    closeDb()
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps stability, and picks up a card first reviewed with another scheduler', () => {
    repo.setSetting('review.scheduler', 'studysmarter')
    repo.applyReview(cardId, 3, 'flashcard', t0)
    repo.applyReview(cardId, 3, 'flashcard', day(0.01))
    expect(repo.getReviewState(cardId)!.stability).toBe(0)

    repo.setSetting('review.scheduler', 'fsrs')
    const s = repo.applyReview(cardId, 3, 'flashcard', day(1))
    expect(s.stability).toBeGreaterThan(0)
    expect(repo.getReviewState(cardId)!.stability).toBeCloseTo(s.stability, 6)
    // Its three ratings are all in the log FSRS read from.
    expect((getDb().prepare('SELECT COUNT(*) n FROM review_log WHERE card_id = ?').get(cardId) as { n: number }).n).toBe(3)

    const next = repo.applyReview(cardId, 3, 'flashcard', new Date(s.due))
    expect(next.stability).toBeGreaterThan(s.stability)
  })

  it('writes review state without a stability (an undo from an older device) as 0', () => {
    const cur = repo.getReviewState(cardId)!
    const { stability: _s, ...rest } = cur
    repo.writeReviewState(rest)
    expect(repo.getReviewState(cardId)!.stability).toBe(0)
  })
})
