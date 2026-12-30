import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ListChecks, Lightbulb, Sparkles, X } from 'lucide-react'
import { isExtra, isRight, isWordy, partLetter, questionPoints, type Handout, type HandoutQuestion as Question } from '@shared/handout'
import { MAX_TYPED_CHARS, typedPage } from '@shared/worksheet'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { IS_MOBILE } from '../lib/platform'
import { HandInPanel, HandInStatus, useMarkingJob } from './HandInPanel'
import { Markdown } from './Markdown'
import { QuestionHelp } from './QuestionHelp'
import { Button, Textarea, cx } from './ui'

// One question of a handout, done where it is: type your answer (or do it on
// paper), then tick the marks you got against the answer, or have the AI marker
// check it. Sending a photo of your working is still there too.

export function Hint({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[0.9rem]">
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-warn" />
      <Markdown className="min-w-0">{text}</Markdown>
    </div>
  )
}

/** What you're typing, kept on this device until it's marked, so leaving the page doesn't lose it. */
function useDraft(key: string, parts: number): [string[], (k: number, text: string) => void, () => void] {
  const empty = () => Array.from({ length: parts }, () => '')
  const [draft, setDraft] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return empty().map((_, k) => (Array.isArray(saved) && typeof saved[k] === 'string' ? saved[k] : ''))
    } catch {
      return empty()
    }
  })
  const keep = (next: string[]) => {
    setDraft(next)
    try {
      if (next.some((x) => x.trim())) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
    } catch {
      // No room to keep it: it's still on the page.
    }
  }
  return [draft, (k, text) => keep(draft.map((x, i) => (i === k ? text : x))), () => keep(empty())]
}

