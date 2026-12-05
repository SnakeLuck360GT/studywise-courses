// "Review all" on a deck: every card, in the deck's order or shuffled, with
// how far you've got kept so leaving and coming back carries on.

export type ReviewAllOrder = 'ordered' | 'random'

/** A review-all run on one deck: the card order it uses and the cards you've finished. */
export interface ReviewAllProgress {
  order: ReviewAllOrder
  ids: string[]
  done: string[]
  at: string
}

/** Every deck's run in progress, by deck id. Kept on this device. */
export const REVIEW_ALL_SETTING = 'review.allProgress'

export function shuffle<T>(xs: T[], rand: () => number = Math.random): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * The run to use for this deck's cards (in the deck's order). A saved run in
 * the same order (or any order, when none is asked for) carries on: its cards
 * in its order, less any deleted since, with cards added since at the end.
 * Otherwise a fresh run starts. The cards still to go are `left`.
 */
export function startReviewAll<T extends { id: string }>(
  cards: T[],
  saved: ReviewAllProgress | null | undefined,
  order: ReviewAllOrder | undefined,
  rand: () => number = Math.random,
  now: Date = new Date()
): { progress: ReviewAllProgress; left: T[]; resumed: boolean } {
  const byId = new Map(cards.map((c) => [c.id, c]))
  if (saved && (!order || saved.order === order)) {
    const known = new Set(saved.ids)
    const added = cards.filter((c) => !known.has(c.id))
    const ids = [...saved.ids.filter((id) => byId.has(id)), ...(saved.order === 'random' ? shuffle(added, rand) : added).map((c) => c.id)]
    const done = saved.done.filter((id) => byId.has(id))
    const doneSet = new Set(done)
    const left = ids.filter((id) => !doneSet.has(id)).map((id) => byId.get(id)!)
    if (left.length) return { progress: { order: saved.order, ids, done, at: now.toISOString() }, left, resumed: true }
  }
  const o = order ?? 'random'
  const list = o === 'random' ? shuffle(cards, rand) : [...cards]
  return { progress: { order: o, ids: list.map((c) => c.id), done: [], at: now.toISOString() }, left: list, resumed: false }
}

/** How far a saved run has got, for the "Continue" option. */
export function reviewAllSummary(p: ReviewAllProgress | null | undefined): { done: number; total: number } | null {
  if (!p || !p.ids.length) return null
  const ids = new Set(p.ids)
  const done = p.done.filter((id) => ids.has(id)).length
  return done < p.ids.length ? { done, total: p.ids.length } : null
}

/**
 * Saved runs with these cards taken out (cards that were deleted, e.g. cut
 * down), so "Continue" counts only cards that are still there. Runs left with
 * no cards go. Null when nothing changed.
 */
export function withoutCards(all: Record<string, ReviewAllProgress | null> | null | undefined, gone: Set<string>): Record<string, ReviewAllProgress> | null {
  if (!all || !gone.size) return null
  let changed = false
  const out: Record<string, ReviewAllProgress> = {}
  for (const [deck, p] of Object.entries(all)) {
    if (!p) {
      changed = true
      continue
    }
    const ids = p.ids.filter((id) => !gone.has(id))
    const done = p.done.filter((id) => !gone.has(id))
    if (ids.length !== p.ids.length || done.length !== p.done.length) changed = true
    if (ids.length) out[deck] = { ...p, ids, done }
  }
  return changed ? out : null
}

/**
 * Saved runs with cards that were merged into another (duplicates removed)
 * pointing at the card they were merged into, each card once, keeping the
 * run's order. A run that had finished either copy has finished the card.
 * Null when nothing changed.
 */
export function mergeCardsInRuns(all: Record<string, ReviewAllProgress | null> | null | undefined, into: Map<string, string>): Record<string, ReviewAllProgress> | null {
  if (!all || !into.size) return null
  let changed = false
  const once = (ids: string[]) => [...new Set(ids.map((id) => into.get(id) ?? id))]
  const out: Record<string, ReviewAllProgress> = {}
  for (const [deck, p] of Object.entries(all)) {
    if (!p) continue
    const ids = once(p.ids)
    const done = once(p.done).filter((id) => ids.includes(id))
    if (ids.length !== p.ids.length || done.length !== p.done.length || ids.some((id, i) => id !== p.ids[i]) || done.some((id, i) => id !== p.done[i])) changed = true
    out[deck] = { ...p, ids, done }
  }
  return changed ? out : null
}
