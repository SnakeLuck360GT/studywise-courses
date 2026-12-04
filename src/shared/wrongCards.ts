// "Cards you got wrong": cards you said you didn't know (red, or a wrong
// answer in Learn) and haven't shown you know since.
//
// A red card stays wrong until either
//  - you say "Knew it" in a later session (at least WRONG_SESSION_GAP after
//    the red; in the same session a red card always comes back until it's
//    green, so that green doesn't count), or
//  - you finish it in a review of your wrong cards without saying "Didn't
//    know" there; that is kept as a time in WRONG_CLEARED_SETTING.

/** When a card was taken off the wrong list in a review of wrong cards, by card id. Kept on this device. */
export const WRONG_CLEARED_SETTING = 'review.wrongCleared'

/** Ratings closer together than this are one session. */
export const WRONG_SESSION_GAP_MS = 60 * 60 * 1000

/** A rating from the review log: 1 is "Didn't know" (or wrong in Learn); 3 and up mean you knew it. */
export interface LoggedRating {
  card_id: string
  rating: number
  at: string
}

/** The ids of the cards that are wrong now, from their ratings (any order) and the cards cleared in reviews of wrong cards. */
export function wrongCardIds(logs: LoggedRating[], cleared: Record<string, string> = {}): Set<string> {
  const lastRed = new Map<string, number>()
  for (const l of logs) if (l.rating === 1) lastRed.set(l.card_id, Math.max(lastRed.get(l.card_id) ?? 0, Date.parse(l.at)))
  const knewLater = new Set<string>()
  for (const l of logs) {
    const red = lastRed.get(l.card_id)
    if (red !== undefined && l.rating >= 3 && Date.parse(l.at) >= red + WRONG_SESSION_GAP_MS) knewLater.add(l.card_id)
  }
  const out = new Set<string>()
  for (const [id, red] of lastRed) {
    if (knewLater.has(id)) continue
    const c = cleared[id] ? Date.parse(cleared[id]) : NaN
    if (!Number.isNaN(c) && c >= red) continue
    out.add(id)
  }
  return out
}