export function HandoutQuestion({
  topicId,
  h,
  i,
  q,
  label,
  onChange,
  photo
}: {
  topicId: string
  h: Handout
  i: number
  q: Question
  label: string
  onChange: (h: Handout) => void
  /** Sending photos: always beside the question, or opened from a button (the link is shared, so only one is open at a time). */
  photo: 'beside' | { open: boolean; toggle: (open: boolean) => void }
}) {
  const of = { kind: 'handout' as const, id: topicId, block: i }
  const r = h.results[i]
  const right = isRight(q, r)
  const points = questionPoints(q)
  const wordy = q.parts.some(isWordy)
  const [draft, type, clearDraft] = useDraft(`studywise.handoutDraft.${topicId}.${h.written_at}.${i}`, q.parts.length)
  const typed = q.parts.map((_, k) => (draft[k].trim() ? `${partLetter(q, k) ? `(${partLetter(q, k)}) ` : ''}${draft[k].trim()}` : '')).filter(Boolean).join('\n\n')
  /** Marking it yourself: the marks ticked so far, saved together. Null when you aren't. */
  const [ticking, setTicking] = useState<number[] | null>(null)
  const [answer, setAnswer] = useState(false)
  const [again, setAgain] = useState(false)
  const [busy, setBusy] = useState(false)
  const job = useMarkingJob(of)
  const feedback = useRef<HTMLDivElement>(null)
  // Marks just in: show them, wherever you'd scrolled to.
  const at = r?.at
  const seen = useRef(at)
  /** Saved by correcting a mark here: nothing to jump to. */
  const corrected = useRef(new Set<string>())
  useEffect(() => {
    if (at === seen.current) return
    seen.current = at
    if (at && corrected.current.has(at)) return
    // Got it: done with what you typed (it's in the result). Until then it's there to build on.
    if (right) clearDraft()
    setAgain(false)
    setTicking(null)
    setAnswer(false)
    // Started again: nothing to scroll to.
    if (at) feedback.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [at])
  const save = async () => {
    if (!ticking) return
    setBusy(true)
    try {
      onChange(await api.courses.setHandoutMark({ topicId, block: i, got: ticking, go: { read: typed.slice(0, MAX_TYPED_CHARS) } }))
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const askMarker = async () => {
    if (typed.length > MAX_TYPED_CHARS) return void toast('That’s too long to mark at once. Shorten it a bit.', 'bad')
    setBusy(true)
    try {
      await api.courses.handIn({ ...of, note: '', pages: [typedPage(typed)] })
      useStore.getState().bump()
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  // Correcting a mark saves as you click. One at a time, each on top of the last, so quick clicks aren't lost.
  const [fixed, setFixed] = useState<number[] | null>(null)
  const latest = useRef<number[] | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const got = ticking ?? fixed ?? r?.got ?? []
  const set = (ks: number[], on: boolean) => {
    const flip = (cur: number[]) => (on ? [...new Set([...cur, ...ks])] : cur.filter((x) => !ks.includes(x)))
    if (ticking) return setTicking(flip(ticking))
    const next = flip(latest.current ?? r?.got ?? [])
    latest.current = next
    setFixed(next)
    queue.current = queue.current.then(async () => {
      try {
        const saved = await api.courses.setHandoutMark({ topicId, block: i, got: next })
        corrected.current.add(saved.results[i].at)
        if (latest.current === next) onChange(saved)
      } catch (e) {
        toast(errorText(e), 'bad')
      }
      if (latest.current !== next) return
      latest.current = null
      setFixed(null)
    })
  }

  const writing = !job && !ticking && (!r || again)
  const shown = !!ticking || answer || (right && !again)
  const beside = photo === 'beside'
  const photoOpen = !IS_MOBILE && !job && !ticking && (!right || again) && (beside || photo.open)
  let n = 0
  return (
    <section aria-label={label} className="rounded-xl border border-line bg-surface p-5">
      <div className={cx('grid gap-6', photoOpen && 'md:grid-cols-[minmax(0,1fr)_16rem]')}>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-[1.08rem] font-semibold">
              {label}
              {isExtra(h.blocks, q) && <span className="ml-2 text-[0.86rem] font-normal text-muted">Extension: you can finish without it</span>}
            </h3>
            <span className="shrink-0 text-[0.86rem] text-muted tabular">
              {points.length} mark{points.length === 1 ? '' : 's'}
            </span>
          </div>
          {q.stem && <Markdown>{q.stem}</Markdown>}
          <ol className="flex flex-col gap-4">
            {q.parts.map((p, k) => {
              const letter = partLetter(q, k)
              const mine = p.points.map(() => n++)
              const all = mine.every((x) => got.includes(x))
              return (
                <li key={k} className="flex gap-3">
                  {letter && <span className="font-semibold">{letter}</span>}
                  <div className="min-w-0 flex-1">
                    <Markdown>{p.q}</Markdown>
                    {writing && (
                      <Textarea
                        className="mt-2"
                        rows={isWordy(p) ? 4 : 1}
                        value={draft[k]}
                        onChange={(e) => type(k, e.target.value)}
                        aria-label={`Your answer to ${label}${letter && ` (${letter})`}`}
                        placeholder={isWordy(p) ? 'Type your answer, or do it on paper' : 'Your answer'}
                      />
                    )}
                    {ticking && draft[k].trim() && (
                      <div className="mt-2 rounded-lg border border-line px-4 py-3">
                        <div className="mb-1 text-[0.82rem] font-medium text-muted">Your answer</div>
                        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{draft[k].trim()}</p>
                      </div>
                    )}
                    {shown && (
                      <div className="mt-2 rounded-lg bg-surface-2 p-4">
                        {p.working && <Markdown>{p.working}</Markdown>}
                        {p.answer && <Markdown className={cx(p.working && 'mt-2')}>{`**Answer:** ${p.answer}`}</Markdown>}
                        <ul className="mt-3 flex flex-col gap-1 border-t border-line pt-3" aria-label="Marks">
                          {ticking && mine.length > 1 && (
                            <li>
                              <Tick on={all} onClick={() => set(mine, !all)}>
                                <span className="font-medium">I got all of it</span>
                              </Tick>
                            </li>
                          )}
                          {p.points.map((x, m) => {
                            const on = got.includes(mine[m])
                            return (
                              <li key={m}>
                                {job ? (
                                  <Markdown className="text-[0.92rem]">{`- ${x}`}</Markdown>
                                ) : (
                                  <Tick on={on} missed={!ticking && !!r} title={ticking || !r ? undefined : 'Marked wrong? Click to change it.'} disabled={!ticking && !r} onClick={() => set([mine[m]], !on)}>
                                    <Markdown className="min-w-0 flex-1">{x}</Markdown>
                                  </Tick>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
          {ticking && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-accent-soft/50 px-4 py-3">
              <span className="min-w-40 flex-1 text-[0.92rem]">
                Tick each mark you got: <b className="tabular">{ticking.length} of {points.length}</b>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setTicking(null)}>
                Back
              </Button>
              <Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>
                Save my marks
              </Button>
            </div>
          )}
          {q.hint && !right && !ticking && <Hint text={q.hint} />}
          <div ref={feedback} className="scroll-mt-20 empty:hidden">
            {r && !job && !ticking && !again && (
              <div className={cx('rounded-xl p-4', right ? 'bg-good-soft' : 'bg-warn-soft')} role="status">
                <div className="flex flex-wrap items-baseline gap-x-2 font-semibold">
                  {right ? 'That’s right' : 'Not quite yet'}
                  <span className="text-[0.88rem] font-normal text-muted tabular">
                    {got.length} of {points.length} marks{r.goes > 1 ? ` · go ${r.goes}` : ''}{r.self || r.goes === 0 ? ' · marked by you' : ''}
                  </span>
                </div>
                {r.feedback && <Markdown className="mt-2">{r.feedback}</Markdown>}
                {r.read && (
                  <details className="mt-3 text-[0.9rem]">
                    <summary className="cursor-pointer text-muted hover:text-ink">{r.self ? 'What you wrote' : 'What the marker read'}</summary>
                    {r.self ? <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{r.read}</p> : <Markdown className="mt-2">{r.read}</Markdown>}
                  </details>
                )}
              </div>
            )}
          </div>
          {!IS_MOBILE && <HandInStatus of={of} />}
          <div className="flex flex-wrap items-start gap-2">
            {writing && (
              <Button size="sm" variant={wordy && !IS_MOBILE && typed ? 'outline' : 'primary'} onClick={() => (setAnswer(false), setTicking([]))}>
                <ListChecks className="size-4" /> {wordy ? 'Mark it myself' : 'Check my answer'}
              </Button>
            )}
            {writing && wordy && !IS_MOBILE && (
              <Button size="sm" variant={typed ? 'primary' : 'outline'} disabled={!typed} loading={busy} onClick={() => void askMarker()} title={typed ? 'The AI marker checks it and tells you where to look again, without giving the answer away.' : 'Type your answer first, or send a photo of it.'}>
                <Sparkles className="size-4" /> Mark it with AI
              </Button>
            )}
            {!beside && !IS_MOBILE && writing && (
              <Button size="sm" variant="ghost" aria-expanded={photo.open} onClick={() => photo.toggle(!photo.open)}>
                <Camera className="size-4" /> {photo.open ? 'Close' : 'Send a photo'}
              </Button>
            )}
            {!ticking && <QuestionHelp kind="handout" id={topicId} index={i} handedIn={!!r} />}
            {r && !again && !job && (
              <Button size="sm" variant={right ? 'ghost' : 'outline'} onClick={() => (setAnswer(false), setAgain(true))}>
                Have another go
              </Button>
            )}
            {again && writing && (
              <Button size="sm" variant="ghost" onClick={() => setAgain(false)}>
                Back to my marks
              </Button>
            )}
            {r && !right && !again && (
              <Button size="sm" variant="ghost" aria-expanded={answer} onClick={() => setAnswer(!answer)}>
                {answer ? 'Hide the full answer' : 'Show the full answer'}
              </Button>
            )}
          </div>
        </div>
        {photoOpen && (
          <div>
            <div className="mb-2 text-center text-[0.92rem] font-medium">{r ? 'Have another go on paper' : 'Did it on paper? Send it in'}</div>
            <HandInPanel of={of} />
          </div>
        )}
      </div>
    </section>
  )
}

function Tick({ on, missed, title, disabled, onClick, children }: { on: boolean; /** Marked, and not got: a cross instead of an empty box. */ missed?: boolean; title?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={onClick} title={title} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2 rounded-lg px-2 py-1 text-left text-[0.92rem] enabled:hover:bg-surface">
      {missed ? (
        on ? <Check className="mt-1 size-4 shrink-0 text-good" /> : <X className="mt-1 size-4 shrink-0 text-bad" />
      ) : (
        <span className={cx('mt-1 grid size-4 shrink-0 place-items-center rounded border', on ? 'border-good bg-good text-surface' : 'border-muted')}>{on && <Check className="size-3" strokeWidth={3} />}</span>
      )}
      {children}
    </button>
  )
}
