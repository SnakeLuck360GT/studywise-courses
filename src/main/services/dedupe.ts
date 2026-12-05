// Removing duplicate cards from a deck (after re-running condensing, or
// importing the same cards twice).
//
// Only true duplicates go: the same card twice. A card's id is its identity
// (what Anki calls the note GUID), and no two rows can share one, so a
// duplicate is a card whose content is identical to another's in the same
// deck: the same front and back, the same type (format and kind), and the same
// options and cloze answers. Only surrounding whitespace and line endings are
// ignored. Anything else, even one character, a different case or a point
// count like "(3)", makes it a different card, and it's left alone.
//
// Of each set, the card with the most study history stays (then the one
// higher in the deck). The others' study progress is merged into it: their
// review history (so "how many times" and the wrong-cards list still count
// it), Learn answers and explanations move to it, their tags and hints are
// added to it, and their explanation fills an empty one. Its schedule is its
// own, the most studied of the set. Topics that showed a removed copy show the
// card that stayed, and review-all runs in progress count it once.

import type { Card } from '@shared/types'
import { REVIEW_ALL_SETTING, mergeCardsInRuns, type ReviewAllProgress } from '@shared/reviewAll'
import { WRONG_CLEARED_SETTING } from '@shared/wrongCards'
import * as repo from '../db/repo'
import { getDb } from '../db'
import { editAllLevels } from './course'

export interface DuplicateSet {
  /** The card that stays. */
  keep: { id: string; front: string; back: string; reviews: number }
  /** Its copies, which go once their progress is merged into it. */
  remove: { id: string; reviews: number }[]
}

const norm = (s: string | null | undefined) => String(s ?? '').replace(/\r\n?/g, '\n').trim()

/** Cards with the same key are the same card. */
export function duplicateKey(c: Pick<Card, 'format' | 'kind' | 'front' | 'back' | 'options' | 'cloze_answers'>): string {
  return JSON.stringify([c.format, c.kind, norm(c.front), norm(c.back), (c.options ?? []).map((o) => [norm(o.text), !!o.correct]), (c.cloze_answers ?? []).map(norm)])
}

/** The duplicate sets in a deck, in deck order. Nothing is changed. */
export function findDuplicates(deckId: string): DuplicateSet[] {
  const cards = repo.listCards(deckId)
  if (cards.length < 2) return []
  const reviews = new Map(
    (getDb().prepare('SELECT card_id, COUNT(*) AS n FROM review_log WHERE card_id IN (SELECT id FROM cards WHERE deck_id = ?) GROUP BY card_id').all(deckId) as { card_id: string; n: number }[]).map((r) => [r.card_id, r.n])
  )
  const studied = new Set((getDb().prepare('SELECT card_id FROM review_state WHERE card_id IN (SELECT id FROM cards WHERE deck_id = ?)').all(deckId) as { card_id: string }[]).map((r) => r.card_id))
  const groups = new Map<string, Card[]>()
  for (const c of cards) {
    // An empty card isn't a duplicate of another empty card: leave those to be fixed by hand.
    if (!norm(c.front) && !norm(c.back)) continue
    const k = duplicateKey(c)
    groups.set(k, [...(groups.get(k) ?? []), c])
  }
  const out: DuplicateSet[] = []
  for (const set of groups.values()) {
    if (set.length < 2) continue
    // Most studied first, then the one higher in the deck (listCards is in deck order).
    const ranked = [...set].sort((a, b) => (reviews.get(b.id) ?? 0) - (reviews.get(a.id) ?? 0) || Number(studied.has(b.id)) - Number(studied.has(a.id)) || set.indexOf(a) - set.indexOf(b))
    const [keep, ...rest] = ranked
    out.push({ keep: { id: keep.id, front: keep.front, back: keep.back, reviews: reviews.get(keep.id) ?? 0 }, remove: rest.map((c) => ({ id: c.id, reviews: reviews.get(c.id) ?? 0 })) })
  }
  return out.sort((a, b) => cards.findIndex((c) => c.id === a.keep.id) - cards.findIndex((c) => c.id === b.keep.id))
}

/** Removes a deck's duplicates (worked out again here), merging each one's progress into the card that stays. */
export function removeDuplicates(deckId: string): { removed: number; sets: number } {
  const d = getDb()
  let removed = 0
  let sets = 0
  d.transaction(() => {
    const found = findDuplicates(deckId)
    if (!found.length) return
    const into = new Map<string, string>()
    const logCols = (d.prepare('PRAGMA table_info(review_log)').all() as { name: string }[]).map((c) => c.name).filter((n) => n !== 'id' && n !== 'card_id')
    const copyLogs = d.prepare(
      `INSERT INTO review_log (card_id, ${logCols.join(', ')}) SELECT ?, ${logCols.map((c) => `l.${c}`).join(', ')} FROM review_log l
       WHERE l.card_id = ? AND NOT EXISTS (SELECT 1 FROM review_log x WHERE x.card_id = ? AND x.at = l.at AND x.source = l.source)`
    )
    const moveAttempts = d.prepare('UPDATE answer_attempts SET card_id = ? WHERE card_id = ?')
    const moveExplanations = d.prepare('UPDATE explanations SET card_id = ? WHERE card_id = ?')
    const topics = new Set<string>()
    for (const set of found) {
      const keep = repo.getCard(set.keep.id)
      const copies = repo.getCards(set.remove.map((r) => r.id))
      const tags = [...new Set([...keep.tags, ...copies.flatMap((c) => c.tags)])]
      const hints = [...new Set([...keep.hints, ...copies.flatMap((c) => c.hints)])]
      const explanation = norm(keep.explanation) ? keep.explanation : (copies.find((c) => norm(c.explanation))?.explanation ?? keep.explanation)
      if (tags.length !== keep.tags.length || hints.length !== keep.hints.length || explanation !== keep.explanation) repo.updateCard(keep.id, { tags, hints, explanation })
      for (const c of [keep, ...copies]) if (c.source?.type === 'topic' && c.source.ref) topics.add(c.source.ref)
      for (const c of copies) {
        copyLogs.run(keep.id, c.id, keep.id)
        moveAttempts.run(keep.id, c.id)
        moveExplanations.run(keep.id, c.id)
        into.set(c.id, keep.id)
      }
    }
    // Topics show the card that stayed, once per section.
    for (const topicId of topics)
      editAllLevels(topicId, (content) => {
        for (const s of content.sections) {
          if (!s.cards) continue
          const seen = new Set<string>()
          s.cards = s.cards.flatMap((c) => {
            const id = c.id ? (into.get(c.id) ?? c.id) : undefined
            if (id && seen.has(id)) return []
            if (id) seen.add(id)
            return [id === c.id ? c : { ...c, id }]
          })
        }
      })
    const runs = mergeCardsInRuns(repo.getSetting<Record<string, ReviewAllProgress | null> | null>(REVIEW_ALL_SETTING, null), into)
    if (runs) repo.setSetting(REVIEW_ALL_SETTING, runs)
    // The card that stays keeps its own place on the wrong list (its copies' red ratings count on it now).
    const cleared = repo.getSetting<Record<string, string>>(WRONG_CLEARED_SETTING, {})
    if (Object.keys(cleared).some((id) => into.has(id))) repo.setSetting(WRONG_CLEARED_SETTING, Object.fromEntries(Object.entries(cleared).filter(([id]) => !into.has(id))))
    // Last: deleting the copies takes their schedules and what's been copied over with them.
    repo.deleteCards([...into.keys()])
    removed = into.size
    sets = found.length
  })()
  return { removed, sets }
}
