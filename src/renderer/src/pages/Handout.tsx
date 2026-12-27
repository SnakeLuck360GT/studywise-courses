import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, BookOpen, Check, Download, FileText, Lightbulb, MoreHorizontal, PencilLine, Printer, RotateCcw, Tablet, Trash2, TriangleAlert, X } from 'lucide-react'
import type { CourseFull, Topic } from '@shared/course'
import { exampleDone, handoutFinished, handoutProgress, handoutReach, handoutSteps, handoutUnits, headingNumbers, isExtra, isRight, partLetter, questionLabels, questionPoints, unitCovered, type Handout, type HandoutBlock, type HandoutQuestion } from '@shared/handout'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { confirmDialog } from '../lib/dialogs'
import { writeHandouts } from '../lib/courseFlows'
import { IS_MOBILE } from '../lib/platform'
import { useRunningJob } from '../lib/jobs'
import { Shell, PageTitle } from '../components/Shell'
import { Markdown } from '../components/Markdown'
import { HandoutPaper, academicYear, firstUndone, type PaperKind } from '../components/HandoutPaper'
import { HandInCode, HandInPanel, HandInStatus, useMarkingJob } from '../components/HandInPanel'
import { HandIn } from '../components/WorksheetHandIn'
import { QuestionHelp } from '../components/QuestionHelp'
import { JobLive } from '../components/JobLive'
import { Button, Empty, Menu, MenuItem, Modal, Segmented, cx } from '../components/ui'

// A topic's handout (see @shared/handout): the lesson a step at a time, done on
// paper or an iPad and handed in from there, or the whole thing as a PDF.

const PAPERS: { value: PaperKind; label: string }[] = [
  { value: 'blank', label: 'Blank' },
  { value: 'filled', label: 'Filled in' },
  { value: 'marked', label: 'With your marks' }
]

