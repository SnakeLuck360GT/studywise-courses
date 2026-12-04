import { REVIEW_ALL_SETTING, reviewAllSummary, type ReviewAllOrder, type ReviewAllProgress } from '@shared/reviewAll'
import { api } from './api'
import { useStore } from './store'
import { chooseDialog } from './dialogs'

type All = Record<string, ReviewAllProgress>

async function readAll(): Promise<All> {
  const s = await api.settings.all().catch(() => ({}) as Record<string, unknown>)
  const v = s[REVIEW_ALL_SETTING]
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as All) : {}
}

/** The review-all run saved for a deck, if there is one. */
export async function loadReviewAll(deckId: string): Promise<ReviewAllProgress | null> {
  return (await readAll())[deckId] ?? null
}

// Saves go one after another, so two quick ratings can't drop each other's card.
let chain: Promise<unknown> = Promise.resolve()
/** Keep (or with null, forget) a deck's review-all run. */
export function saveReviewAll(deckId: string, p: ReviewAllProgress | null): Promise<void> {
  const run = chain.then(async () => {
    const all = await readAll()
    if (p) all[deckId] = p
    else delete all[deckId]
    await api.settings.set({ key: REVIEW_ALL_SETTING, value: all })
  })
  chain = run.catch(() => {})
  return run
}

/**
 * Ask how to go through every card of a deck (carry on, in order, or in a
 * random order), then start. Starting a new run forgets the old one.
 */
export async function chooseReviewAll(deckId: string): Promise<void> {
  const prev = await loadReviewAll(deckId)
  const saved = reviewAllSummary(prev)
  const options = [
    ...(saved && prev ? [{ value: 'continue', label: `Carry on (${saved.done} of ${saved.total} done, ${prev.order === 'random' ? 'random order' : 'in order'})` }] : []),
    { value: 'ordered', label: saved ? 'Start again in order' : 'In order' },
    { value: 'random', label: saved ? 'Start again in a random order' : 'Random order' }
  ]
  const v = await chooseDialog('Review all cards', options, {
    initial: options[0].value,
    confirmText: 'Start',
    message: 'Go through every card in this deck, not just the due ones. Your place is saved, so you can stop and carry on later.'
  })
  if (!v) return
  if (v !== 'continue') await saveReviewAll(deckId, null)
  useStore.getState().go({ name: 'flashcards', deckId, mode: 'all', ...(v === 'continue' ? {} : { order: v as ReviewAllOrder }) })
}
