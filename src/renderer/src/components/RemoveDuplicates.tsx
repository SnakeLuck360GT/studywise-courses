import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { Markdown } from './Markdown'
import { Button, Dots, Modal } from './ui'

type DuplicateSet = Awaited<ReturnType<typeof api.decks.duplicates>>[number]

/**
 * Remove duplicate cards from a deck: only cards that are exactly the same card
 * twice (same front, back and type). You see each set first, with the card
 * that stays (the one you've studied most); the copies' progress is merged
 * into it. Cards that are only similar are never touched.
 */
export function RemoveDuplicatesModal({ deckId, name, onClose }: { deckId: string; name: string; onClose: () => void }) {
  const [sets, setSets] = useState<DuplicateSet[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    api.decks
      .duplicates({ deckId })
      .then((s) => alive && setSets(s))
      .catch((e) => alive && setFailed(errorText(e)))
    return () => {
      alive = false
    }
  }, [deckId])

  const copies = sets?.reduce((n, s) => n + s.remove.length, 0) ?? 0
  const remove = async () => {
    setBusy(true)
    try {
      const r = await api.decks.removeDuplicates({ deckId })
      toast(`Removed ${r.removed} duplicate${r.removed === 1 ? '' : 's'}. Their progress is kept on the card that stayed.`, 'good')
      useStore.getState().bump()
      onClose()
    } catch (e) {
      toast(errorText(e), 'bad')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Remove duplicate cards: ${name}`}
      wide
      footer={
        sets && copies ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} onClick={remove}>
              <Copy className="size-4" /> Remove {copies} duplicate{copies === 1 ? '' : 's'}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {failed ? (
        <p className="text-bad">{failed}</p>
      ) : !sets ? (
        <div className="flex items-center justify-center gap-2 py-6 text-muted">
          Looking for duplicates <Dots />
        </div>
      ) : !sets.length ? (
        <p className="py-6 text-center text-muted">No duplicates: no two cards in this deck are the same card. Cards that are only similar are left alone.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[0.92rem] text-muted">
            {sets.length === 1 ? 'One card is' : `${sets.length} cards are`} in this deck more than once, word for word. One of each stays, the one you’ve studied most, and the copies’ progress (reviews, Learn answers, tags) is merged into it, so nothing you’ve studied is lost. Cards that are only similar aren’t touched.
          </p>
          <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto pr-1">
            {sets.map((s) => (
              <div key={s.keep.id} className="rounded-xl border border-line bg-surface p-3">
                <div className="mb-1 text-[0.78rem] text-muted">
                  <span className="font-semibold">{s.remove.length + 1} copies</span> · {s.remove.length === 1 ? '1 goes' : `${s.remove.length} go`}
                  {s.keep.reviews + s.remove.reduce((n, r) => n + r.reviews, 0) > 0 && ` · ${s.keep.reviews + s.remove.reduce((n, r) => n + r.reviews, 0)} reviews kept`}
                </div>
                <Markdown className="font-semibold">{s.keep.front}</Markdown>
                <Markdown className="text-[0.9rem] text-muted">{s.keep.back}</Markdown>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