export function HandoutPage({ topicId }: { topicId: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [t, setT] = useState<Topic | null>(null)
  const [c, setC] = useState<CourseFull | null>(null)
  const [missing, setMissing] = useState(false)
  const [view, setView] = useState<'lesson' | 'paper'>('lesson')
  const [paper, setPaper] = useState<PaperKind>('blank')
  const [whole, setWhole] = useState(false)
  const writing = useRunningJob('course_handout', 'topicId', topicId)
  useEffect(() => {
    let live = true
    api.courses
      .topic({ id: topicId })
      .then(async (x) => {
        const course = await api.courses.get({ id: x.course_id })
        if (live) (setT(x), setC(course))
      })
      .catch(() => live && setMissing(true))
    return () => {
      live = false
    }
  }, [topicId, version])
  const output = usePaperOutput(topicId)
  if (missing)
    return (
      <Shell>
        <Empty icon={<FileText className="size-7" />} title="This handout isn’t here">
          <p>Its topic may have been deleted, or hasn’t synced to this device yet.</p>
        </Empty>
      </Shell>
    )
  if (!t || !c) return null
  const h = t.handout && { ...t.handout, results: t.handout.results ?? {} }
  const title = t.content?.title ?? t.plan.title
  const week = c.weeks.find((w) => w.id === t.week_id)
  const crumb = (
    <button className="hover:text-ink" onClick={() => go({ name: 'week', courseId: c.id, weekId: t.week_id })}>
      {c.name} · {week?.label}
    </button>
  )
  if (!h)
    return (
      <Shell>
        <PageTitle eyebrow={crumb} title={title} />
        {writing ? (
          <JobLive job={writing} />
        ) : (
          <Empty icon={<FileText className="size-7" />} title="No handout yet">
            {!IS_MOBILE && (
              <Button variant="primary" className="mt-3" onClick={() => void writeHandouts([t], title)}>
                Write one
              </Button>
            )}
          </Empty>
        )}
      </Shell>
    )
  const setHandout = (next: Handout) => {
    setT({ ...t, handout: next })
    // It ticks off the topic's sections too.
    void api.courses.topic({ id: topicId }).then(setT, () => {})
  }
  const p = handoutProgress(h)
  const finished = handoutFinished(h)
  const print = (kind: PaperKind, to: 'file' | 'ipad' | 'print') => output.make({ h, course: c.name, kind, to })
  const startAgain = async () => {
    if (!(await confirmDialog('Start this handout again?', 'Your marks, feedback and ticks on it go. The handout stays the same, and so does what’s ticked off in the topic.', { confirmText: 'Start again', danger: true }))) return
    setHandout(await api.courses.resetHandout({ topicId }))
  }
  const remove = async () => {
    if (!(await confirmDialog('Delete this handout?', 'It goes from every device, with your marks. Codes on any copies you’ve printed stop working.', { confirmText: 'Delete', danger: true }))) return
    await api.courses.deleteHandout({ topicId })
    useStore.getState().bump()
    go({ name: 'week', courseId: c.id, weekId: t.week_id })
  }
  return (
    <Shell className="max-w-[1040px]">
      <PageTitle
        eyebrow={crumb}
        title={h.title}
        actions={
          <>
            {t.status === 'ready' && t.content && (
              <Button onClick={() => go({ name: 'topic', id: topicId })} title="Learn this topic in the app instead. It carries on from what you’ve ticked off here, and the other way round.">
                <BookOpen className="size-4" /> Learn in the app
              </Button>
            )}
            {!IS_MOBILE && (
              <>
                <Button loading={output.busy === 'ipad'} disabled={!!output.busy} onClick={() => void print('blank', 'ipad').then((ok) => ok && setWhole(true))}>
                  <Tablet className="size-4" /> Open on iPad
                </Button>
                <Menu
                  trigger={(open) => (
                    <Button onClick={open} disabled={!!output.busy} loading={output.busy === 'file' || output.busy === 'print'}>
                      <Download className="size-4" /> PDF
                    </Button>
                  )}
                >
                  {(close) => (
                    <>
                      <MenuItem icon={<FileText className="size-4" />} onClick={() => (close(), void print('blank', 'file'))}>
                        Blank, answers at the back
                      </MenuItem>
                      <MenuItem icon={<PencilLine className="size-4" />} onClick={() => (close(), void print('filled', 'file'))}>
                        Filled in, full working
                      </MenuItem>
                      {p.tried > 0 && (
                        <MenuItem icon={<Check className="size-4" />} onClick={() => (close(), void print('marked', 'file'))}>
                          With your marks
                        </MenuItem>
                      )}
                      <MenuItem icon={<Printer className="size-4" />} onClick={() => (close(), void print('blank', 'print'))}>
                        Print a blank one…
                      </MenuItem>
                    </>
                  )}
                </Menu>
              </>
            )}
            <Menu
              trigger={(open) => (
                <Button size="icon" variant="ghost" onClick={open} aria-label="Handout options">
                  <MoreHorizontal className="size-5" />
                </Button>
              )}
            >
              {(close) => (
                <>
                  {(Object.keys(h.results).length > 0 || Object.values(h.ticks ?? {}).some((x) => x.on)) && (
                    <MenuItem icon={<RotateCcw className="size-4" />} onClick={() => (close(), void startAgain())}>
                      Start again…
                    </MenuItem>
                  )}
                  {!IS_MOBILE && (
                    <MenuItem icon={<PencilLine className="size-4" />} onClick={() => (close(), void writeHandouts([t], title))}>
                      Write it again…
                    </MenuItem>
                  )}
                  <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => (close(), void remove())}>
                    Delete handout…
                  </MenuItem>
                </>
              )}
            </Menu>
          </>
        }
      >
        {p.right} of {p.total} questions right{p.tried > 0 && !finished && ` · ${p.total - p.tried} still to try`}{p.extra > 0 && ` · ${p.extra} extension`}{t.progress.done && ' · topic ticked off'}
      </PageTitle>
      {finished && finished.level !== 'good' && (
        <div role="status" className={cx('mb-6 flex items-start gap-3 rounded-2xl px-4 py-3 text-[0.94rem]', finished.level === 'weak' ? 'bg-bad-soft' : 'bg-warn-soft')}>
          <TriangleAlert className={cx('mt-0.5 size-5 shrink-0', finished.level === 'weak' ? 'text-bad' : 'text-warn')} />
          <div>
            <p className="font-medium">
              {finished.level === 'weak' ? 'You don’t know this one yet' : 'This one’s still shaky'}: {finished.percent}% of the marks
            </p>
            <p className="mt-0.5 text-muted">{t.progress.done && 'The topic’s ticked off because you’ve tried every practice question. '}Have another go at the orange steps. Cram papers will ask about what you missed.</p>
          </div>
        </div>
      )}
      {writing && (
        <div className="mb-6">
          <JobLive job={writing} />
        </div>
      )}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'lesson', label: 'Step by step' },
            { value: 'paper', label: 'Whole handout' }
          ]}
        />
        {view === 'paper' && <Segmented value={paper} onChange={setPaper} options={PAPERS.filter((x) => x.value !== 'marked' || p.tried)} />}
        {view === 'paper' && !IS_MOBILE && (
          <Button size="sm" className="ml-auto" onClick={() => setWhole(true)}>
            Hand in the whole thing
          </Button>
        )}
      </div>
      {view === 'lesson' ? (
        <Lesson key={h.written_at} t={t} h={h} onChange={setHandout} />
      ) : (
        <div className="pb-10">
          {!IS_MOBILE && <HandInStatus of={{ kind: 'handout', id: topicId, block: null }} />}
          <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
            <HandoutPaper h={h} course={c.name} kind={paper} />
          </div>
        </div>
      )}
      <WholeHandIn topicId={topicId} open={whole} onClose={() => setWhole(false)} sheet={output.sent} />
      {output.portal}
    </Shell>
  )
}

