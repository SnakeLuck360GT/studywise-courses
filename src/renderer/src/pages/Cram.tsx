import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, Compass, CheckCircle2, Clock, Flame, GraduationCap, ListChecks, PencilLine, RotateCcw, Sparkles, Timer, Trash2, X, XCircle } from 'lucide-react'
import {
  COURSE_TEST_KINDS,
  COURSE_TEST_KIND_INFO,
  COURSE_TEST_LEVELS,
  COURSE_TEST_LEVEL_INFO,
  courseTestMarks,
  isMultiSelect,
  mcqAnswers,
  sortWeeks,
  type CourseFull,
  type CourseTestKind,
  type CourseTestQuestion
} from '@shared/course'
import {
  CRAM_DAYS_MAX,
  CRAM_MINUTES,
  cleanCramSetup,
  clampMinutes,
  daysUntil,
  paperShape,
  shapeText,
  today,
  topicScores,
  diagnosticShape,
  testResults,
  type Scored,
  type Cram,
  type CramAnswer,
  type CramPaper,
  type CramSetup
} from '@shared/cram'
import type { SavedCourseTest } from '@shared/courseTests'
import { TopicMap, useTopicMap } from '../components/TopicMap'
import { CourseCooked } from '../components/Cooked'
import type { Mark } from '@shared/questions'
import { useStore, toast } from '../lib/store'
import { api, errorText } from '../lib/api'
import { confirmDialog } from '../lib/dialogs'
import { IS_MOBILE } from '../lib/platform'
import { Markdown } from '../components/Markdown'
import { Shell, PageTitle } from '../components/Shell'
import { JobLive } from '../components/JobLive'
import { ExampleBank } from '../components/ExampleBank'
import { CodeAnswerCompare, CodeQuestionInput, markHere, useCanRun } from '../components/CodeQuestion'
import { codeAnswerText, unanswered } from '@shared/codeTest'
import { SURE_INFO, SURE_LEVELS, type Sure } from '@shared/mastery'
import type { CodeQuestionAnswer } from '@shared/course'
import { Button, Dots, Field, InfoTip, Input, Kbd, Pill, Segmented, Select, Textarea, cx } from '../components/ui'
import { useRunningJob } from '../lib/jobs'
import { ExamModelPick, lastExamModel } from '../components/ModelPick'

const QUICK_MINUTES = [20, 30, 45, 60, 90, 120]

