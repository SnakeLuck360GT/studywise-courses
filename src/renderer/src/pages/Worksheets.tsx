import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { encode } from 'uqr'
import { ArrowRight, Check, Copy, FileText, Pencil, Printer, QrCode, RefreshCw, Smartphone, Sparkles, Trash2, X } from 'lucide-react'
import { COURSE_TEST_LEVELS, COURSE_TEST_LEVEL_INFO, sortWeeks, type CourseFull } from '@shared/course'
import {
  WORKSHEET_COUNT,
  WORKSHEET_STYLES,
  WORKSHEET_STYLE_INFO,
  cleanWorksheetSetup,
  worksheetLink,
  worksheetMarks,
  type WorksheetFull,
  type WorksheetPage as Page,
  type WorksheetQuestion,
  type WorksheetSetup,
  type WorksheetSubmission,
  type WorksheetSummary
} from '@shared/worksheet'
import type { CloudStatus } from '@shared/types'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { askText, confirmDialog } from '../lib/dialogs'
import { useRunningJob } from '../lib/jobs'
import { IS_MOBILE, IS_SITE, PHONE_UI, mobile } from '../lib/platform'
import { Shell, PageTitle } from '../components/Shell'
import { JobLive } from '../components/JobLive'
import { Markdown } from '../components/Markdown'
import { ExampleBank, flushExampleSaves } from '../components/ExampleBank'
import { ExamModelPick, lastExamModel } from '../components/ModelPick'
import { HandIn, PageThumbs } from '../components/WorksheetHandIn'
import { Button, Dots, Empty, Field, InfoTip, Input, Modal, Pill, Segmented, Select, Textarea, cx } from '../components/ui'

// Worksheets: questions to do on paper, handed in as photos or a PDF from any
// device, and marked against the mark scheme (see @shared/worksheet).

const pct = (r: { score: number; total: number }) => Math.round((r.score / Math.max(1, r.total)) * 100)
const tone = (p: number) => (p >= 70 ? 'text-good' : p >= 40 ? 'text-warn' : 'text-bad')
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

// ---------------------------------------------------------------------------
// A course's worksheets, and writing a new one