// ---------------------------------------------------------------------------
// Step by step

const stepKey = (topicId: string, h: Handout) => `studywise.handoutStep.${topicId}.${h.written_at}`

function Lesson({ t, h, onChange }: { t: Topic; h: Handout; onChange: (h: Handout) => void }) {
  const topicId = t.id
  const sections = t.content?.sections
  const units = useMemo(() => handoutUnits(h.blocks, sections ?? []), [h.blocks, sections])
  /** Its sections are ticked off, by the example or by learning them in the app. */
  const covered = (block: number) => {
    const u = units.find((x) => x.block === block)
    return t.progress.done || exampleDone(h, block) || (!!u && unitCovered(u, t.progress.section))
  }
  const steps = useMemo(() => handoutSteps(h.blocks), [h.blocks])
  const labels = useMemo(() => questionLabels(h.blocks), [h.blocks])
  const [at, setAt] = useState(() => {
    const saved = Number(localStorage.getItem(stepKey(topicId, h)) ?? NaN)
    const here = Number.isInteger(saved) && saved >= 0 && saved < steps.length ? saved : firstUndone(h)
    // Further on in the app than on here: skip to the first example you haven't covered.
    if (t.progress.done || !sections || t.progress.section <= handoutReach(h, sections, 0)) return here
    const next = units.find((u) => !unitCovered(u, t.progress.section) && !exampleDone(h, u.block))
    return next ? Math.max(here, steps.findIndex((s) => s.read.includes(next.block) || s.question === next.block)) : here
  })
  const top = useRef<HTMLDivElement>(null)
  const to = (n: number) => {
    setAt(n)
    localStorage.setItem(stepKey(topicId, h), String(n))
    top.current?.scrollIntoView({ block: 'start' })
  }
  const tick = async (block: number, on: boolean) => {
    try {
      onChange(await api.courses.tickHandoutExample({ topicId, block, on }))
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const step = steps[at]
  const q = step.question === null ? null : (h.blocks[step.question] as HandoutQuestion)
  const right = q ? isRight(q, h.results[step.question!]) : true
  const extra = !!q && isExtra(h.blocks, q)
  const last = at === steps.length - 1
  return (
    <div ref={top} className="flex scroll-mt-20 flex-col gap-6 pb-10">
      <ol className="flex flex-wrap gap-1.5" aria-label="Steps">
        {steps.map((s, i) => {
          const b = s.question === null ? null : h.blocks[s.question]
          const r = s.question === null ? undefined : h.results[s.question]
          const ok = b?.type === 'question' && isRight(b, r)
          const name = s.question === null ? 'Read' : labels.get(s.question)!
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => to(i)}
                aria-current={i === at ? 'step' : undefined}
                aria-label={`Step ${i + 1}: ${name}${ok ? ', right' : r ? ', not right yet' : ''}`}
                title={b && isExtra(h.blocks, b) ? `${name} (extension)` : name}
                className={cx(
                  'grid size-8 place-items-center rounded-full border text-[0.84rem] font-medium tabular transition-colors',
                  ok ? 'border-good/40 bg-good-soft text-good' : r ? 'border-warn/40 bg-warn-soft text-warn' : 'border-line bg-surface text-muted hover:text-ink',
                  i === at && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg)]'
                )}
              >
                {ok ? <Check className="size-4" /> : i + 1}
              </button>
            </li>
          )
        })}
      </ol>
      {step.read.length > 0 && (
        <div className="flex flex-col gap-4">
          {step.read.map((i) => (
            <Read key={i} b={h.blocks[i]} n={headingNumbers(h.blocks).get(i)} label={labels.get(i)} topicId={topicId} i={i} example={h.blocks[i].type === 'example' ? { covered: covered(i), ticked: !!h.ticks?.[i]?.on, covers: units.filter((u) => u.block === i).flatMap((u) => (sections ?? []).slice(u.from, u.to).map((s) => s.heading.replace(/:\s*$/, ''))), waits: !t.progress.done && units.some((u) => u.block === i && u.to > u.from && u.to === sections?.length), onTick: (on) => void tick(i, on) } : undefined} />
          ))}
        </div>
      )}
      {q && <Try key={step.question} topicId={topicId} h={h} i={step.question!} q={q} label={labels.get(step.question!)!} onChange={onChange} />}
      <div className="flex items-center gap-3 border-t border-line pt-5">
        <Button disabled={at === 0} onClick={() => to(at - 1)}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <span className="flex-1" />
        {!last && (
          <Button variant={right ? 'primary' : 'outline'} onClick={() => to(at + 1)}>
            {right ? 'Next step' : h.results[step.question!] ? 'Move on' : extra ? 'Skip' : 'Skip for now'} <ArrowRight className="size-4" />
          </Button>
        )}
      </div>
    </div>
  )
}

