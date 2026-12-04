import type { Card } from '@shared/types'
import { parseStudySmarterText } from '@shared/ssText'
import type { DeckRefactorOut, RefactorApply, RefactorChange, RefactorPlan } from '@shared/refactor'
import { getDb } from '../db'
import * as repo from '../db/repo'
import { runAI } from '../ai'
import { removeTopicCards } from './course'

/** Cards per call. The reply holds rewritten cards, so batches stay smaller than trimming's. */
export const REFACTOR_BATCH = 120

/** A card as Claude sees it: its number in the deck, then the question and answer as they are. */
export function cardBlock(card: Card, n: number): string {
  const tidy = (s: string) => s.trim().replace(/\n\s*\n/g, '\n')
  if (card.kind === 'multiple_choice') {
    const opts = card.options.map((o) => `${o.text}${o.correct ? ' (correct)' : ''}`).join(' | ')
    return `#${n} [multiple choice]\nQ: ${tidy(card.front)}\nOptions: ${opts}`
  }
  return `#${n}\nQ: ${tidy(card.front)}\nA: ${tidy(card.back)}`
}

/**
 * Asks Claude how to change a deck's cards the way you asked ("cut these down",
 * "make it ADHD friendly", "tailor these to AQA"). Only the cards' text is
 * sent. Nothing changes here: you pick which suggestions to keep, then
 * applyRefactor makes them.
 */
export async function suggestRefactor(input: { deckId: string; request: string }): Promise<RefactorPlan> {
  const request = input.request.trim()
  if (!request) throw new Error('Say how you want the cards changed')
  const cards = repo.listCards(input.deckId)
  if (!cards.length) return { total: 0, summary: '', changes: [], skipped: 0 }

  const batches: { from: number; to: number }[] = []
  for (let from = 0; from < cards.length; from += REFACTOR_BATCH) batches.push({ from, to: Math.min(cards.length, from + REFACTOR_BATCH) })
  const replies = await Promise.all(
    batches.map(async ({ from, to }, i) => {
      const part_info =
        batches.length > 1
          ? `The deck is too big for one go, so this is part ${i + 1} of ${batches.length}: cards ${from + 1}–${to} of ${cards.length}. Apply the request to these cards. If it asks for a number of cards, aim for this part's share of it.`
          : ''
      const list = cards
        .slice(from, to)
        .map((c, j) => cardBlock(c, from + j + 1))
        .join('\n\n')
      const r = await runAI<DeckRefactorOut>({ task: 'refactor_cards', vars: { request, cards: list, part_info }, deckId: input.deckId })
      return { from, to, out: r.data }
    })
  )

  // Each change is placed by the card it's on (or after), so the list reads in deck order.
  const placed: { at: number; after: 0 | 1; change: RefactorChange }[] = []
  const summaries: string[] = []
  let seq = 0
  const before = (c: Card) => ({ front: c.front, back: c.back })
  for (const { from, to, out } of replies) {
    if (out.summary.trim()) summaries.push(out.summary.trim())
    const inBatch = (n: number) => Number.isInteger(n) && n > from && n <= to
    const touched = new Set<number>()
    for (const x of out.remove) {
      if (!inBatch(x.n) || touched.has(x.n)) continue
      touched.add(x.n)
      const card = cards[x.n - 1]
      placed.push({ at: x.n, after: 0, change: { type: 'remove', key: `r${card.id}`, cardId: card.id, before: before(card), reason: x.reason } })
    }
    for (const x of out.edit) {
      if (!inBatch(x.n) || touched.has(x.n)) continue
      const card = cards[x.n - 1]
      const front = x.front.trim()
      const back = x.back.trim()
      if (card.kind === 'multiple_choice' || !front || !back) continue
      if (front === card.front.trim() && back === card.back.trim()) continue
      touched.add(x.n)
      placed.push({ at: x.n, after: 0, change: { type: 'edit', key: `e${card.id}`, cardId: card.id, before: before(card), front, back, reason: x.reason } })
    }
    for (const x of out.add) {
      const front = x.front.trim()
      const back = x.back.trim()
      if (!front || !back) continue
      // A card outside the deck goes at the end of this part.
      const at = Number.isInteger(x.after) && x.after >= 0 && x.after <= cards.length ? x.after : to
      placed.push({ at, after: 1, change: { type: 'add', key: `a${seq++}`, afterCardId: at ? cards[at - 1].id : null, front, back, reason: x.reason } })
    }
  }
  placed.sort((a, b) => a.at - b.at || a.after - b.after)
  return {
    total: cards.length,
    summary: summaries.join(' '),
    changes: placed.map((p) => p.change),
    skipped: cards.filter((c) => c.kind === 'multiple_choice').length
  }
}