export function WorksheetsPage({ courseId }: { courseId: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [c, setC] = useState<CourseFull | null>(null)
  const [list, setList] = useState<WorksheetSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const writing = useRunningJob('course_worksheet', 'courseId', courseId)
  useEffect(() => {
    let live = true
    Promise.all([api.courses.get({ id: courseId }), api.courses.worksheets({ courseId })])
      .then(([course, sheets]) => live && (setC(course), setList(sheets)))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [courseId, version])
  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c) return null
  return (
    <Shell>
      <PageTitle
        eyebrow={
          <button className="hover:text-ink" onClick={() => go({ name: 'course', id: c.id })}>
            {c.name}
          </button>
        }
        title="Worksheets"
      >
        Exam questions to work through on paper. Hand in photos of your working from any device and get them marked line by line.
      </PageTitle>
      <div className="flex flex-col gap-10 pb-10">
        {writing && (
          <section className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5" aria-label="Writing your worksheet">
            <div className="mb-4 font-semibold">
              Writing your worksheet <Dots />
            </div>
            <JobLive job={writing} />
            <Button className="mt-4" size="sm" variant="ghost" onClick={() => void api.jobs.cancel({ id: writing.id })}>
              Cancel
            </Button>
          </section>
        )}
        {list.length > 0 && (
          <ul className="flex flex-col gap-2" aria-label="Your worksheets">
            {list.map((w) => (
              <li key={w.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                <FileText className="size-5 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{w.name}</span>
                  <span className="block truncate text-[0.84rem] text-muted">
                    {plural(w.questions, 'question')} · {plural(w.marks, 'mark')} · {fmtDay(w.written_at)}
                  </span>
                </span>
                {w.waiting ? <Pill tone="accent">Being marked</Pill> : w.last ? <span className={cx('font-semibold tabular', tone(pct(w.last)))}>{pct(w.last)}%</span> : null}
                <Button size="sm" variant={w.goes ? 'soft' : 'primary'} onClick={() => go({ name: 'worksheet', id: w.id })}>
                  {w.last ? 'Go over it' : 'Open'} <ArrowRight className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {IS_SITE ? (
          !list.length && (
            <Empty icon={<FileText className="size-7" />} title="No worksheets yet">
              <p>Make one in the Studywise app on your computer. Once it syncs, you can hand in your answers here.</p>
            </Empty>
          )
        ) : (
          <NewWorksheet c={c} busy={!!writing} last={list.length > 0} />
        )}
      </div>
    </Shell>
  )
}

function NewWorksheet({ c, busy, last }: { c: CourseFull; busy: boolean; last: boolean }) {
  const weeks = sortWeeks(c.weeks).filter((w) => w.topics.length)
  const [s, setS] = useState<WorksheetSetup>(() => cleanWorksheetSetup({ style: c.focus.includes('formula') || !c.focus.length ? 'maths' : 'written' }))
  const [examples, setExamples] = useState(0)
  const [starting, setStarting] = useState(false)
  const set = (patch: Partial<WorksheetSetup>) => setS((cur) => ({ ...cur, ...patch }))
  const all = !s.weekIds.length
  const toggle = (id: string) => {
    const on = all ? weeks.map((w) => w.id) : s.weekIds
    const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id]
    // At least one week stays on; every week is the same as not choosing.
    if (next.length) set({ weekIds: next.length === weeks.length ? [] : next })
  }
  const write = async () => {
    setStarting(true)
    try {
      await flushExampleSaves()
      await api.courses.writeWorksheet({ courseId: c.id, setup: cleanWorksheetSetup(s), model: lastExamModel('worksheet') })
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setStarting(false)
    }
  }
  if (!weeks.length)
    return (
      <Empty icon={<FileText className="size-7" />} title="Plan some weeks first">
        <p>Worksheets are made from the course’s topics.</p>
      </Empty>
    )
  return (
    <section className="flex flex-col gap-6">
      <h2 className="text-[1.1rem] font-semibold tracking-tight">{last ? 'Make another' : 'Make a worksheet'}</h2>
      <div className="flex flex-col gap-2">
        <span className="text-[0.92rem] font-medium">Kind of question</span>
        <Segmented value={s.style} onChange={(style) => set({ style })} options={WORKSHEET_STYLES.map((v) => ({ value: v, label: WORKSHEET_STYLE_INFO[v].label }))} className="self-start" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[0.92rem] font-medium">Weeks it covers</span>
        <div className="flex flex-wrap gap-2">
          {weeks.map((w) => {
            const on = all || s.weekIds.includes(w.id)
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => toggle(w.id)}
                aria-pressed={on}
                className={cx('rounded-full border px-3 py-1 text-[0.88rem] font-medium transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
              >
                {w.label}
              </button>
            )
          })}
        </div>
      </div>
      <div>
        <div className="flex items-center gap-1.5 text-[0.92rem] font-medium">
          Past paper questions to copy
          <InfoTip label="About example questions">Screenshots of real past papers work best. The worksheet copies their style, but every question comes from your course. Shared with cram papers and the end-of-course test.</InfoTip>
        </div>
        <div className="-mx-3.5">
          <ExampleBank courseId={c.id} onCount={setExamples} pasteAnywhere />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1.2fr)_minmax(0,1.6fr)]">
        <Field label="Questions">
          <Input type="number" min={WORKSHEET_COUNT.min} max={WORKSHEET_COUNT.max} value={s.count} onChange={(e) => set({ count: Number(e.target.value) })} onBlur={() => set({ count: cleanWorksheetSetup(s).count })} />
        </Field>
        <Field label="How hard">
          <Select value={s.difficulty} onChange={(e) => set({ difficulty: e.target.value as WorksheetSetup['difficulty'] })}>
            {COURSE_TEST_LEVELS.map((l) => (
              <option key={l} value={l}>
                {COURSE_TEST_LEVEL_INFO[l].label}
                {l === 'examples' && !examples ? ' (none yet: medium)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Anything else? (optional)">
          <Textarea rows={1} value={s.instructions} maxLength={4000} onChange={(e) => set({ instructions: e.target.value })} placeholder="e.g. Lots of integration by parts." />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button variant="primary" size="lg" loading={starting} disabled={busy} onClick={() => void write()}>
          <Sparkles className="size-4" /> Write the worksheet
        </Button>
        <span className="text-[0.88rem] text-muted">Leans on the topics you need most.</span>
        <ExamModelPick kind="worksheet" className="ml-auto" />
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// One worksheet: its questions, handing in, and the marks

export function WorksheetPage({ id }: { id: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [w, setW] = useState<WorksheetFull | null>(null)
  const [missing, setMissing] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [qr, setQr] = useState(false)
  const [handed, setHanded] = useState(false)
  // Its code has been shown, so photos are on their way: look for them often (the usual sync is every minute), for up to 30 minutes.
  const [expecting, setExpecting] = useState(false)
  useEffect(() => {
    if (qr) setExpecting(true)
  }, [qr])
  useEffect(() => {
    if (!expecting || IS_MOBILE) return
    const until = Date.now() + 30 * 60_000
    const t = setInterval(() => {
      if (Date.now() > until) return setExpecting(false)
      void api.sync
        .cloudStatus()
        .then((s) => (s.on ? api.sync.cloudNow() : undefined))
        .catch(() => {})
    }, 10_000)
    return () => clearInterval(t)
  }, [expecting])
  const marks = useRef<HTMLDivElement>(null)
  const latest = w?.submissions[0]?.id
  const handedIn = w?.submissions.length ?? 0
  const before = useRef(handedIn)
  useEffect(() => {
    // One arrived: that's what we were looking for.
    if (handedIn > before.current) (setExpecting(false), setQr(false))
    before.current = handedIn
  }, [handedIn])
  // Just handed in: up to where the marks will be, once it's there.
  useEffect(() => {
    if (!handed || !latest) return
    marks.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setHanded(false)
  }, [handed, latest])
  // Handed in here on a phone or the website: the marks come from the computer, so look for them often while you wait.
  const waiting = !!w?.submissions[0] && !w.submissions[0].result && !w.submissions[0].error
  useEffect(() => {
    if (!waiting || !IS_MOBILE) return
    const until = Date.now() + 10 * 60_000
    const t = setInterval(() => {
      if (Date.now() > until) clearInterval(t)
      else if (!document.hidden) void mobile().sync.now().catch(() => {})
    }, 10_000)
    return () => clearInterval(t)
  }, [waiting])
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    let live = true
    api.courses
      .worksheet({ id })
      .then((x) => live && (setW(x), setMissing(false)))
      .catch(() => live && setMissing(true))
    return () => {
      live = false
    }
  }, [id, version])

  if (missing && !w) return <NotHere id={id} />
  if (!w) return null
  const go1 = w.submissions.find((s) => s.id === picked) ?? w.submissions[0]
  const update = (s: WorksheetSubmission) => {
    setW({ ...w, submissions: w.submissions.map((x) => (x.id === s.id ? s : x)) })
  }
  const handIn = <HandIn worksheetId={w.id} again={w.submissions.length > 0} onPhone={PHONE_UI ? undefined : () => setQr(true)} onDone={() => (setPicked(null), setHanded(true))} />
  const remove = async () => {
    if (!(await confirmDialog('Delete this worksheet?', 'Its questions, the photos you handed in and your marks go, on every device.', { confirmText: 'Delete', danger: true }))) return
    await api.courses.deleteWorksheet({ id: w.id })
    useStore.getState().bump()
    go({ name: 'worksheets', courseId: w.course_id })
  }
  const rename = async () => {
    const name = await askText('Rename worksheet', { label: 'Name', initial: w.name, confirmText: 'Rename' })
    if (name?.trim()) setW(await api.courses.renameWorksheet({ id: w.id, name }))
  }
  return (
    <Shell className="max-w-[860px]">
      <PageTitle
        eyebrow={
          <button className="hover:text-ink" onClick={() => go({ name: 'worksheets', courseId: w.course_id })}>
            {w.course_name} · worksheets
          </button>
        }
        title={w.name}
        actions={
          <>
            {!PHONE_UI && (
              <Button onClick={() => setQr(true)}>
                <QrCode className="size-4" /> Hand in on phone
              </Button>
            )}
            {(!IS_MOBILE || IS_SITE) && (
              <Button onClick={() => setPrinting(true)}>
                <Printer className="size-4" /> Print
              </Button>
            )}
            <Button size="icon" variant="ghost" onClick={() => void rename()} aria-label="Rename the worksheet">
              <Pencil className="size-4" />
            </Button>
            <Button size="icon" variant="ghost" onClick={() => void remove()} aria-label="Delete the worksheet">
              <Trash2 className="size-4" />
            </Button>
          </>
        }
      >
        {plural(w.questions.length, 'question')} · {plural(worksheetMarks(w), 'mark')}. Do it on paper, then hand in your working.
      </PageTitle>
      <div className="flex flex-col gap-8 pb-10">
        {/* On a phone you're here to hand in: that comes first. */}
        {PHONE_UI && !go1 && handIn}
        {go1 && (
          <div ref={marks} className="scroll-mt-20">
            <Marked key={go1.id} s={go1} all={w.submissions} onPick={setPicked} />
          </div>
        )}
        <ol className="flex flex-col gap-4" aria-label="Questions">
          {w.questions.map((q, i) => (
            <Question key={i} n={i + 1} q={q} s={go1?.result ? go1 : null} i={i} onMark={update} />
          ))}
        </ol>
        {(!PHONE_UI || go1) && handIn}
      </div>
      <PhoneCode id={w.id} open={qr} onClose={() => setQr(false)} />
      {printing && <PrintSheet w={w} onDone={() => setPrinting(false)} />}
    </Shell>
  )
}

/** A link opened before the worksheet has synced to this device. */
function NotHere({ id }: { id: string }) {
  const go = useStore((s) => s.go)
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    setBusy(true)
    try {
      const s = await mobile().sync.now()
      if (s.error) toast(s.error, 'bad')
      useStore.getState().bump()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Shell>
      <Empty icon={<FileText className="size-7" />} title="This worksheet isn’t here yet">
        <p>
          {IS_MOBILE
            ? 'It shows up as soon as your library has synced to this device. If it doesn’t, check you’re signed in to the same account as your computer, with cloud sync on.'
            : 'It may have been deleted, or hasn’t synced to this computer yet.'}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {IS_MOBILE && (
            <Button variant="primary" loading={busy} onClick={() => void sync()}>
              <RefreshCw className="size-4" /> Sync now
            </Button>
          )}
          <Button onClick={() => go({ name: 'courses' })}>Go to Courses</Button>
        </div>
      </Empty>
    </Shell>
  )
}

/** A go: how it went, or where it's got to; its photos; and the goes before it. */
function Marked({ s, all, onPick }: { s: WorksheetSubmission; all: WorksheetSubmission[]; onPick: (id: string) => void }) {
  const job = useRunningJob('course_worksheet_mark', 'submissionId', s.id)
  const offline = useStore((x) => x.offline)
  const [pages, setPages] = useState<Page[] | null>(null)
  const [starting, setStarting] = useState(false)
  const mark = async () => {
    setStarting(true)
    try {
      await api.courses.markWorksheet({ submissionId: s.id })
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setStarting(false)
    }
  }
  const remove = async () => {
    if (!(await confirmDialog('Delete this go?', 'Its photos and marks go, on every device.', { confirmText: 'Delete', danger: true }))) return
    await api.courses.deleteWorksheetGo({ submissionId: s.id })
    useStore.getState().bump()
  }
  const r = s.result
  return (
    <section className="rounded-xl border border-line bg-surface p-5" aria-label="Your marks">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          {r ? (
            <div className="flex items-baseline gap-2.5">
              <span className={cx('text-[2rem] leading-none font-semibold tracking-tight tabular', tone(pct(r)))}>{pct(r)}%</span>
              <span className="text-muted tabular">
                {r.score} of {r.total} marks
              </span>
            </div>
          ) : (
            <h2 className="text-[1.05rem] font-semibold">
              {job ? (
                <>
                  Marking your answers <Dots />
                </>
              ) : s.error ? (
                'It couldn’t be marked'
              ) : (
                'Handed in'
              )}
            </h2>
          )}
        </div>
        {all.length > 1 && (
          <Select value={s.id} onChange={(e) => onPick(e.target.value)} className="h-8 w-auto text-[0.86rem]" aria-label="Which go">
            {all.map((x, i) => (
              <option key={x.id} value={x.id}>
                Go {all.length - i}, {fmtDay(x.created_at)}
                {x.result ? ` (${pct(x.result)}%)` : ''}
              </option>
            ))}
          </Select>
        )}
      </div>
      {job ? (
        <div className="mt-4">
          <JobLive job={job} />
        </div>
      ) : s.error ? (
        <p className="mt-2 text-[0.92rem] text-bad">{s.error}</p>
      ) : (
        !r && (
          <p className="mt-2 text-[0.92rem] text-muted">
            {IS_MOBILE
              ? 'Your computer marks it once it syncs there, so Studywise needs to be open on it. The marks show up here.'
              : s.here < s.pages
                ? `${s.here} of ${s.pages} pages have arrived. It’s marked when the rest sync.`
                : offline
                  ? 'Offline mode is on. Turn it off to have this marked.'
                  : 'It’s ready to be marked.'}
          </p>
        )
      )}
      {r?.overall && <Markdown className="mt-4">{r.overall}</Markdown>}
      {s.note && <p className="mt-3 text-[0.88rem] text-muted">Your note: {s.note}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() =>
            pages
              ? setPages(null)
              : void api.courses
                  .worksheetPages({ submissionId: s.id })
                  .then(setPages)
                  .catch((e) => toast(errorText(e), 'bad'))
          }
          aria-expanded={!!pages}
        >
          {pages ? 'Hide your pages' : `Your pages (${s.pages})`}
        </Button>
        {!IS_SITE && !job && !offline && s.here >= s.pages && (
          <Button size="sm" variant={r ? 'ghost' : 'primary'} loading={starting} onClick={() => void mark()}>
            {r ? 'Mark it again' : s.error ? 'Try again' : 'Mark it now'}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void remove()}>
          Delete this go
        </Button>
      </div>
      {pages && (
        <div className="mt-4">
          <PageThumbs pages={pages} />
        </div>
      )}
    </section>
  )
}

function Question({ n, q, s, i, onMark }: { n: number; q: WorksheetQuestion; s: WorksheetSubmission | null; i: number; onMark: (s: WorksheetSubmission) => void }) {
  const [answer, setAnswer] = useState(false)
  const m = s?.result?.marks[i]
  const flip = async (k: number) => {
    if (!s || !m) return
    try {
      onMark(await api.courses.setWorksheetMark({ submissionId: s.id, question: i, got: m.got.includes(k) ? m.got.filter((x) => x !== k) : [...m.got, k] }))
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <li className="rounded-xl border border-line bg-surface p-5">
      <div className="mb-2 flex items-baseline justify-between gap-3 text-[0.86rem] text-muted">
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">Question {n}</span>
          {q.topic && ` · ${q.topic}`}
        </span>
        <span className={cx('shrink-0 tabular', m && 'font-semibold', m && tone(pct({ score: m.got.length, total: q.points.length })))}>{m ? `${m.got.length}/${q.points.length}` : plural(q.points.length, 'mark')}</span>
      </div>
      <Markdown>{q.q}</Markdown>
      {m && (
        <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          {m.feedback && <Markdown>{m.feedback}</Markdown>}
          <ul className="flex flex-col gap-1" aria-label={`Marks for question ${n}`}>
            {q.points.map((p, k) => {
              const got = m.got.includes(k)
              return (
                <li key={k}>
                  <button type="button" role="checkbox" aria-checked={got} onClick={() => void flip(k)} title="Marked wrong? Click to change it." className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2 rounded-lg px-2 py-1 text-left text-[0.92rem] hover:bg-surface-2">
                    {got ? <Check className="mt-1 size-4 shrink-0 text-good" /> : <X className="mt-1 size-4 shrink-0 text-bad" />}
                    <Markdown className="min-w-0 flex-1">{p}</Markdown>
                  </button>
                </li>
              )
            })}
          </ul>
          {m.read && (
            <details className="text-[0.9rem]">
              <summary className="cursor-pointer text-muted hover:text-ink">What the marker read</summary>
              <Markdown className="mt-2">{m.read}</Markdown>
            </details>
          )}
        </div>
      )}
      <button type="button" className="mt-4 text-[0.88rem] font-medium text-accent hover:underline" aria-expanded={answer} onClick={() => setAnswer(!answer)}>
        {answer ? 'Hide the answer' : 'Show the answer'}
      </button>
      {answer && (
        <div className="mt-3 rounded-lg bg-surface-2 p-4">
          <Markdown>{q.answer}</Markdown>
          {!m && (
            <ul className="mt-3 list-disc pl-5 text-[0.9rem]">
              {q.points.map((p, k) => (
                <li key={k}>
                  <Markdown>{p}</Markdown>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

// ---------------------------------------------------------------------------
// Opening it on a phone, and on paper

/** A QR code, dark on white whatever the theme (phones read it either way round, but not all of them). */
function Qr({ text, size, label }: { text: string; size: number; label: string }) {
  const { path, n } = useMemo(() => {
    const { data } = encode(text, { ecc: 'M', border: 2 })
    return { n: data.length, path: data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('') }
  }, [text])
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges" className="rounded-lg">
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

function PhoneCode({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const go = useStore((s) => s.go)
  const [cloud, setCloud] = useState<CloudStatus | null>(null)
  const link = worksheetLink(id)
  useEffect(() => {
    if (open && !IS_MOBILE) void api.sync.cloudStatus().then(setCloud).catch(() => {})
  }, [open])
  const off = !IS_MOBILE && cloud?.on === false
  return (
    <Modal open={open} onClose={onClose} title="Hand in on your phone">
      <div className="flex flex-col items-center gap-4 text-center">
        <Qr text={link} size={232} label="QR code that opens this worksheet on your phone" />
        <p className="max-w-sm text-[0.92rem] text-muted">Scan it with your phone’s camera. It opens on the Studywise website, so there’s no app to install: sign in with your Studywise account and add photos or a PDF of your working. The marks show up on both.</p>
        {off && (
          <div className="w-full rounded-lg bg-warn-soft px-4 py-3 text-left text-[0.9rem]">
            Cloud sync is off, so your phone can’t see this worksheet through the link yet.
            <Button size="sm" className="mt-2" onClick={() => (onClose(), go({ name: 'settings', tab: 'phone' }))}>
              Turn on cloud sync
            </Button>
          </div>
        )}
        <Button
          onClick={() =>
            void navigator.clipboard
              .writeText(link)
              .then(() => toast('Link copied', 'good'))
              .catch(() => toast('Couldn’t copy the link', 'bad'))
          }
        >
          <Copy className="size-4" /> Copy the link
        </Button>
      </div>
    </Modal>
  )
}

/** The worksheet on paper: room to work under each question, and its QR code to hand it in. Only the printer sees it. */
function PrintSheet({ w, onDone }: { w: WorksheetFull; onDone: () => void }) {
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    const after = () => done.current()
    window.addEventListener('afterprint', after)
    // The maths fonts first, or formulas print in the wrong one.
    const t = setTimeout(() => void document.fonts.ready.then(() => window.print()), 150)
    return () => {
      clearTimeout(t)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  return createPortal(
    <div className="print-sheet">
      <header className="mb-6 flex items-start justify-between gap-6 border-b border-line pb-4">
        <div>
          <div className="text-[1.4rem] font-semibold">{w.name}</div>
          <div>
            {w.course_name} · {plural(worksheetMarks(w), 'mark')}
          </div>
          <div className="mt-3">Number your answers and show your working. Scan the code to hand it in.</div>
        </div>
        <Qr text={worksheetLink(w.id)} size={104} label="QR code to hand it in" />
      </header>
      {w.questions.map((q, i) => (
        <div key={i} className="print-question">
          <div className="flex gap-3">
            <span className="font-semibold">{i + 1}.</span>
            <Markdown className="min-w-0 flex-1">{q.q}</Markdown>
          </div>
          <div style={{ height: `${Math.min(16, 2 + q.points.length * 1.4)}cm` }} />
        </div>
      ))}
    </div>,
    document.body
  )
}
