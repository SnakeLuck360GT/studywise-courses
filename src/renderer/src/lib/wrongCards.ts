import { useEffect, useState } from 'react'
import { WRONG_CLEARED_SETTING } from '@shared/wrongCards'
import { api } from './api'
import { useStore } from './store'

// Reviewing the cards you got wrong (see @shared/wrongCards). Finishing one
// without saying "Didn't know" takes it off the list; that's kept here.

const KEEP_DAYS = 400

let chain: Promise<unknown> = Promise.resolve()
function change(f: (m: Record<string, string>) => void): Promise<void> {
  const run = chain.then(async () => {
    const s = await api.settings.all().catch(() => ({}) as Record<string, unknown>)
    const v = s[WRONG_CLEARED_SETTING]
    const m: Record<string, string> = v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, string>) } : {}
    f(m)
    const old = Date.now() - KEEP_DAYS * 86_400_000
    for (const [k, t] of Object.entries(m)) if (Date.parse(t) < old) delete m[k]
    await api.settings.set({ key: WRONG_CLEARED_SETTING, value: m })
  })
  chain = run.catch(() => {})
  return run
}

/** Take a card off the wrong list (finished in a review of wrong cards). */
export const clearWrong = (cardId: string) => change((m) => void (m[cardId] = new Date().toISOString()))
/** Put it back (that rating was undone). */
export const unclearWrong = (cardId: string) => change((m) => void delete m[cardId])

/** How many cards you got wrong in a deck or (with courseId) a course; null while loading. */
export function useWrongCount(target: { deckId?: string | null; courseId?: string }): number | null {
  const version = useStore((s) => s.version)
  const [n, setN] = useState<number | null>(null)
  const { deckId, courseId } = target
  useEffect(() => {
    if (!deckId && !courseId) return setN(0)
    let live = true
    void api.cards
      .wrong(courseId ? { courseId } : { deckId: deckId! })
      .then((cs) => live && setN(cs.length))
      .catch(() => live && setN(0))
    return () => {
      live = false
    }
  }, [deckId, courseId, version])
  return n
}
