import { z } from 'zod'

/**
 * Refactoring a deck: you say how you want the cards changed ("cut these
 * down", "make it ADHD friendly", "tailor these to AQA"), Claude suggests
 * edits, removals and new cards, and you pick which to keep before anything
 * changes. Cards are referred to by their number in the list sent.
 */
export const DeckRefactorOut = z.object({
  summary: z.string().default(''),
  edit: z.array(z.object({ n: z.number().int(), front: z.string(), back: z.string(), reason: z.string().default('') })).default([]),
  remove: z.array(z.object({ n: z.number().int(), reason: z.string().default('') })).default([]),
  /** New cards, each placed after card `after` (0 puts it at the start). */
  add: z.array(z.object({ after: z.number().int(), front: z.string(), back: z.string(), reason: z.string().default('') })).default([])
})
export type DeckRefactorOut = z.infer<typeof DeckRefactorOut>

/** The most a request may be, in characters. */
export const REFACTOR_REQUEST_MAX = 2000

/** Ready-made requests offered as chips; you can edit them before sending. */
export const REFACTOR_IDEAS: { label: string; request: string }[] = [
  { label: 'Cut these down', request: 'Cut these down: remove the least important cards and the ones that repeat each other, and shorten long answers. Keep every key definition, process and formula.' },
  { label: 'ADHD friendly', request: 'Make these ADHD friendly: short questions, short answers with at most 3 bullets, one idea per card, the key word in bold, and split any card that asks for a lot at once.' },
  { label: 'Simpler wording', request: 'Make the wording simpler and clearer, without losing any facts or exact definitions.' },
  { label: 'More why and how', request: 'Add "Why…?" and "How…?" cards for the main ideas so the deck tests understanding, not just facts.' },
  { label: 'Tailor to…', request: 'Tailor these flashcards to ' }
]

/** One change in a suggested refactor, as the app shows it. */
export type RefactorChange =
  | { type: 'edit'; key: string; cardId: string; before: { front: string; back: string }; front: string; back: string; reason: string }
  | { type: 'remove'; key: string; cardId: string; before: { front: string; back: string }; reason: string }
  | { type: 'add'; key: string; afterCardId: string | null; front: string; back: string; reason: string }

export interface RefactorPlan {
  total: number
  summary: string
  changes: RefactorChange[]
  /** Multiple-choice cards Claude can only remove, not rewrite. */
  skipped: number
}

/** What to apply: the changes you kept. */
export interface RefactorApply {
  deckId: string
  edits: { cardId: string; front: string; back: string }[]
  removeIds: string[]
  adds: { afterCardId: string | null; front: string; back: string }[]
}