/** Whether a question and answer make a cloze card, and its blanks. The point count is left to the repo, which reads it from a trailing (n). */
function shape(front: string, back: string) {
  const p = parseStudySmarterText(`${front}/#*#/${back}`).cards[0]
  return { kind: p?.kind === 'cloze' ? ('cloze' as const) : ('regular' as const), cloze_answers: p?.cloze_answers ?? [] }
}

/**
 * Makes the changes you kept. Edited cards keep their review progress, new
 * cards go after the card they belong with, and removed cards also leave
 * their course topic's flashcards. All or nothing.
 */
export function applyRefactor(input: RefactorApply): { edited: number; removed: number; added: number } {
  const cards = repo.listCards(input.deckId)
  const byId = new Map(cards.map((c) => [c.id, c]))
  const removeIds = [...new Set(input.removeIds)].filter((id) => byId.has(id))
  const gone = new Set(removeIds)
  const edits = input.edits.filter((e) => byId.has(e.cardId) && !gone.has(e.cardId) && byId.get(e.cardId)!.kind !== 'multiple_choice' && e.front.trim() && e.back.trim())
  const adds = input.adds.filter((a) => a.front.trim() && a.back.trim())
  const d = getDb()
  d.transaction(() => {
    for (const e of edits) {
      const front = e.front.trim()
      const back = e.back.trim()
      repo.updateCard(e.cardId, { front, back, ...shape(front, back) })
    }
    if (removeIds.length) removeTopicCards(removeIds)

    // New cards copy their neighbour's format, tags and source, so they sit in the deck like the rest.
    const fallback = cards[0]
    const created = repo.createCards(
      adds.map((a) => {
        const like = (a.afterCardId && byId.get(a.afterCardId)) || fallback
        const front = a.front.trim()
        const back = a.back.trim()
        return {
          deck_id: input.deckId,
          format: like?.format ?? 'question_answer',
          front,
          back,
          language: like?.language ?? null,
          tags: like?.tags ?? [],
          source: like?.source ?? null,
          ...shape(front, back)
        }
      })
    )

    // Order: each new card straight after its card (or where it was, if that card was removed).
    const after = new Map<string | null, string[]>()
    created.forEach((c, i) => {
      const anchor = adds[i].afterCardId
      const k = anchor && byId.has(anchor) ? anchor : anchor === null ? null : '__end'
      after.set(k, [...(after.get(k) ?? []), c.id])
    })
    if (created.length) {
      const order: string[] = [...(after.get(null) ?? [])]
      for (const c of cards) {
        if (!gone.has(c.id)) order.push(c.id)
        order.push(...(after.get(c.id) ?? []))
      }
      order.push(...(after.get('__end') ?? []))
      const now = new Map(repo.listCards(input.deckId).map((c) => [c.id, c.position]))
      const set = d.prepare('UPDATE cards SET position = ? WHERE id = ?')
      order.forEach((id, i) => now.get(id) !== i + 1 && set.run(i + 1, id))
    }
  })()
  return { edited: edits.length, removed: removeIds.length, added: adds.length }
}
