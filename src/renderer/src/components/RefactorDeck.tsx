import { useRef, useState } from 'react'
import { ArrowRight, Check, Minus, Plus, Wand2 } from 'lucide-react'
import { REFACTOR_IDEAS, REFACTOR_REQUEST_MAX, type RefactorChange, type RefactorPlan } from '@shared/refactor'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { Markdown } from './Markdown'
import { Button, Dots, Modal, Textarea, cx } from './ui'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * Refactor a deck: type how you want its cards changed ("cut these down",
 * "make it ADHD friendly", "tailor these to AQA") or pick an idea. Claude reads
 * the cards' text and suggests edits, removals and new cards; you untick any
 * you don't want, and nothing changes until you apply them. Edited cards keep
 * their review progress.
 */
export function RefactorDeckModal({ deckId, name, cards, onClose }: { deckId: string; name: string; cards: number; onClose: () => void }) {
  const [request, setRequest] = useState('')
  const [plan, setPlan] = useState<RefactorPlan | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)

  const suggest = async () => {
    if (!request.trim()) return
    setWorking(true)
    setFailed(null)
    try {
      const r = await api.decks.suggestRefactor({ deckId, request: request.trim() })
      setPlan(r)
      setPicked(new Set(r.changes.map((c) => c.key)))
    } catch (e) {
      setFailed(errorText(e))
    } finally {
      setWorking(false)
    }
  }

  const pickIdea = (text: string) => {
    setRequest(text)
    // "Tailor these flashcards to " is finished by you: the cursor waits at the end.
    requestAnimationFrame(() => {
      const el = box.current
      if (!el) return
      el.focus()
      el.setSelectionRange(text.length, text.length)
    })
  }

  const toggle = (key: string) =>
    setPicked((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const apply = async () => {
    if (!plan) return
    const kept = plan.changes.filter((c) => picked.has(c.key))
    setBusy(true)
    try {
      const r = await api.decks.applyRefactor({
        deckId,
        edits: kept.flatMap((c) => (c.type === 'edit' ? [{ cardId: c.cardId, front: c.front, back: c.back }] : [])),
        removeIds: kept.flatMap((c) => (c.type === 'remove' ? [c.cardId] : [])),
        adds: kept.flatMap((c) => (c.type === 'add' ? [{ afterCardId: c.afterCardId, front: c.front, back: c.back }] : []))
      })
      const parts = [r.edited && `${r.edited} edited`, r.removed && `${r.removed} removed`, r.added && `${r.added} added`].filter(Boolean)
      toast(`Refactored ${name}: ${parts.join(', ')}`, 'good')
      useStore.getState().bump()
      onClose()
    } catch (e) {
      toast(errorText(e), 'bad')
      setBusy(false)
    }
  }

  const changes = plan?.changes ?? []
  const count = (t: RefactorChange['type']) => changes.filter((c) => c.type === t && picked.has(c.key)).length
  const asking = !plan && !working

  return (
    <Modal
      open
      onClose={onClose}
      title={`Refactor deck: ${name}`}
      wide
      footer={
        asking ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!request.trim() || !cards} onClick={suggest}>
              <Wand2 className="size-4" /> Suggest changes
            </Button>
          </>
        ) : plan && changes.length ? (
          <>
            <Button variant="ghost" onClick={() => setPlan(null)}>
              Change request
            </Button>
            <Button variant="primary" loading={busy} disabled={!picked.size} onClick={apply}>
              <Check className="size-4" /> Apply {plural(picked.size, 'change')}
            </Button>
          </>
        ) : plan ? (
          <>
            <Button variant="ghost" onClick={() => setPlan(null)}>
              Change request
            </Button>
            <Button onClick={onClose}>Close</Button>
          </>
        ) : null
      }
    >
      {asking ? (
        <div className="flex flex-col gap-3">
          <p className="text-[0.92rem] text-muted">
            Say how you want {cards ? `these ${plural(cards, 'card')}` : 'the cards'} changed. Claude reads the cards’ text and suggests edits, cards to remove and new cards. You see every change and untick any you don’t want before anything happens. Edited cards keep their review progress.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {REFACTOR_IDEAS.map((idea) => (
              <button
                key={idea.label}
                type="button"
                onClick={() => pickIdea(idea.request)}
                className={cx('rounded-full px-3 py-1 text-[0.85rem] font-medium transition-colors', request === idea.request ? 'bg-accent text-accent-ink' : 'bg-surface-2 hover:bg-accent-soft')}
              >
                {idea.label}
              </button>
            ))}
          </div>
          <Textarea
            ref={box}
            rows={4}
            autoFocus
            maxLength={REFACTOR_REQUEST_MAX}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void suggest()
              }
            }}
            placeholder={'e.g. “Tailor these flashcards to the AQA spec”, “cut these down to about 50”, “make it ADHD friendly”'}
          />
          {failed && <p className="text-[0.9rem] text-bad">{failed}</p>}
          {!cards && <p className="text-[0.9rem] text-muted">This deck has no cards yet.</p>}
        </div>
      ) : working ? (
        <div className="flex flex-col gap-2 py-6 text-center text-muted">
          <div className="flex items-center justify-center gap-2">
            Working out the changes <Dots />
          </div>
          <p className="text-[0.85rem]">Only the cards’ text is sent{cards > 120 ? '. A big deck goes in parts and takes a minute or so.' : '.'}</p>
        </div>
      ) : plan && !changes.length ? (
        <div className="flex flex-col gap-2 py-6 text-center text-muted">
          <p>{plan.summary || 'No changes needed for that request.'}</p>
        </div>
      ) : plan ? (
        <div className="flex flex-col gap-3">
          {plan.summary && <p className="text-[0.95rem]">{plan.summary}</p>}
          <p className="text-[0.88rem] text-muted">
            {[count('edit') && `${count('edit')} to edit`, count('remove') && `${count('remove')} to remove`, count('add') && `${count('add')} new`].filter(Boolean).join(' · ') || 'Nothing picked'}
            {' · '}
            <button className="text-accent hover:underline" onClick={() => setPicked(picked.size === changes.length ? new Set() : new Set(changes.map((c) => c.key)))}>
              {picked.size === changes.length ? 'Untick all' : 'Tick all'}
            </button>
            {plan.skipped > 0 && <span> · multiple-choice cards can only be removed, not rewritten</span>}
          </p>
          <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto pr-1">
            {changes.map((c) => (
              <ChangeRow key={c.key} change={c} on={picked.has(c.key)} onToggle={() => toggle(c.key)} />
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

const TONE: Record<RefactorChange['type'], { box: string; tick: string; label: string; icon: typeof Plus }> = {
  edit: { box: 'border-accent/40 bg-accent-soft/40', tick: 'border-accent bg-accent text-accent-ink', label: 'Edit', icon: ArrowRight },
  remove: { box: 'border-bad/40 bg-bad-soft/50', tick: 'border-bad bg-bad text-white', label: 'Remove', icon: Minus },
  add: { box: 'border-good/40 bg-good-soft/50', tick: 'border-good bg-good text-white', label: 'New', icon: Plus }
}

function ChangeRow({ change: c, on, onToggle }: { change: RefactorChange; on: boolean; onToggle: () => void }) {
  const tone = TONE[c.type]
  const Icon = tone.icon
  return (
    <button onClick={onToggle} className={cx('flex items-start gap-3 rounded-xl border p-3 text-left transition-colors', on ? tone.box : 'border-line bg-surface opacity-60')}>
      <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border', on ? tone.tick : 'border-line')}>{on && <Check className="size-3.5" />}</span>
      <span className="min-w-0 flex-1">
        <span className="mb-1 flex flex-wrap items-center gap-x-2 text-[0.78rem] text-muted">
          <span className="flex items-center gap-1 font-semibold">
            <Icon className="size-3" /> {tone.label}
          </span>
          {c.reason && <span>· {c.reason}</span>}
        </span>
        {c.type === 'edit' ? (
          <span className="grid gap-2 md:grid-cols-2">
            <span className="min-w-0 opacity-70">
              <Markdown className="font-semibold line-through decoration-muted/60">{c.before.front}</Markdown>
              <Markdown className="text-[0.9rem] text-muted">{c.before.back}</Markdown>
            </span>
            <span className="min-w-0">
              <Markdown className="font-semibold">{c.front}</Markdown>
              <Markdown className="text-[0.9rem] text-muted">{c.back}</Markdown>
            </span>
          </span>
        ) : c.type === 'remove' ? (
          <>
            <Markdown className="font-semibold">{c.before.front}</Markdown>
            <Markdown className="text-[0.9rem] text-muted">{c.before.back}</Markdown>
          </>
        ) : (
          <>
            <Markdown className="font-semibold">{c.front}</Markdown>
            <Markdown className="text-[0.9rem] text-muted">{c.back}</Markdown>
          </>
        )}
      </span>
    </button>
  )
}