function Hint({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[0.9rem]">
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-warn" />
      <Markdown className="min-w-0">{text}</Markdown>
    </div>
  )
}

interface ExampleState {
  covered: boolean
  ticked: boolean
  /** The topic's sections it ticks off. */
  covers: string[]
  /** One of them is the topic's last section, which waits for the practice questions. */
  waits: boolean
  onTick: (on: boolean) => void
}

function Read({ b, n, label, topicId, i, example }: { b: HandoutBlock; n?: number; label?: string; topicId: string; i: number; example?: ExampleState }) {
  if (b.type === 'heading')
    return (
      <h2 className="text-[1.25rem] font-semibold tracking-tight">
        {n}. {b.text}
      </h2>
    )
  if (b.type === 'notes')
    return (
      <div className={cx(b.hint && 'grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_15rem]')}>
        <Markdown className="max-w-[72ch]">{b.md}</Markdown>
        {b.hint && <Hint text={b.hint} />}
      </div>
    )
  if (b.type === 'box')
    return (
      <div className="max-w-[78ch] rounded-2xl border-[1.5px] border-ink/70 bg-surface px-5 py-4">
        {b.title && <div className="mb-1 font-semibold">{b.title}</div>}
        <Markdown>{b.md}</Markdown>
      </div>
    )
  if (b.type === 'example')
    return (
      <section aria-label={label} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
        <h3 className="text-[1.08rem] font-semibold">{label}</h3>
        <Markdown>{b.stem}</Markdown>
        <ol className="flex flex-col gap-4">
          {b.steps.map((s, k) => (
            <li key={k} className="flex gap-3">
              <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[0.82rem] font-semibold text-accent tabular">{k + 1}</span>
              <div className="min-w-0 flex-1">
                {s.say && <Markdown className="max-w-[72ch]">{s.say}</Markdown>}
                {s.working && <Markdown className={cx('rounded-lg bg-surface-2 px-4 py-3', s.say && 'mt-2')}>{s.working}</Markdown>}
              </div>
            </li>
          ))}
        </ol>
        {b.answer && <Markdown>{`**Answer:** ${b.answer}`}</Markdown>}
        {b.hint && <Hint text={b.hint} />}
        <div className="flex flex-wrap items-start gap-2">
          {example &&
            (example.covered && !example.ticked ? (
              <span className="inline-flex items-center gap-1.5 px-1 py-1.5 text-[0.9rem] font-medium text-good">
                <Check className="size-4" /> Done
              </span>
            ) : (
              <Button size="sm" variant={example.ticked ? 'soft' : 'outline'} aria-pressed={example.ticked} onClick={() => example.onTick(!example.ticked)}>
                <Check className="size-4" /> {example.ticked ? 'Done' : 'I’ve done this one'}
              </Button>
            ))}
          <QuestionHelp kind="handout" id={topicId} index={i} handedIn={false} example />
        </div>
        {!!example?.covers.length && <p className="text-[0.86rem] text-muted">{example.covered ? 'Covers' : 'Ticks off'} in the topic: {example.covers.join(' · ')}{example.waits && '. The last one ticks once you’ve tried every practice question.'}</p>}
      </section>
    )
  return null
}

