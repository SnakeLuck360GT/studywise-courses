// FSRS (Free Spaced Repetition Scheduler, the one Anki uses): each card has a
// stability (days until the chance you remember it falls to 90%) and a
// difficulty (1–10), learnt from how you rate it. A card comes back on the day
// your chance of remembering it is expected to drop to the target you pick
// (90% by default), so easy cards spread out fast and hard ones come back
// sooner. The maths is ts-fsrs (FSRS-6, default parameters).
//
// It only schedules in whole days: learning a card within a session is the
// app's red/yellow/green pile (cardPile.ts), so FSRS's minute-long learning
// steps are off. Same-day reviews still count, with FSRS's own short-term rule.

import { fsrs, createEmptyCard, State, type Card as FsrsCard, type FSRS, type Grade } from 'ts-fsrs'
import type { SchedState, SrState } from './scheduler'

/** Chance of remembering a card when it comes back, unless you pick another. */
export const DEFAULT_RETENTION = 0.9
export const RETENTIONS = [0.85, 0.9, 0.95] as const
/** Reviewed at this interval or longer counts as mastered, as with SM-2. */
const MASTERED_DAYS = 21

const schedulers = new Map<number, FSRS>()
function scheduler(retention: number): FSRS {
  const r = Math.min(0.97, Math.max(0.7, retention || DEFAULT_RETENTION))
  let f = schedulers.get(r)
  if (!f) {
    // Fuzz spreads out cards made together (a topic's cards would otherwise all come due on the same day).
    f = fsrs({ request_retention: r, enable_fuzz: true, enable_short_term: true, learning_steps: [], relearning_steps: [] })
    schedulers.set(r, f)
  }
  return f
}

/** FSRS difficulty (1–10) is kept in the shared 0–1 difficulty column. */
const toFsrsDifficulty = (d: number) => 1 + 9 * Math.min(1, Math.max(0, d))
const fromFsrsDifficulty = (d: number) => (Math.min(10, Math.max(1, d)) - 1) / 9

/** A past rating, oldest first, for working out a card's state from its history. */
export interface PastReview {
  rating: 1 | 2 | 3 | 4
  at: string
}

/**
 * The card as FSRS sees it. A card FSRS has scheduled before carries its own
 * stability. One another scheduler looked after is rebuilt from its past
 * ratings when there are any, otherwise its last gap is the best guess.
 */
function asFsrsCard(s: SchedState, history: PastReview[], f: FSRS): FsrsCard {
  if ((s.stability ?? 0) > 0 && s.last_reviewed) {
    return {
      ...createEmptyCard(new Date(s.last_reviewed)),
      due: new Date(s.due),
      stability: s.stability,
      difficulty: toFsrsDifficulty(s.difficulty),
      scheduled_days: s.interval,
      reps: s.repetitions,
      lapses: s.lapses,
      state: s.sr_state === -1 ? State.Relearning : State.Review,
      last_review: new Date(s.last_reviewed)
    }
  }
  if (history.length) {
    let card = createEmptyCard(new Date(history[0].at))
    for (const h of history) card = f.next(card, new Date(h.at), h.rating as Grade).card
    return card
  }
  if (s.last_reviewed && s.interval > 0) {
    return {
      ...createEmptyCard(new Date(s.last_reviewed)),
      due: new Date(s.due),
      stability: Math.max(1, s.interval),
      difficulty: toFsrsDifficulty(s.difficulty),
      scheduled_days: s.interval,
      reps: s.repetitions,
      lapses: s.lapses,
      state: State.Review,
      last_review: new Date(s.last_reviewed)
    }
  }
  return createEmptyCard(new Date(s.last_reviewed ?? s.due))
}

/**
 * Rate a card with FSRS. Learnt and mastered follow the other schedulers: a
 * card is learnt after two Good-or-better ratings, "Didn't know" puts it into
 * relearning, and a gap of 21+ days is mastered.
 */
export function fsrsReview(s: SchedState, rating: 1 | 2 | 3 | 4, now = new Date(), history: PastReview[] = [], retention = DEFAULT_RETENTION): SchedState {
  const f = scheduler(retention)
  const { card } = f.next(asFsrsCard(s, history, f), now, rating as Grade)
  const good_count = (s.good_count ?? 0) + (rating >= 3 ? 1 : 0)
  const interval = card.scheduled_days
  const sr: SrState = rating === 1 ? -1 : interval >= MASTERED_DAYS ? 2 : good_count >= 2 || s.sr_state >= 1 ? 1 : 0
  return {
    ...s,
    stability: card.stability,
    difficulty: fromFsrsDifficulty(card.difficulty),
    interval,
    repetitions: card.reps,
    lapses: card.lapses,
    due: card.due.toISOString(),
    last_reviewed: now.toISOString(),
    sr_state: sr,
    good_count
  }
}