const pct = (got: number, of: number) => Math.round((got / Math.max(1, of)) * 100)
const fmtDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
const fmtClock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`
const fmtTook = (s: number) => (s < 60 ? `${s}s` : `${Math.round(s / 60)} min`)

type View = { name: 'home' } | { name: 'take'; paperId: string } | { name: 'review'; paperId: string }

/**
 * Cram mode: the past-paper method. Say how long you have (this sitting, or
 * minutes a day until the exam); Claude writes a paper that fits, in your
 * examples' style; you do it against the clock from memory, hand it in, and go
 * over every mistake. Each new paper leans on what you got wrong.
 */
export function CramPage({ courseId, paperId, open, from }: { courseId: string; paperId?: string; open?: 'take' | 'review'; from?: 'tests' }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [c, setC] = useState<CourseFull | null>(null)
  const [cram, setCram] = useState<Cram | null>(null)
  // Your latest go at each test, which says (with your papers) which topics you're weak on.
  const [tested, setTested] = useState<Scored[]>([])
  const [error, setError] = useState<string | null>(null)
  // Opened at a paper (from the end-of-course tests list): start it or go over it, and leaving goes back there.
  const [view, setView] = useState<View>(paperId && open ? (open === 'take' ? { name: 'take', paperId } : { name: 'review', paperId }) : { name: 'home' })
  const home = () => (from === 'tests' ? go({ name: 'coursetest', courseId, tab: 'cram' }) : setView({ name: 'home' }))
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const writing = useRunningJob('course_cram', 'courseId', courseId)

  useEffect(() => {
    Promise.all([api.courses.get({ id: courseId }), api.courses.cram({ courseId })])
      .then(([course, cr]) => {
        setC(course)
        setCram((cur) => {
          // First load: days default to the days left until the exam, when it's set.
          if (!cur && !course.cram) {
            const left = daysUntil(course.exam_date)
            return { ...cr, setup: { ...cr.setup, days: left ? Math.min(CRAM_DAYS_MAX, left) : cr.setup.days } }
          }
          // Keep the setup you're changing; papers and the plan come from the saved copy.
          return cur && saveTimer.current ? { ...cr, setup: cur.setup } : cr
        })
      })
      .catch((e) => setError(errorText(e)))
    Promise.all([api.courses.tests({ courseId }).catch((): SavedCourseTest[] => []), api.courses.weekTests({ courseId }).catch((): SavedCourseTest[] => [])])
      .then(([a, b]) => setTested(testResults([...a, ...b])))
      .catch(() => {})
  }, [courseId, version])
  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), [])

  const leave = () => go({ name: 'course', id: courseId })
  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c || !cram) return null

  const setSetup = (patch: Partial<CramSetup>) => {
    const setup = cleanCramSetup({ ...cram.setup, ...patch })
    setCram({ ...cram, setup })
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      void api.courses.saveCramSetup({ courseId, setup }).catch(() => {})
    }, 600)
  }
  const flush = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    setCram(await api.courses.saveCramSetup({ courseId, setup: cram.setup }))
  }
  const write = async (minutes: number, day: string | null, diagnostic?: boolean) => {
    try {
      await flush()
      await api.courses.writeCramPaper({ courseId, minutes, day, model: lastExamModel('cram'), ...(diagnostic ? { diagnostic: true } : {}) })
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }

  const paper = view.name !== 'home' ? cram.papers.find((p) => p.id === view.paperId) : undefined
  if (view.name === 'take' && paper)
    return (
      <PaperRunner
        key={paper.id}
        c={c}
        paper={paper}
        onLeave={home}
        onDone={(next) => {
          setCram(next)
          useStore.getState().bump()
          setView({ name: 'review', paperId: paper.id })
        }}
      />
    )
  if (view.name === 'review' && paper?.result)
    return (
      <Shell>
        <PageTitle
          eyebrow={
            <button className="hover:text-ink" onClick={home}>
              {c.name} · {from === 'tests' ? 'end-of-course tests' : 'cram'}
            </button>
          }
          title="Go over it"
        >
          The past-paper method: for each mistake, read the right answer, then cover it and say or write it yourself from memory. That’s where the marks come from next time.
        </PageTitle>
        <PaperReview paper={paper} onBack={home} onAgain={() => setView({ name: 'take', paperId: paper.id })} />
      </Shell>
    )

  return (
    <Shell>
      <PageTitle
        eyebrow={
          <button className="hover:text-ink" onClick={leave}>
            {c.name}
          </button>
        }
        title={
          <span className="inline-flex items-center gap-2">
            Cram mode
            <InfoTip label="About cram mode">The past-paper method: do a whole paper against the clock, from memory, then mark it and go over every mistake. Each new paper leans on what you got wrong.</InfoTip>
          </span>
        }
      />
      <CramHome
        c={c}
        cram={cram}
        tested={tested}
        writing={writing ? <WritingCard job={writing} /> : null}
        busy={!!writing}
        onSetup={setSetup}
        onWrite={(m, d, diag) => void write(m, d, diag)}
        onTake={(id) => setView({ name: 'take', paperId: id })}
        onReview={(id) => setView({ name: 'review', paperId: id })}
        onPlan={async () => {
          if (saveTimer.current) clearTimeout(saveTimer.current)
          saveTimer.current = null
          setCram(await api.courses.makeCramPlan({ courseId, setup: cram.setup }))
        }}
        onClearPlan={async () => setCram(await api.courses.clearCramPlan({ courseId }))}
        onDelete={async (id) => {
          if (!(await confirmDialog('Delete this paper?', 'Its questions and your marks go.', { confirmText: 'Delete', danger: true }))) return
          setCram(await api.courses.deleteCramPaper({ courseId, paperId: id }))
        }}
      />
    </Shell>
  )
}

function WritingCard({ job }: { job: Parameters<typeof JobLive>[0]['job'] }) {
  return (
    <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
      <div className="flex items-center gap-2 font-semibold">
        <Flame className="size-4 text-accent" /> Writing your paper <Dots />
      </div>
      <p className="mt-1 text-[0.9rem] text-muted">Claude is reading your examples and the course notes, and writing a paper that fits your time. You can leave this page; it keeps going.</p>
      <div className="mt-4">
        <JobLive job={job} />
      </div>
      <Button className="mt-4" size="sm" variant="ghost" onClick={() => void api.jobs.cancel({ id: job.id })}>
        Cancel
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Home: set up, the plan, papers done, weak topics

function CramHome({
  c,
  cram,
  tested,
  writing,
  busy,
  onSetup,
  onWrite,
  onTake,
  onReview,
  onPlan,
  onClearPlan,
  onDelete
}: {
  c: CourseFull
  cram: Cram
  /** Your latest go at each test (testResults): weak topics count them too. */
  tested: Scored[]
  writing: ReactNode
  busy: boolean
  onSetup: (p: Partial<CramSetup>) => void
  onWrite: (minutes: number, day: string | null, diagnostic?: boolean) => void
  onTake: (paperId: string) => void
  onReview: (paperId: string) => void
  onPlan: () => void
  onClearPlan: () => void
  onDelete: (paperId: string) => void
}) {
  const s = cram.setup
  const weeks = sortWeeks(c.weeks).filter((w) => w.topics.length)
  const all = !s.weekIds.length
  const weeksOk = weeks.length > 0 && (all || s.weekIds.some((id) => weeks.some((w) => w.id === id)))
  const [examples, setExamples] = useState(0)
  const toggleWeek = (id: string) => {
    const on = all ? weeks.map((w) => w.id) : s.weekIds
    const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id]
    onSetup({ weekIds: next.length === weeks.length ? [] : next })
  }
  const toggleKind = (k: CourseTestKind) => {
    const next = s.kinds.includes(k) ? s.kinds.filter((x) => x !== k) : COURSE_TEST_KINDS.filter((x) => x === k || s.kinds.includes(x))
    if (next.length) onSetup({ kinds: next })
  }
  const ready = cram.papers.filter((p) => !p.result && !p.shared && (!p.day || p.day >= today())).at(-1)
  // Other people's papers, added from the marketplace and not taken yet.
  const fromMarket = cram.papers.filter((p) => !p.result && p.shared)
  const done = cram.papers.filter((p) => p.result)
  const map = useTopicMap(c.id)
  const topicCount = new Set(weeks.filter((w) => all || s.weekIds.includes(w.id)).flatMap((w) => w.topics.map((t) => t.content?.title ?? t.plan.title))).size
  const diagMinutes = diagnosticShape(topicCount).answerMinutes
  // Nothing marked yet: start with a diagnostic, to map what you know.
  const firstDiagnostic = !!map && !map.marked && !ready && weeksOk
  const left = daysUntil(c.exam_date)

  return (
    <div className="flex flex-col gap-7 pb-10">
      <CourseCooked courseId={c.id} examDate={c.exam_date} />
      {writing}
      {!writing && firstDiagnostic && (
        <div className="pop-in flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft/40 px-5 py-4">
          <Compass className="size-5 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-semibold">
              Start with a quick diagnostic
              <InfoTip label="About the diagnostic">One question on each topic, so your papers know what you already know and where to start.</InfoTip>
            </div>
            <div className="text-[0.88rem] text-muted">
              {Math.min(20, topicCount)} question{Math.min(20, topicCount) === 1 ? '' : 's'} · ~{diagMinutes} min
            </div>
          </div>
          <Button variant="primary" disabled={busy} onClick={() => onWrite(diagMinutes, null, true)}>
            <Compass className="size-4" /> Run the diagnostic
          </Button>
        </div>
      )}
      {!writing && ready && (
        <div className="pop-in flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft/40 px-5 py-4">
          {ready.diagnostic ? <Compass className="size-5 text-accent" /> : <Timer className="size-5 text-accent" />}
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              Your {ready.diagnostic ? 'diagnostic' : 'paper'} is ready{ready.day && ready.day !== today() ? ` (for ${fmtDay(ready.day)})` : ''}
            </div>
            <div className="text-[0.88rem] text-muted">
              {ready.questions.length} questions · {ready.questions.reduce((n, q) => n + courseTestMarks(q), 0)} marks · {ready.answerMinutes} minutes on the clock
            </div>
            {ready.why && <div className="mt-1 text-[0.86rem]">Why these questions: {ready.why}</div>}
          </div>
          <Button variant="ghost" size="sm" onClick={() => onDelete(ready.id)}>
            Throw it away
          </Button>
          <Button variant="primary" onClick={() => onTake(ready.id)}>
            Start the paper <ArrowRight className="size-4" />
          </Button>
        </div>
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">How much time have you got?</h2>
        <Segmented
          value={s.mode}
          onChange={(mode) => onSetup({ mode })}
          options={[
            { value: 'now', label: 'This sitting' },
            { value: 'plan', label: 'Until the exam' }
          ]}
        />
        {s.mode === 'now' ? (
          <div className="mt-4 flex flex-col gap-3">
            <MinutesPicker value={s.minutes} onChange={(minutes) => onSetup({ minutes })} />
            <ShapeLine minutes={s.minutes} kinds={s.kinds} wholeClock={s.wholeClock} />
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3 text-[0.92rem]">
              <label className="flex items-center gap-2">
                Days
                <Input
                  type="number"
                  min={1}
                  max={CRAM_DAYS_MAX}
                  value={s.days}
                  onChange={(e) => onSetup({ days: Number(e.target.value) })}
                  className="h-8 w-20"
                  aria-label="Days until the exam"
                />
              </label>
              <span className="text-muted">
                {left != null && left > 0
                  ? `Your exam is in ${left} day${left === 1 ? '' : 's'} (${fmtDay(c.exam_date!)}).`
                  : 'Set an exam date on the course page and this fills itself in.'}
              </span>
              {left != null && left > 0 && left !== s.days && left <= CRAM_DAYS_MAX && (
                <Button size="sm" variant="ghost" onClick={() => onSetup({ days: left })}>
                  Use {left}
                </Button>
              )}
            </div>
            <div className="text-[0.92rem]">Minutes a day</div>
            <MinutesPicker value={s.dailyMinutes} onChange={(dailyMinutes) => onSetup({ dailyMinutes })} />
            <ShapeLine minutes={s.dailyMinutes} kinds={s.kinds} wholeClock={s.wholeClock} each />
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3 text-[0.92rem]">
          <span>On the clock</span>
          <Segmented
            value={s.wholeClock ? 'whole' : 'split'}
            onChange={(v) => onSetup({ wholeClock: v === 'whole' })}
            options={[
              { value: 'whole', label: 'The whole time' },
              { value: 'split', label: 'Leave time to go over it' }
            ]}
          />
          <InfoTip label="About the clock">The whole time: the paper fills the time, like the real exam. Leave time: a shorter paper, with the rest of the time to mark it and go over your mistakes.</InfoTip>
        </div>
      </section>

      {s.mode === 'plan' && cram.plan && (
        <PlanDays cram={cram} busy={busy} onWrite={onWrite} onTake={onTake} onReview={onReview} onRemake={onPlan} onClear={onClearPlan} />
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Kinds of question</h2>
        <div className="flex flex-wrap gap-2">
          {COURSE_TEST_KINDS.map((k) => {
            const on = s.kinds.includes(k)
            return (
              <button
                key={k}
                onClick={() => toggleKind(k)}
                aria-pressed={on}
                title={COURSE_TEST_KIND_INFO[k].about}
                className={cx('rounded-full border px-3 py-1 text-[0.88rem] font-medium transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
              >
                {COURSE_TEST_KIND_INFO[k].label}
              </button>
            )
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Weeks it covers</h2>
        {weeks.length ? (
          <div className="flex flex-wrap gap-2">
            {weeks.map((w) => {
              const on = all || s.weekIds.includes(w.id)
              return (
                <button
                  key={w.id}
                  onClick={() => toggleWeek(w.id)}
                  aria-pressed={on}
                  className={cx('rounded-full border px-3 py-1 text-[0.88rem] font-medium transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
                >
                  {w.label}
                  <span className="ml-1.5 text-[0.78rem] opacity-70">{w.topics.length}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <p className="text-[0.9rem] text-muted">Plan some weeks first: papers are made from their topics.</p>
        )}
        {!weeksOk && weeks.length > 0 && <p className="mt-2 text-[0.85rem] text-bad">Pick at least one week.</p>}
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
          Past paper questions to copy
          <InfoTip label="About example questions">Screenshots of real past papers work best. Papers copy their style (command words, layout, how marks are shown), but every question comes from your course. Shared with the end-of-course test.</InfoTip>
        </h2>
        <ExampleBank courseId={c.id} onCount={setExamples} pasteAnywhere />
      </section>

      {s.kinds.includes('code') && (
        <section>
          <h2 className="mb-2 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
            Coding questions to copy
            <InfoTip label="About coding examples">Coding questions from past papers or labs. The coding questions copy how they’re set and how long the code is. Shared with the end-of-course test.</InfoTip>
          </h2>
          <ExampleBank courseId={c.id} group="code" />
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="How hard">
          <Select value={s.difficulty} onChange={(e) => onSetup({ difficulty: e.target.value as CramSetup['difficulty'] })}>
            {COURSE_TEST_LEVELS.map((l) => (
              <option key={l} value={l}>
                {COURSE_TEST_LEVEL_INFO[l].label}
                {l === 'examples' && !examples ? ' (medium until you add some)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Anything else? (optional)">
          <Textarea rows={1} value={s.instructions} onChange={(e) => onSetup({ instructions: e.target.value })} placeholder="e.g. More calculation questions. Essays should link two topics." />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        {s.mode === 'now' ? (
          <>
            <Button variant="primary" size="lg" disabled={!weeksOk || busy} onClick={() => onWrite(s.minutes, null)}>
              <Sparkles className="size-4" /> Write a {clampMinutes(s.minutes)}-minute paper
            </Button>
            <Button variant="outline" disabled={!weeksOk || busy} onClick={() => onWrite(diagMinutes, null, true)} title="One multiple choice question on each topic, to map what you know">
              <Compass className="size-4" /> Run a diagnostic
            </Button>
            <ExamModelPick kind="cram" className="ml-auto" />
          </>
        ) : (
          <>
            <Button variant={cram.plan ? 'outline' : 'primary'} size="lg" disabled={!weeksOk} onClick={onPlan}>
              <CalendarDays className="size-4" /> {cram.plan ? 'Make the plan again' : 'Make my plan'}
            </Button>
            <InfoTip label="About the plan">
              A {clampMinutes(s.dailyMinutes)}-minute paper a day for {s.days} day{s.days === 1 ? '' : 's'}. Each day’s paper is written when you start it, so it can target what you got wrong the day before.
            </InfoTip>
            <ExamModelPick kind="cram" className="ml-auto" />
          </>
        )}
      </div>

      <button
        type="button"
        onClick={() => useStore.getState().go({ name: 'worksheets', courseId: c.id })}
        className="flex items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4 text-left transition-colors hover:border-[color-mix(in_oklab,var(--ink)_25%,transparent)]"
      >
        <PencilLine className="size-5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Worksheets</span>
          <span className="block text-[0.88rem] text-muted">Written maths and long answers on paper, marked from photos of your working.</span>
        </span>
        <ArrowRight className="size-4 text-muted" />
      </button>

      <TopicMap courseId={c.id} map={map} note="From every cram paper, test, worksheet and coding test on this course. About half of each paper goes on shaky and untested topics, a quarter re-checks earlier questions that are due (guesses straight away, right answers after a gap), and a quarter on topics not tested lately." />

      {fromMarket.length > 0 && (
        <section>
          <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Papers from the marketplace</h2>
          <ul className="flex flex-col gap-2">
            {[...fromMarket].reverse().map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                <Timer className="size-5 shrink-0 text-accent" />
                <span className="min-w-0 flex-1 text-[0.9rem]">
                  <span className="font-medium">{p.shared!.name}</span>
                  <span className="text-muted">
                    {p.shared!.author ? ` by ${p.shared!.author}` : ''} · {p.questions.length} questions · {p.questions.reduce((n, q) => n + courseTestMarks(q), 0)} marks · {p.answerMinutes} minutes on the clock
                  </span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => onDelete(p.id)} aria-label="Remove this paper">
                  <Trash2 className="size-4" />
                </Button>
                <Button size="sm" variant="primary" onClick={() => onTake(p.id)}>
                  Start the paper <ArrowRight className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section>
          <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Papers you’ve done</h2>
          <ul className="flex flex-col gap-2">
            {[...done].reverse().map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                <span className={cx('w-14 text-[1.1rem] font-semibold tabular', pct(p.result!.score, p.result!.total) >= 70 ? 'text-good' : pct(p.result!.score, p.result!.total) >= 40 ? 'text-warn' : 'text-bad')}>
                  {pct(p.result!.score, p.result!.total)}%
                </span>
                <span className="min-w-0 flex-1 text-[0.9rem]">
                  <span className="font-medium">
                    {p.diagnostic ? 'Diagnostic, ' : ''}
                    {new Date(p.result!.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                  <span className="text-muted">
                    {' '}
                    {p.shared ? `· ${p.shared.name}${p.shared.author ? ` by ${p.shared.author}` : ''} ` : ''}· {p.result!.score}/{p.result!.total} marks · {p.minutes} min sitting · took {fmtTook(p.result!.seconds)}
                    {p.earlier?.length ? ` · before: ${p.earlier.map((e) => `${pct(e.score, e.total)}%`).join(', ')}` : ''}
                  </span>
                </span>
                <Button size="sm" variant="soft" onClick={() => onReview(p.id)}>
                  <ListChecks className="size-4" /> Go over it
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onTake(p.id)}>
                  <RotateCcw className="size-4" /> Take it again
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onDelete(p.id)} aria-label="Delete this paper">
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function MinutesPicker({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {QUICK_MINUTES.map((m) => (
        <button
          key={m}
          onClick={() => onChange(m)}
          aria-pressed={value === m}
          className={cx('rounded-full border px-3 py-1 text-[0.88rem] font-medium tabular transition-colors', value === m ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
        >
          {m < 60 ? `${m} min` : `${m / 60} h`}
        </button>
      ))}
      <label className="flex items-center gap-2 text-[0.88rem] text-muted">
        or
        <Input
          type="number"
          min={CRAM_MINUTES.min}
          max={CRAM_MINUTES.max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-8 w-20"
          aria-label="Minutes"
        />
        min
      </label>
    </div>
  )
}

function ShapeLine({ minutes, kinds, wholeClock, each }: { minutes: number; kinds: CourseTestKind[]; wholeClock: boolean; each?: boolean }) {
  const s = paperShape(minutes, kinds, wholeClock)
  return (
    <p className="flex items-center gap-2 text-[0.88rem] text-muted">
      <Clock className="size-4 shrink-0" />
      <span>
        {each ? 'Each day: ' : ''}
        <span className="font-medium text-ink">{shapeText(s)}</span> · {s.answerMinutes} min{s.reviewMinutes ? ` + ${s.reviewMinutes} to go over it` : ''}
      </span>
      <InfoTip label="About the paper">
        About a mark a minute, like the real exam.{s.reviewMinutes ? ` Then ${s.reviewMinutes} minutes to mark it and go over your mistakes.` : ''}
      </InfoTip>
    </p>
  )
}

function PlanDays({
  cram,
  busy,
  onWrite,
  onTake,
  onReview,
  onRemake,
  onClear
}: {
  cram: Cram
  busy: boolean
  onWrite: (minutes: number, day: string | null) => void
  onTake: (paperId: string) => void
  onReview: (paperId: string) => void
  onRemake: () => void
  onClear: () => void
}) {
  const t = today()
  const days = cram.plan!.days
  const byDay = (d: string) => {
    const ps = cram.papers.filter((p) => p.day === d)
    return { done: ps.filter((p) => p.result).at(-1), open: ps.filter((p) => !p.result).at(-1) }
  }
  const doneCount = days.filter((d) => byDay(d.date).done).length
  const over = days.length && days[days.length - 1].date < t
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-[1.05rem] font-semibold tracking-tight">
          Your plan <span className="text-[0.88rem] font-normal text-muted">· {doneCount} of {days.length} done</span>
        </h2>
        <Button size="sm" variant="ghost" onClick={onRemake}>
          <RotateCcw className="size-4" /> Start it again from today
        </Button>
        <Button size="sm" variant="ghost" onClick={onClear}>
          <X className="size-4" /> Clear
        </Button>
      </div>
      {over ? <p className="mb-2 text-[0.88rem] text-muted">This plan has finished. Make a new one, or do a one-off paper.</p> : null}
      <ol className="flex flex-col gap-1.5">
        {days.map((d, i) => {
          const { done, open } = byDay(d.date)
          const isToday = d.date === t
          const past = d.date < t
          return (
            <li
              key={d.date}
              className={cx('flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5', isToday ? 'border-accent bg-accent-soft/30' : 'border-line bg-surface', past && !done && 'opacity-60')}
            >
              <span className="w-14 text-[0.8rem] font-semibold text-muted">Day {i + 1}</span>
              <span className="min-w-0 flex-1 text-[0.92rem]">
                <span className="font-medium">{isToday ? 'Today' : fmtDay(d.date)}</span>
                <span className="text-muted"> · {d.minutes} min</span>
              </span>
              {done ? (
                <>
                  <Pill tone={pct(done.result!.score, done.result!.total) >= 70 ? 'good' : pct(done.result!.score, done.result!.total) >= 40 ? 'warn' : 'bad'}>
                    {pct(done.result!.score, done.result!.total)}%
                  </Pill>
                  <Button size="sm" variant="ghost" onClick={() => onReview(done.id)}>
                    Go over it
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onTake(done.id)}>
                    Take it again
                  </Button>
                </>
              ) : open && (isToday || !past) ? (
                <Button size="sm" variant="primary" onClick={() => onTake(open.id)}>
                  Start <ArrowRight className="size-4" />
                </Button>
              ) : isToday ? (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => onWrite(d.minutes, d.date)}>
                  <Sparkles className="size-4" /> Write today’s paper
                </Button>
              ) : past ? (
                <span className="text-[0.82rem] text-muted">Missed</span>
              ) : (
                <span className="text-[0.82rem] text-muted">To come</span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Taking a paper: exam conditions, nothing marked until you hand it in

/** What you've put: an option, the options you ticked (select all that apply), or what you wrote. */
type Given = number | number[] | string | CodeQuestionAnswer
const isGiven = (g: Given | undefined, q?: CourseTestQuestion) =>
  g !== undefined && g !== '' && !(Array.isArray(g) && g.length === 0) && !(typeof g === 'object' && !Array.isArray(g) && (q?.type !== 'code' || unanswered(q.exercise, g)))

function PaperRunner({ c, paper, onLeave, onDone }: { c: CourseFull; paper: CramPaper; onLeave: () => void; onDone: (cram: Cram) => void }) {
  useEffect(() => {
    useStore.setState({ testing: true })
    return () => useStore.setState({ testing: false })
  }, [])
  const qs = paper.questions
  const [started, setStarted] = useState<number | null>(null)
  const [at, setAt] = useState(0)
  const [given, setGiven] = useState<Record<number, Given>>({})
  const [marking, setMarking] = useState<{ done: number; of: number } | null>(null)
  const [sure, setSure] = useState<Record<number, Sure>>({})
  const canRun = useCanRun()
  const limit = paper.answerMinutes * 60
  const outOf = qs.reduce((n, q) => n + courseTestMarks(q), 0)
  const answered = qs.filter((q, i) => isGiven(given[i], q)).length
  // Pick an option: for select all that apply, tick or untick it.
  const choose = (qi: number, k: number) =>
    setGiven((g) => {
      const q = qs[qi]
      if (!q || q.type !== 'mcq' || !isMultiSelect(q)) return { ...g, [qi]: k }
      const cur = Array.isArray(g[qi]) ? (g[qi] as number[]) : []
      return { ...g, [qi]: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k].sort((a, b) => a - b) }
    })
  const chosen = (qi: number, k: number) => (Array.isArray(given[qi]) ? (given[qi] as number[]).includes(k) : given[qi] === k)
  const handedIn = useRef(false)

  const handIn = async (timeUp = false) => {
    if (handedIn.current) return
    if (!timeUp && answered < qs.length && !(await confirmDialog('Hand it in?', `You’ve answered ${answered} of ${qs.length}. Ones you’ve left get no marks.`, { confirmText: 'Hand it in' }))) return
    // The clock ran out (and handed it in) while you were deciding.
    if (handedIn.current) return
    handedIn.current = true
    if (timeUp) toast('Time’s up. Handing it in.', 'info')
    const seconds = Math.min(limit, Math.floor((Date.now() - (started ?? Date.now())) / 1000))
    const essays = qs.flatMap((q, i) => (q.type === 'explain' && typeof given[i] === 'string' && (given[i] as string).trim() ? [{ q, i }] : []))
    const code = qs.flatMap((q, i) => (q.type === 'code' && isGiven(given[i], q) ? [{ q, i }] : []))
    setMarking({ done: 0, of: essays.length + code.length })
    const marks: Record<number, Mark | null> = {}
    // Coding questions are marked here (run when the add-on is installed), one at a time.
    for (const { q, i } of code) {
      try {
        marks[i] = await markHere(q, given[i] as CodeQuestionAnswer, canRun(q.language))
      } catch {
        marks[i] = null
      }
      setMarking((m) => (m ? { ...m, done: m.done + 1 } : m))
    }
    // Essays are marked two at a time.
    let next = 0
    const worker = async () => {
      while (next < essays.length) {
        const { q, i } = essays[next++]
        try {
          marks[i] = (await api.courses.mark({ courseId: c.id, question: q, answer: given[i] as string })).mark
        } catch (e) {
          marks[i] = null
          toast(errorText(e), 'bad')
        }
        setMarking((m) => (m ? { ...m, done: m.done + 1 } : m))
      }
    }
    await Promise.all([worker(), worker()])
    const answers: CramAnswer[] = qs.map((q, i) => ({ ...answerFor(q, i), ...(sure[i] && sure[i] !== 'sure' ? { sure: sure[i] } : {}) }))
    function answerFor(q: CourseTestQuestion, i: number): CramAnswer {
      const of = courseTestMarks(q)
      const g = given[i]
      if (q.type === 'code') {
        const m = marks[i]
        const a = typeof g === 'object' && !Array.isArray(g) ? g : null
        return { got: m?.verdict === 'correct' ? of : 0, of, answer: codeAnswerText(q, a), feedback: m?.detail?.short_feedback ?? (a && !m ? 'Couldn’t be marked.' : '') }
      }
      if (q.type === 'mcq' && isMultiSelect(q)) {
        const picks = Array.isArray(g) ? g : []
        const right = mcqAnswers(q)
        const ok = picks.length === right.length && right.every((k) => picks.includes(k))
        return { got: ok ? 1 : 0, of, answer: picks.map((k) => q.options[k]).join('; '), feedback: '' }
      }
      if (q.type === 'mcq') {
        const pick = typeof g === 'number' ? g : -1
        return { got: pick === q.answer ? 1 : 0, of, answer: pick >= 0 ? q.options[pick] : '', feedback: '' }
      }
      const m = marks[i]
      const text = typeof g === 'string' ? g : ''
      const got = m ? (m.detail?.marks?.got ?? Math.round((m.score / 10) * of)) : 0
      const missing = m?.detail?.points_missing?.length ? `Missed: ${m.detail.points_missing.join('; ')}` : ''
      return { got, of, answer: text, feedback: [m?.detail?.short_feedback ?? '', missing].filter(Boolean).join('\n\n') || (text.trim() && !m ? 'Couldn’t be marked.' : '') }
    }
    try {
      const next = await api.courses.cramResult({
        courseId: c.id,
        paperId: paper.id,
        result: { score: answers.reduce((n, a) => n + a.got, 0), total: answers.reduce((n, a) => n + a.of, 0), at: new Date().toISOString(), seconds, answers }
      })
      onDone(next)
    } catch (e) {
      handedIn.current = false
      setMarking(null)
      toast(errorText(e), 'bad')
    }
  }

  const exit = async () => {
    if (started && !marking && !(await confirmDialog('Leave the paper?', 'Your answers so far go. The paper stays, so you can start it again.', { confirmText: 'Leave' }))) return
    onLeave()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || document.querySelector('[data-modal]')) return
      if (e.key === 'Escape') void exit()
      else if (!started && e.key === 'Enter') setStarted(Date.now())
      else if (started && e.key === 'ArrowRight') setAt((i) => Math.min(qs.length - 1, i + 1))
      else if (started && e.key === 'ArrowLeft') setAt((i) => Math.max(0, i - 1))
      else if (started && /^[sng]$/i.test(e.key)) setSure((m) => ({ ...m, [at]: e.key.toLowerCase() === 's' ? 'sure' : e.key.toLowerCase() === 'n' ? 'unsure' : 'guess' }))
      else if (started && qs[at]?.type === 'mcq' && /^[1-9]$/.test(e.key)) {
        const n = Number(e.key) - 1
        const q = qs[at] as Extract<CourseTestQuestion, { type: 'mcq' }>
        if (n < q.options.length) choose(at, n)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const q = qs[at]
  return (
    <div className={cx('flex min-h-full flex-col px-[clamp(16px,3vw,40px)] pb-10', IS_MOBILE ? 'pt-2' : 'pt-5')}>
      <div className={cx('mx-auto flex w-full max-w-[860px] items-center', IS_MOBILE ? 'gap-1' : 'gap-3')}>
        <Button variant="ghost" size="sm" onClick={() => void exit()} title="Leave the paper (esc)" aria-label="Exit paper" className={cx('shrink-0', IS_MOBILE && 'size-10 px-0')}>
          <X className={IS_MOBILE ? 'size-5' : 'size-4'} /> {!IS_MOBILE && 'Exit'}
        </Button>
        <div className="min-w-0 flex-1 truncate text-[0.85rem] font-semibold text-muted">
          {c.name} · {paper.diagnostic ? 'Diagnostic' : `${paper.minutes}-minute paper`}
        </div>
        {started && <PaperClock started={started} limit={limit} running={!marking} onTimeUp={() => void handIn(true)} />}
      </div>

      <div className={cx('mx-auto w-full max-w-[860px] flex-1', IS_MOBILE ? 'mt-4' : 'mt-7')}>
        {marking ? (
          <div className="pop-in flex flex-col items-start gap-3 rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
            <GraduationCap className="size-8 text-accent" strokeWidth={1.6} />
            <h2 className="text-[1.5rem] font-semibold tracking-tight">
              Marking it <Dots />
            </h2>
            <p className="text-muted">{marking.of ? `Marking your code and essays (${marking.done} of ${marking.of}). Essays are marked by Claude against their mark schemes.` : 'Adding it up.'}</p>
          </div>
        ) : !started ? (
          <div className="pop-in flex flex-col items-start gap-4 rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
            <Timer className="size-8 text-accent" strokeWidth={1.6} />
            <h2 className="text-[clamp(1.4rem,2.6vw,1.9rem)] leading-tight font-semibold tracking-tight">{paper.diagnostic ? 'A quick diagnostic' : 'Exam conditions'}</h2>
            {paper.why && <p className="text-[0.92rem]">{paper.why}</p>}
            <ul className="flex list-disc flex-col gap-1 pl-5 text-muted">
              <li>
                {qs.length} questions, {outOf} marks. You have <span className="font-semibold text-ink">{paper.answerMinutes} minutes</span>.
              </li>
              {paper.result ? (
                <li>
                  You’ve done this one before: <span className="font-semibold text-ink">{pct(paper.result.score, paper.result.total)}%</span> last time. Your new score replaces it, and the old one is kept beside it.
                </li>
              ) : null}
              <li>No notes, no hints. Nothing is marked until you hand it in, like the real thing.</li>
              <li>
                Not sure of an answer? Tap <span className="font-semibold text-ink">Not sure</span> (N) or <span className="font-semibold text-ink">Guessed</span> (G) under it. A lucky guess then doesn’t count as knowing it, and the question comes back.
              </li>
              <li>Move between questions freely. When the time runs out it’s handed in for you.</li>
              <li>Afterwards, go over every mistake. That’s the part that gets you the marks.</li>
            </ul>
            <Button variant="primary" size="lg" onClick={() => setStarted(Date.now())}>
              Start the clock <Kbd className="ml-1 border-current/30">↩</Kbd>
            </Button>
          </div>
        ) : (
          q && (
            <div key={at} className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-1.5" aria-label="Questions">
                {qs.map((x, i) => {
                  const has = isGiven(given[i], x)
                  return (
                    <button
                      key={i}
                      onClick={() => setAt(i)}
                      aria-current={i === at}
                      className={cx(
                        'size-8 rounded-md border text-[0.8rem] font-semibold tabular transition-colors',
                        i === at ? 'border-accent bg-accent text-white' : has ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink'
                      )}
                    >
                      {i + 1}
                    </button>
                  )
                })}
              </div>
              <div className="rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
                <div className="mb-3 flex items-start gap-3">
                  <span className="mt-1 shrink-0 text-[0.85rem] font-semibold text-muted tabular">{at + 1}.</span>
                  <Markdown className="min-w-0 flex-1 text-[clamp(1.05rem,2vw,1.3rem)] leading-snug font-semibold">{q.q}</Markdown>
                  <span className="mt-1 shrink-0 rounded-md bg-surface-2 px-2 py-0.5 text-[0.8rem] font-semibold text-muted tabular">
                    {courseTestMarks(q)} mark{courseTestMarks(q) === 1 ? '' : 's'}
                  </span>
                </div>
                {q.type === 'mcq' ? (
                  <div className="flex flex-col gap-2">
                    {isMultiSelect(q) && <div className="text-[0.85rem] font-medium text-muted">Select all that apply</div>}
                    {q.options.map((o, i) => (
                      <button
                        key={i}
                        onClick={() => choose(at, i)}
                        aria-pressed={chosen(at, i)}
                        className={cx(
                          'flex items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors',
                          chosen(at, i) ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-ink/30'
                        )}
                      >
                        <span
                          className={cx(
                            'mt-0.5 flex size-6 shrink-0 items-center justify-center border text-[0.78rem] font-semibold',
                            isMultiSelect(q) ? 'rounded-md' : 'rounded-full',
                            chosen(at, i) ? 'border-accent bg-accent text-white' : 'border-line text-muted'
                          )}
                        >
                          {String.fromCharCode(65 + i)}
                        </span>
                        <Markdown className="min-w-0 flex-1">{o}</Markdown>
                      </button>
                    ))}
                  </div>
                ) : q.type === 'code' ? (
                  <CodeQuestionInput
                    q={q}
                    showTask={false}
                    value={typeof given[at] === 'object' && !Array.isArray(given[at]) ? (given[at] as CodeQuestionAnswer) : null}
                    onChange={(a) => setGiven((g) => ({ ...g, [at]: a }))}
                    canRun={canRun(q.language)}
                  />
                ) : (
                  <Textarea
                    rows={12}
                    autoFocus
                    value={typeof given[at] === 'string' ? (given[at] as string) : ''}
                    onChange={(e) => setGiven((g) => ({ ...g, [at]: e.target.value }))}
                    placeholder="Write your answer as you would in the exam…"
                    className="text-[1.02rem] leading-relaxed"
                  />
                )}
              </div>
              <SurePicker value={sure[at] ?? 'sure'} onChange={(v) => setSure((m) => ({ ...m, [at]: v }))} />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" disabled={at === 0} onClick={() => setAt((i) => i - 1)}>
                  <ArrowLeft className="size-4" /> Back
                </Button>
                {at < qs.length - 1 && (
                  <Button variant="outline" onClick={() => setAt((i) => i + 1)}>
                    Next <ArrowRight className="size-4" />
                  </Button>
                )}
                <span className="flex-1" />
                <span className="text-[0.85rem] text-muted tabular">
                  {answered}/{qs.length} answered
                </span>
                <Button variant={at === qs.length - 1 || answered === qs.length ? 'primary' : 'soft'} onClick={() => void handIn()}>
                  Hand it in
                </Button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  )
}

/** How sure you are of an answer: a right answer you weren't sure of counts for less, and comes back sooner. */
function SurePicker({ value, onChange }: { value: Sure; onChange: (v: Sure) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[0.85rem] text-muted">
      <span>How sure are you?</span>
      <div className="inline-flex rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="How sure are you?">
        {SURE_LEVELS.map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={value === k}
            title={`${SURE_INFO[k].about} (${SURE_INFO[k].key})`}
            onClick={() => onChange(k)}
            className={cx('rounded-md px-2.5 py-1 font-medium transition-colors', value === k ? (k === 'sure' ? 'bg-accent text-white' : 'bg-warn-soft text-warn') : 'hover:text-ink')}
          >
            {SURE_INFO[k].label}
            {!IS_MOBILE && <span className="ml-1 text-[0.72rem] opacity-60">{SURE_INFO[k].key}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
/**
 * The time left, ticking on its own: the paper (every question, its maths and
 * code) isn't drawn again twice a second. Hands it in when time's up.
 */
function PaperClock({ started, limit, running, onTimeUp }: { started: number; limit: number; running: boolean; onTimeUp: () => void }) {
  const [now, setNow] = useState(Date.now())
  const timeUp = useRef(onTimeUp)
  timeUp.current = onTimeUp
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [running])
  const remaining = limit - Math.floor((now - started) / 1000)
  useEffect(() => {
    if (running && remaining <= 0) timeUp.current()
  }, [running, remaining])
  return (
    <div className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold tabular', remaining <= 5 * 60 ? 'bg-bad-soft text-bad' : 'bg-surface-2 text-ink')} role="timer" aria-label="Time left">
      <Timer className="size-4" /> {fmtClock(remaining)}
    </div>
  )
}

// Going over it

function PaperReview({ paper, onBack, onAgain }: { paper: CramPaper; onBack: () => void; onAgain: () => void }) {
  const r = paper.result!
  const p = pct(r.score, r.total)
  const topics = useMemo(() => topicScores([paper]), [paper])
  const items = paper.questions.map((q, i) => ({ q, a: r.answers[i] ?? { got: 0, of: courseTestMarks(q), answer: '', feedback: '' }, i }))
  const missed = items.filter((x) => x.a.got < x.a.of)
  const right = items.filter((x) => x.a.got >= x.a.of)
  return (
    <div className="flex flex-col gap-6 pb-10">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Score" value={`${p}%`} sub={`${r.score}/${r.total} marks`} tone={p >= 70 ? 'good' : p >= 40 ? 'warn' : 'bad'} />
        <Stat label="Time" value={fmtTook(r.seconds)} sub={`of ${paper.answerMinutes} min`} />
        <Stat label="To go over" value={String(missed.length)} sub={`question${missed.length === 1 ? '' : 's'}`} />
      </div>

      {topics.length > 1 && (
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="mb-2 text-[0.78rem] font-semibold text-muted">By topic (marks)</h3>
          <ul className="flex flex-col gap-1.5">
            {topics.map((t) => (
              <li key={t.topic} className="flex items-center gap-3 text-[0.92rem]">
                <span className="min-w-0 flex-1 truncate">{t.topic}</span>
                <span className={cx('tabular font-semibold', t.got === t.of ? 'text-good' : t.got / t.of < 0.5 ? 'text-bad' : 'text-warn')}>
                  {t.got}/{t.of}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {missed.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-[1.05rem] font-semibold tracking-tight">Your mistakes</h2>
          {missed.map((x) => (
            <ReviewItem key={x.i} n={x.i + 1} q={x.q} a={x.a} open />
          ))}
        </section>
      )}
      {right.length > 0 && (
        <details className="rounded-xl border border-line bg-surface p-4">
          <summary className="cursor-pointer text-[0.92rem] font-semibold">
            {right.length} you got full marks on
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            {right.map((x) => (
              <ReviewItem key={x.i} n={x.i + 1} q={x.q} a={x.a} />
            ))}
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onBack}>
          <ArrowLeft className="size-4" /> Back to cram
        </Button>
        <Button variant="soft" onClick={onAgain}>
          <RotateCcw className="size-4" /> Take it again
        </Button>
      </div>
    </div>
  )
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className="rounded-xl bg-surface-2 p-4">
      <div className="text-[0.78rem] font-semibold text-muted">{label}</div>
      <div className={cx('text-2xl font-semibold tabular', tone === 'good' ? 'text-good' : tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : '')}>{value}</div>
      <div className="text-[0.82rem] text-muted">{sub}</div>
    </div>
  )
}

function ReviewItem({ n, q, a, open }: { n: number; q: CourseTestQuestion; a: CramAnswer; open?: boolean }) {
  const full = a.got >= a.of
  return (
    <div className={cx('rounded-xl border bg-surface p-4', full ? 'border-line' : a.got > 0 ? 'border-warn/50' : 'border-bad/50')}>
      <div className="mb-2 flex items-start gap-2">
        {full ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" /> : <XCircle className={cx('mt-0.5 size-4 shrink-0', a.got > 0 ? 'text-warn' : 'text-bad')} />}
        <span className="text-[0.85rem] font-semibold text-muted tabular">{n}.</span>
        <Markdown className="min-w-0 flex-1 font-semibold">{q.q}</Markdown>
        <span className="shrink-0 text-[0.85rem] font-semibold tabular text-muted">
          {a.got}/{a.of}
        </span>
      </div>
      {(q.topic || (a.sure && a.sure !== 'sure')) && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[0.8rem] text-muted">
          {q.topic}
          {a.sure && a.sure !== 'sure' && <Pill tone="warn">{SURE_INFO[a.sure].label}</Pill>}
        </div>
      )}
      {q.type === 'code' ? (
        <CodeAnswerCompare q={q} answer={a.answer} feedback={a.feedback} />
      ) : q.type === 'mcq' ? (
        <div className="flex flex-col gap-1 text-[0.92rem]">
          {!full && <div className="text-bad">✗ {a.answer ? `You picked: ${a.answer}` : 'Left blank'}</div>}
          {mcqAnswers(q).map((k) => (
            <div key={k} className="text-good">
              ✓ {q.options[k]}
            </div>
          ))}
          {q.why && <Markdown className="mt-1 text-[0.88rem] text-muted">{q.why}</Markdown>}
        </div>
      ) : (
        <div className="flex flex-col gap-2 text-[0.92rem]">
          {a.feedback && <Markdown className="rounded-lg bg-surface-2 px-3 py-2 text-[0.9rem]">{a.feedback}</Markdown>}
          <details open={open && !full}>
            <summary className="cursor-pointer text-[0.85rem] font-semibold text-muted">Mark scheme</summary>
            <ul className="mt-1 list-disc pl-5">
              {q.points.map((p, j) => (
                <li key={j}>{p}</li>
              ))}
            </ul>
          </details>
          <details>
            <summary className="cursor-pointer text-[0.85rem] font-semibold text-muted">Your answer</summary>
            <div className="mt-1 whitespace-pre-wrap text-muted">{a.answer || 'Left blank'}</div>
          </details>
          <details>
            <summary className="cursor-pointer text-[0.85rem] font-semibold text-muted">Model answer</summary>
            <Markdown className="mt-1">{q.model}</Markdown>
          </details>
        </div>
      )}
    </div>
  )
}