/** One question: have a go on paper, send it, get pointers, and go again until it's right. */
function Try({ topicId, h, i, q, label, onChange }: { topicId: string; h: Handout; i: number; q: HandoutQuestion; label: string; onChange: (h: Handout) => void }) {
  const of = { kind: 'handout' as const, id: topicId, block: i }
  const r = h.results[i]
  const right = isRight(q, r)
  const points = questionPoints(q)
  const [answer, setAnswer] = useState(false)
  const [again, setAgain] = useState(false)
  const job = useMarkingJob(of)
  const feedback = useRef<HTMLDivElement>(null)
  // Marks just in: show them, wherever you'd scrolled to.
  const at = r?.at
  const seen = useRef(at)
  useEffect(() => {
    if (at === seen.current) return
    seen.current = at
    setAgain(false)
    feedback.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [at])
  const mark = async (got: number[]) => {
    try {
      onChange(await api.courses.setHandoutMark({ topicId, block: i, got }))
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const flip = (k: number) => mark(r?.got.includes(k) ? r.got.filter((x) => x !== k) : [...(r?.got ?? []), k])
  let n = 0
  const handIn = !IS_MOBILE && !job && (!right || again)
  return (
    <section aria-label={label} className="rounded-xl border border-line bg-surface p-5">
      <div className={cx('grid gap-6', handIn && 'md:grid-cols-[minmax(0,1fr)_16rem]')}>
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
          {answer && !r && !job && <p className="text-[0.9rem] text-muted">Tick each mark you got.</p>}
          <ol className="flex flex-col gap-3">
            {q.parts.map((p, k) => {
              const letter = partLetter(q, k)
              return (
                <li key={k} className="flex gap-3">
                  {letter && <span className="font-semibold">{letter}</span>}
                  <div className="min-w-0 flex-1">
                    <Markdown>{p.q}</Markdown>
                    {(answer || right) && (
                      <div className="mt-2 rounded-lg bg-surface-2 p-4">
                        {p.working && <Markdown>{p.working}</Markdown>}
                        {p.answer && <Markdown className={cx(p.working && 'mt-2')}>{`**Answer:** ${p.answer}`}</Markdown>}
                        <ul className="mt-3 flex flex-col gap-1 border-t border-line pt-3">
                          {p.points.map((x) => {
                            const at = n++
                            const got = r?.got.includes(at)
                            return (
                              <li key={at}>
                                {!job ? (
                                  <button type="button" role="checkbox" aria-checked={!!got} onClick={() => void flip(at)} title={r ? 'Marked wrong? Click to change it.' : 'Click if you got this mark.'} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2 rounded-lg px-2 py-1 text-left text-[0.92rem] hover:bg-surface">
                                    {got ? <Check className="mt-1 size-4 shrink-0 text-good" /> : r ? <X className="mt-1 size-4 shrink-0 text-bad" /> : <span className="mt-1 size-4 shrink-0 rounded border border-muted" />}
                                    <Markdown className="min-w-0 flex-1">{x}</Markdown>
                                  </button>
                                ) : (
                                  <Markdown className="text-[0.92rem]">{`- ${x}`}</Markdown>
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
          {q.hint && !right && <Hint text={q.hint} />}
          <div ref={feedback} className="scroll-mt-20">
            {r && !job && (
              <div className={cx('rounded-xl p-4', right ? 'bg-good-soft' : 'bg-warn-soft')} role="status">
                <div className="flex flex-wrap items-baseline gap-x-2 font-semibold">
                  {right ? 'That’s right' : 'Not quite yet'}
                  <span className="text-[0.88rem] font-normal text-muted tabular">
                    {r.got.length} of {points.length} marks{r.goes > 1 ? ` · go ${r.goes}` : r.goes === 0 ? ' · marked by you' : ''}
                  </span>
                </div>
                {r.feedback && <Markdown className="mt-2">{r.feedback}</Markdown>}
                {r.read && (
                  <details className="mt-3 text-[0.9rem]">
                    <summary className="cursor-pointer text-muted hover:text-ink">What the marker read</summary>
                    <Markdown className="mt-2">{r.read}</Markdown>
                  </details>
                )}
              </div>
            )}
          </div>
          {!IS_MOBILE && <HandInStatus of={of} />}
          <div className="flex flex-wrap items-start gap-2">
            <QuestionHelp kind="handout" id={topicId} index={i} handedIn={!!r} />
            {!right && (
              <Button size="sm" variant="ghost" aria-expanded={answer} onClick={() => setAnswer(!answer)}>
                {answer ? 'Hide the full answer' : r ? 'Show the full answer' : 'Show the answer and mark it myself'}
              </Button>
            )}
            {answer && !r && !job && (
              <Button size="sm" onClick={() => void mark([])}>
                I didn’t get any
              </Button>
            )}
            {right && !again && !IS_MOBILE && (
              <Button size="sm" variant="ghost" onClick={() => setAgain(true)}>
                Hand in another go
              </Button>
            )}
          </div>
        </div>
        {handIn && (
          <div>
            <div className="mb-2 text-center text-[0.92rem] font-medium">{r ? 'Have another go' : 'Done it? Send it in'}</div>
            <HandInPanel of={of} />
          </div>
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// The whole thing: on an iPad, or handed in at once

function WholeHandIn({ topicId, open, onClose, sheet }: { topicId: string; open: boolean; onClose: () => void; sheet: boolean }) {
  const of = { kind: 'handout' as const, id: topicId, block: null }
  const job = useMarkingJob(of)
  const [here, setHere] = useState(false)
  // It arrived: nothing left to scan.
  useEffect(() => {
    if (job && open) onClose()
  }, [job?.id])
  useEffect(() => {
    if (!open) setHere(false)
  }, [open])
  return (
    <Modal open={open} onClose={onClose} title={sheet ? 'Open it on your iPad' : 'Hand in the whole handout'}>
      {here ? (
        <HandIn of={of} onDone={onClose} />
      ) : (
        <div className="flex flex-col items-center gap-3">
          <HandInCode
            of={of}
            size={220}
            help={
              sheet
                ? 'Scan it with your iPad and press Open in Goodnotes. When you’ve finished, export it as a PDF and send it back from the same page.'
                : 'Scan it, then send your finished PDF or photos of every page. Questions you’ve left blank aren’t marked.'
            }
          />
          <Button size="sm" onClick={() => setHere(true)}>
            Use this computer instead
          </Button>
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Making the PDF: laid out in the window where only the printer sees it

interface PaperJob {
  h: Handout
  course: string
  kind: PaperKind
  to: 'file' | 'ipad' | 'print'
}

function usePaperOutput(topicId: string) {
  const [job, setJob] = useState<(PaperJob & { codes: Record<string, string> | null }) | null>(null)
  const [busy, setBusy] = useState<PaperJob['to'] | null>(null)
  const [sent, setSent] = useState(false)
  const working = useRef(false)
  const make = useCallback(
    async (j: PaperJob): Promise<boolean> => {
      if (working.current) return false
      working.current = true
      setBusy(j.to)
      try {
        // Without them it still prints: you hand in from the computer's own code.
        const codes =
          j.kind === 'blank'
            ? await api.courses.handoutCodes({ topicId }).catch((e) => {
                toast(`No codes on this copy: ${errorText(e)}`, 'info')
                return null
              })
            : null
        setJob({ ...j, codes })
        // Laid out, with the maths fonts in, or formulas come out in the wrong one.
        await new Promise((ok) => setTimeout(ok, 400))
        await document.fonts.ready
        if (j.to === 'print') {
          window.print()
          return true
        }
        const what = j.kind === 'filled' ? ' (filled in)' : j.kind === 'marked' ? ' (marked)' : ''
        const r = await api.courses.handoutPdf({ topicId, name: `${j.h.title.slice(0, 150)} handout${what}`, footer: `${j.h.title} – ${j.course} ${academicYear()}`.slice(0, 300), to: j.to })
        if (j.to === 'ipad') setSent(true)
        else if (r) toast('PDF saved', 'good')
        return !!r
      } catch (e) {
        toast(errorText(e), 'bad')
        return false
      } finally {
        working.current = false
        setJob(null)
        setBusy(null)
      }
    },
    [topicId]
  )
  const portal =
    job &&
    createPortal(
      <div className="print-sheet">
        <HandoutPaper h={job.h} course={job.course} kind={job.kind} codes={job.codes} />
      </div>,
      document.body
    )
  return { make, busy, portal, sent }
}
