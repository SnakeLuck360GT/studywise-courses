import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, CircleHelp, Clock, ListChecks, CodeXml, Download, Flag, History, LogOut, Play, Plus, RotateCcw, ShieldCheck, Sparkles, Trophy, XCircle } from 'lucide-react'
import { sortWeeks, type CourseFull } from '@shared/course'
import { CODE_ADDONS, addonFor, type CodeAddonId, type RunResult } from '@shared/codeAddons'
import { programFor, variantCount } from '@shared/codeMark'
import {
  CODE_TEST_KINDS,
  CODE_TEST_LEVELS,
  CODE_TEST_LEVEL_INFO,
  CODE_TEST_SIZES,
  CODE_TEST_TIMES,
  attemptPct,
  blankAnswer,
  canRunLanguage,
  cleanCodeTestSetup,
  codeAnswerText,
  codeRightAnswer,
  kindCounts,
  markCodeAnswer,
  questionWalk,
  savedCodeTestSummary,
  sourceOf,
  unanswered,
  type CodeAnswer,
  type CodeMarked,
  type CodeTestKind,
  type CodeTestProgress,
  type CodeTestQuestion,
  type CodeTestSetup,
  type SavedCodeTest
} from '@shared/codeTest'
import { EXERCISE_INFO, isCodeExercise } from '@shared/walkthrough'
import type { JobInfo } from '@shared/types'
import { api, errorText } from '../lib/api'
import { useStore, toast } from '../lib/store'
import { IS_MOBILE } from '../lib/platform'
import { confirmDialog } from '../lib/dialogs'
import { installAddon, loadCodeAddons, useCodeAddons } from '../components/CodeAddons'
import { CodeEditor } from '../components/CodeEditor'
import { CodeTestHistory, clearPendingStart, fmtClock, fmtDate, openCodeTest, pctTone, pendingStart, progressText, sitFresh } from '../components/CodeTestHistory'
import { ExampleBank, flushExampleSaves } from '../components/ExampleBank'
import { JobLive } from '../components/JobLive'
import { Markdown } from '../components/Markdown'
import { Shell, PageTitle } from '../components/Shell'
import { Button, Card, Dots, Empty, Pill, ProgressBar, Segmented, Textarea, Toggle, cx } from '../components/ui'
import { ExampleData, FillBlanks, OutputBox, RanBox } from './Walkthrough'
import { useJob, useRunningJob } from '../lib/jobs'
import { ExamModelPick, lastExamModel } from '../components/ModelPick'

// Coding tests Claude writes: pick the weeks, the kinds of question, how many,
// the time and how hard; Claude writes a fresh test, which you sit in exam
// conditions (no hints, no answers until it's marked). Each test is kept with
// every go at it and the go in progress. See @shared/codeTest.

type Phase = 'intro' | 'taking' | 'marking' | 'done' | 'review'

/** The last setup (all but the weeks, which are kept per course). */
const setupKey = 'studywise.codeTestSetup'
const weeksKey = (courseId: string) => `studywise.codeTestWeeks.${courseId}`

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function loadSetup(course: CourseFull): CodeTestSetup {
  const saved = (readJson(setupKey) ?? {}) as Partial<CodeTestSetup>
  const weeks = readJson(weeksKey(course.id))
  const s = cleanCodeTestSetup({ ...saved, weekIds: Array.isArray(weeks) ? (weeks as string[]) : [] })
  return {
    ...s,
    weekIds: s.weekIds.filter((id) => course.weeks.some((w) => w.id === id)),
    count: (CODE_TEST_SIZES as readonly number[]).includes(s.count) ? s.count : 10
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function CodeTestPage({ courseId, testId, attemptId }: { courseId: string; testId?: string; attemptId?: string }) {
  const go = useStore((s) => s.go)
  const [course, setCourse] = useState<CourseFull | null>(null)
  const [test, setTest] = useState<SavedCodeTest | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadCodeAddons()
    api.courses
      .get({ id: courseId })
      .then(setCourse)
      .catch((e) => setError(errorText(e)))
    if (testId)
      api.courses
        .codeTest({ testId })
        .then(setTest)
        .catch(() => setMissing(true))
  }, [courseId, testId])

  const back = (
    <Button variant="ghost" size="sm" onClick={() => go({ name: 'tests', courseId })}>
      <ArrowLeft className="size-4" /> Tests
    </Button>
  )

  if (error)
    return (
      <Shell>
        <Empty icon={<CodeXml className="size-7" />} title="Couldn’t open the coding test">
          <p>{error}</p>
        </Empty>
      </Shell>
    )
  if (testId && missing)
    return (
      <Shell>
        {back}
        <Empty icon={<CodeXml className="size-7" />} title="That coding test isn’t here">
          <p>It may have been deleted, or it hasn’t synced to this device yet.</p>
          <Button className="mt-4" variant="primary" onClick={() => go({ name: 'codetest', courseId })}>
            Coding tests
          </Button>
        </Empty>
      </Shell>
    )
  if (!course || (testId && !test))
    return (
      <Shell>
        <div className="skeleton h-[60vh] w-full rounded-xl" />
      </Shell>
    )

  if (test) return <Sitting course={course} test={test} attemptId={attemptId} onTest={setTest} back={back} />
  return <SetupView course={course} back={back} />
}

// ---------------------------------------------------------------------------
// Setting up a new test (and the tests already written)

function SetupView({ course, back }: { course: CourseFull; back: React.ReactNode }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [setup, setSetup] = useState<CodeTestSetup>(() => loadSetup(course))
  const [examples, setExamples] = useState<number | null>(null)
  const [tests, setTests] = useState<SavedCodeTest[] | null>(null)
  const [history, setHistory] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const weeks = useMemo(() => sortWeeks(course.weeks), [course])

  useEffect(() => {
    let live = true
    api.courses
      .codeTests({ courseId: course.id })
      .then((t) => live && setTests(t))
      .catch(() => live && setTests([]))
    return () => {
      live = false
    }
  }, [course.id, version])

  // Remember the setup for next time.
  useEffect(() => {
    const { weekIds, ...rest } = setup
    localStorage.setItem(setupKey, JSON.stringify(rest))
    localStorage.setItem(weeksKey(course.id), JSON.stringify(weekIds))
  }, [setup, course.id])

  // The test being written: the one started here, or one already going for this course.
  const running = useRunningJob('course_code_test', 'courseId', course.id)
  useEffect(() => {
    if (running && running.id !== jobId) setJobId(running.id)
  }, [running?.id])
  const job: JobInfo | null = useJob(jobId)
  useEffect(() => {
    if (job?.status !== 'done') return
    const r = job.result as { testId?: string } | null
    const id = r?.testId ?? (typeof job.meta?.testId === 'string' ? job.meta.testId : '')
    if (id) go({ name: 'codetest', courseId: course.id, testId: id })
  }, [job?.status])

  const picked = setup.weekIds.filter((id) => weeks.some((w) => w.id === id))
  const weekCount = picked.length || weeks.length
  const writing = !!job && (job.status === 'running' || job.status === 'queued')
  const noExamples = setup.examples && examples === 0
  const canWrite = !IS_MOBILE && weeks.length > 0 && setup.kinds.length > 0 && !noExamples && !writing && !starting

  const set = (p: Partial<CodeTestSetup>) => setSetup((s) => ({ ...s, ...p }))
  const toggleWeek = (id: string) => set({ weekIds: setup.weekIds.includes(id) ? setup.weekIds.filter((x) => x !== id) : [...setup.weekIds, id] })
  const toggleKind = (k: CodeTestKind) => {
    if (setup.kinds.includes(k) && setup.kinds.length === 1) return
    // Kept in the usual order, so the questions are shared out the same way each time.
    set({ kinds: CODE_TEST_KINDS.filter((x) => (x === k ? !setup.kinds.includes(k) : setup.kinds.includes(x))) })
  }

  const write = async () => {
    setStarting(true)
    try {
      // Example questions typed a moment ago are saved first, so Claude gets them.
      if (setup.examples) await flushExampleSaves()
      const j = await api.courses.writeCodeTest({ courseId: course.id, setup: { ...setup, weekIds: picked }, model: lastExamModel('code') })
      useStore.getState().upsertJob(j)
      setJobId(j.id)
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setStarting(false)
    }
  }

  if (!weeks.length)
    return (
      <Shell>
        {back}
        <Empty icon={<CodeXml className="size-7" />} title="No weeks yet">
          <p>A coding test is written from {course.name}’s weeks: their notes and files. Add a week first.</p>
          <Button className="mt-4" variant="primary" onClick={() => go({ name: 'course', id: course.id })}>
            Go to {course.name}
          </Button>
        </Empty>
      </Shell>
    )

  const split = Object.entries(kindCounts(setup.kinds, setup.count)) as [CodeTestKind, number][]
  const languages = [course.code_lang ?? '', ...(tests ?? []).flatMap((t) => t.questions.map((q) => q.language))]

  return (
    <Shell>
      <PageTitle eyebrow={back} title={`Coding tests · ${course.name}`}>
        Claude writes a new test from the weeks you pick, at the level you want. You sit it like an exam: against the clock, with no answers shown until it’s marked (you can check a question as you go, or ask Claude for help). Your code is run to mark it when the add-on for the language is on this device.
      </PageTitle>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          {job && <WritingCard job={job} onRetry={() => void write()} onDismiss={() => setJobId(null)} />}

          {IS_MOBILE ? (
            <Card className="flex items-start gap-3">
              <Sparkles className="mt-0.5 size-5 shrink-0 text-accent" />
              <p className="text-[0.92rem] text-muted">New coding tests are written in the Studywise desktop app. Once one syncs here, you can sit it on this device, carry on where you left off and look back at your goes.</p>
            </Card>
          ) : (
            <Card className="flex flex-col gap-6">
              <div>
                <div className="mb-2 flex items-baseline gap-2">
                  <h3 className="font-semibold">Weeks</h3>
                  <span className="text-[0.85rem] text-muted">{picked.length ? `${picked.length} picked` : 'All of them'}</span>
                  {picked.length > 0 && (
                    <button className="ml-auto text-[0.85rem] text-accent hover:underline" onClick={() => set({ weekIds: [] })}>
                      All weeks
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {weeks.map((w) => {
                    const on = picked.includes(w.id)
                    return (
                      <button
                        key={w.id}
                        onClick={() => toggleWeek(w.id)}
                        aria-pressed={on}
                        className={cx('rounded-lg border px-3 py-1.5 text-[0.88rem] transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink/80 hover:border-accent/50')}
                      >
                        {w.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <h3 className="mb-2 font-semibold">Kinds of question</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CODE_TEST_KINDS.map((k) => {
                    const on = setup.kinds.includes(k)
                    return (
                      <button
                        key={k}
                        onClick={() => toggleKind(k)}
                        aria-pressed={on}
                        className={cx('flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-accent/50')}
                      >
                        <span className="flex w-full items-center gap-2 font-medium">
                          <span className={cx('grid size-4 place-items-center rounded border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <CheckCircle2 className="size-3" />}</span>
                          {EXERCISE_INFO[k].label}
                        </span>
                        <span className="mt-0.5 text-[0.82rem] text-muted">{EXERCISE_INFO[k].about}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex flex-wrap gap-6">
                <div>
                  <h3 className="mb-2 font-semibold">Questions</h3>
                  <Segmented value={String(setup.count)} onChange={(v) => set({ count: Number(v) })} options={CODE_TEST_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
                </div>
                <div>
                  <h3 className="mb-2 font-semibold">Time</h3>
                  <Segmented value={String(setup.minutes)} onChange={(v) => set({ minutes: Number(v) })} options={CODE_TEST_TIMES.map((m) => ({ value: String(m), label: m ? `${m} min` : 'No limit' }))} />
                </div>
              </div>

              <div>
                <h3 className="mb-2 font-semibold">How hard</h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {CODE_TEST_LEVELS.map((l) => {
                    const on = setup.difficulty === l
                    return (
                      <button
                        key={l}
                        onClick={() => set({ difficulty: l })}
                        aria-pressed={on}
                        className={cx('flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-accent/50')}
                      >
                        <span className={cx('font-medium', on && 'text-accent')}>{CODE_TEST_LEVEL_INFO[l].label}</span>
                        <span className="mt-0.5 text-[0.82rem] text-muted">{CODE_TEST_LEVEL_INFO[l].about}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <Toggle checked={setup.examples} onChange={(examples) => set({ examples })} label="Like my example questions" info="Copies how your coding questions from past papers or labs are set: their wording, how much code there is, what they ask for. The questions still come from the weeks you pick." />
                {setup.examples && (
                  <div className="mt-3">
                    <ExampleBank courseId={course.id} group="code" onCount={setExamples} pasteAnywhere />
                    {noExamples && <p className="mt-2 text-[0.85rem] text-warn">Add some example questions first (paste them, or add screenshots or files), or turn this off.</p>}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 font-semibold">
                  Anything else for Claude <span className="text-[0.85rem] font-normal text-muted">(optional)</span>
                </h3>
                <Textarea rows={3} value={setup.instructions} maxLength={4000} onChange={(e) => set({ instructions: e.target.value })} placeholder="For example: more on joins, or only use lists and loops" />
              </div>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-4">
          {!IS_MOBILE && (
            <Card className="flex flex-col gap-3">
              <div className="text-[0.85rem] text-muted">Your test</div>
              <div className="text-[1.6rem] leading-tight font-semibold tabular">{plural(setup.count, 'question')}</div>
              <div className="text-[0.88rem] text-muted">
                {setup.minutes ? `${setup.minutes} minutes` : 'No time limit'} · {CODE_TEST_LEVEL_INFO[setup.difficulty].label} · from {plural(weekCount, 'week')}
              </div>
              {split.length > 1 && <div className="text-[0.82rem] text-muted">{split.map(([k, n]) => `${n} ${EXERCISE_INFO[k].label.toLowerCase()}`).join(' · ')}</div>}
              <ExamModelPick kind="code" />
              <Button variant="primary" size="lg" disabled={!canWrite} loading={starting} icon={!starting ? <Sparkles className="size-4" /> : undefined} onClick={() => void write()}>
                Write the test
              </Button>
              {noExamples && <p className="text-[0.82rem] text-warn">Add example questions, or turn “Like my example questions” off.</p>}
              {writing && <p className="text-[0.82rem] text-muted">Claude is writing one now.</p>}
            </Card>
          )}
          <TestsCard tests={tests} onHistory={() => setHistory(true)} />
          <AddonsCard languages={languages} />
        </div>
      </div>
      <CodeTestHistory courseId={course.id} open={history} onClose={() => setHistory(false)} />
    </Shell>
  )
}

/** The test being written: how far it's got, or why it didn't work. */
function WritingCard({ job, onRetry, onDismiss }: { job: JobInfo; onRetry: () => void; onDismiss: () => void }) {
  if (job.status === 'error')
    return (
      <div className="rounded-xl border border-bad/30 bg-bad-soft/50 p-5">
        <div className="flex items-center gap-2 font-semibold text-bad">
          <AlertTriangle className="size-4" /> The test didn’t get written
        </div>
        <p className="mt-1 text-[0.9rem]">{job.error || 'Something went wrong.'}</p>
        <div className="mt-4 flex gap-2">
          <Button size="sm" variant="primary" onClick={onRetry} disabled={IS_MOBILE}>
            <RotateCcw className="size-4" /> Try again
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </div>
    )
  if (job.status === 'cancelled')
    return (
      <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-5 py-3 text-[0.9rem] text-muted">
        Writing the test was cancelled.
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onDismiss}>
          OK
        </Button>
      </div>
    )
  if (job.status === 'done')
    return (
      <div className="flex items-center gap-2 rounded-xl border border-good/30 bg-good-soft/50 px-5 py-3 text-[0.9rem] text-good">
        <CheckCircle2 className="size-4" /> Your test is ready. Opening it <Dots />
      </div>
    )
  return (
    <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
      <div className="flex items-center gap-2 font-semibold">
        <Sparkles className="size-4 text-accent" /> Writing your coding test <Dots />
      </div>
      <p className="mt-1 text-[0.9rem] text-muted">Claude is reading the weeks’ notes and files and writing the questions, then their code is run to check the answers. You can leave this page; it keeps going, and you’ll be told when it’s ready.</p>
      <div className="mt-4">
        <JobLive job={job} />
      </div>
      <Button className="mt-4" size="sm" variant="ghost" onClick={() => void api.jobs.cancel({ id: job.id })}>
        Cancel
      </Button>
    </div>
  )
}

/** The tests written for this course, newest first. */
function TestsCard({ tests, onHistory }: { tests: SavedCodeTest[] | null; onHistory: () => void }) {
  if (!tests) return null
  return (
    <Card className="flex flex-col gap-1">
      <div className="mb-1 flex items-center gap-2">
        <span className="font-semibold">Your tests</span>
        {tests.length > 0 && <span className="text-[0.82rem] text-muted">{tests.length}</span>}
      </div>
      {!tests.length && <p className="text-[0.86rem] text-muted">None yet. The tests Claude writes are kept here, to sit again whenever you like.</p>}
      {tests.slice(0, 6).map((t) => {
        const sum = savedCodeTestSummary(t)
        const last = sum.last ? attemptPct(sum.last) : null
        const best = sum.best ? attemptPct(sum.best) : null
        return (
          <div key={t.id} className="flex items-center gap-2 border-t border-line py-2 first:border-t-0">
            <button className="min-w-0 flex-1 text-left" onClick={() => openCodeTest(t.course_id, t.id)}>
              <div className="truncate text-[0.9rem] font-medium hover:text-accent">{t.name}</div>
              <div className="truncate text-[0.78rem] text-muted">
                {plural(t.questions.length, 'question')} · {CODE_TEST_LEVEL_INFO[t.setup.difficulty].label}
                {last !== null && (
                  <>
                    {' · '}
                    <span className={cx('font-semibold', pctTone(last))}>{last}%</span>
                    {best !== null && best !== last && ` (best ${best}%)`}
                  </>
                )}
              </div>
            </button>
            {t.progress ? (
              <Button size="sm" variant="primary" onClick={() => openCodeTest(t.course_id, t.id, 'resume')} title={progressText(t)}>
                Carry on
              </Button>
            ) : (
              <Button size="sm" variant="soft" onClick={() => (sum.goes ? void sitFresh(t) : openCodeTest(t.course_id, t.id))}>
                {sum.goes ? 'Again' : 'Sit it'}
              </Button>
            )}
          </div>
        )
      })}
      <Button className="mt-2" size="sm" variant="outline" onClick={onHistory}>
        <History className="size-4" /> All tests and scores
      </Button>
    </Card>
  )
}

/** Whether code in these languages can be run here, with a button to get the add-on when it can't. */
function AddonsCard({ languages }: { languages: string[] }) {
  const states = useCodeAddons((s) => s.states)
  const busy = useCodeAddons((s) => s.busy)
  const needs = [...new Set(languages.map((l) => (l ? addonFor(l) : null)).filter((x): x is CodeAddonId => !!x))]
  if (!needs.length || !states?.length) return null
  const installed = (id: CodeAddonId) => !!states.find((s) => s.id === id)?.installed
  return (
    <Card className="flex flex-col gap-2.5">
      <div className="font-semibold">Running your code</div>
      {needs.map((a) => (
        <div key={a} className="flex items-center gap-2 text-[0.9rem]">
          {installed(a) ? (
            <>
              <CheckCircle2 className="size-4 text-good" /> {CODE_ADDONS[a].label} runs on this device
            </>
          ) : (
            <Button size="sm" variant="soft" loading={busy[a] !== undefined} icon={<Download className="size-4" />} onClick={() => void installAddon(a)}>
              Get the {CODE_ADDONS[a].label} add-on
            </Button>
          )}
        </div>
      ))}
      {needs.some((a) => !installed(a)) && <p className="text-[0.8rem] text-muted">Without it, answers are checked for their key parts instead of being run.</p>}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Sitting a test: its intro, the test itself, marking, and the results

/** The time left (or so far, untimed), ticking on its own. Says once when time's up. */
function TestClock({ started, minutes, onTimeUp }: { started: number; minutes: number; onTimeUp: () => void }) {
  const [now, setNow] = useState(Date.now())
  const timeUp = useRef(onTimeUp)
  timeUp.current = onTimeUp
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - started) / 1000))
  const left = minutes ? minutes * 60 - elapsed : null
  useEffect(() => {
    if (left !== null && left <= 0) timeUp.current()
  }, [left !== null && left <= 0])
  return (
    <span className={cx('inline-flex items-center gap-1.5 font-mono text-[0.95rem] tabular', left !== null && left < 60 ? 'text-bad' : left !== null && left < 300 ? 'text-warn' : 'text-ink/80')} title={left !== null ? 'Time left' : 'Time so far'}>
      <Clock className="size-4" /> {left !== null ? (left < 0 ? `Time’s up +${fmtClock(-left)}` : fmtClock(left)) : fmtClock(elapsed)}
    </span>
  )
}

/** How one answer was marked: as just now (with what it did when run), or as kept with an old go. */
interface Marked {
  ok: boolean
  message: string
  missing?: string[]
  blanks?: boolean[]
  ran: boolean
  got?: RunResult | null
  want?: RunResult | null
}
const fromMarked = (m: CodeMarked): Marked => ({ ok: m.check.ok, message: m.check.message, missing: m.check.missing, blanks: m.check.blanks, ran: m.ran, got: m.got, want: m.want })

function Sitting({ course, test, attemptId, onTest, back }: { course: CourseFull; test: SavedCodeTest; attemptId?: string; onTest: (t: SavedCodeTest) => void; back: React.ReactNode }) {
  const go = useStore((s) => s.go)
  const states = useCodeAddons((s) => s.states)
  const qs = test.questions
  const walks = useMemo(() => qs.map((q) => questionWalk(q)), [qs])
  const review = attemptId ? (test.attempts.find((a) => a.id === attemptId) ?? null) : null
  const canRun = (q: CodeTestQuestion) => canRunLanguage(q.language, (id) => !!states?.find((s) => s.id === id)?.installed)

  const [phase, setPhase] = useState<Phase>(attemptId ? 'review' : 'intro')
  const [answers, setAnswers] = useState<CodeAnswer[]>([])
  const [variants, setVariants] = useState<number[]>([])
  const [at, setAt] = useState(0)
  /** When the clock started (moved on by the time spent away, when carrying on). */
  const [started, setStarted] = useState(0)
  const [startedAt, setStartedAt] = useState('')
  const [marks, setMarks] = useState<Marked[]>([])
  const [markedN, setMarkedN] = useState(0)
  const [took, setTook] = useState(0)
  const [ranNow, setRanNow] = useState<Record<number, RunResult | null>>({})
  const [running, setRunning] = useState(false)
  const [checked, setChecked] = useState<Record<number, CodeMarked | null>>({})
  const [checking, setChecking] = useState(false)
  const openExplain = useStore((s) => s.openExplain)
  const finishing = useRef(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const begin = () => {
    const t = Date.now()
    setAnswers(qs.map((q) => blankAnswer(q.exercise)))
    setVariants(qs.map((q, i) => (canRun(q) ? Math.floor(Math.random() * variantCount(walks[i], q.exercise)) : 0)))
    setAt(0)
    setRanNow({})
    setStarted(t)
    setStartedAt(new Date(t).toISOString())
    finishing.current = false
    setPhase('taking')
  }
  const resume = (p: CodeTestProgress) => {
    const t = Date.now()
    setAnswers(qs.map((q, i) => p.answers[i] ?? blankAnswer(q.exercise)))
    setVariants(qs.map((_, i) => p.variants[i] ?? 0))
    setAt(Math.min(Math.max(0, p.at), qs.length - 1))
    setRanNow({})
    setStarted(t - p.used * 1000)
    setStartedAt(p.started_at || new Date(t).toISOString())
    finishing.current = false
    setPhase('taking')
  }

  // Opened to carry on, or for a fresh go (from the Tests page or the history): once it's known which add-ons are here.
  useEffect(() => {
    if (attemptId || !states || !qs.length) return
    const how = pendingStart(test.id)
    clearPendingStart()
    if (how === 'resume' && test.progress) resume(test.progress)
    else if (how === 'fresh') begin()
  }, [states === null])

  // The go in progress is kept as you go: soon after each change, at once when you move question, and when you leave.
  const cur = useRef({ phase, answers, variants, at, started, startedAt })
  useLayoutEffect(() => {
    cur.current = { phase, answers, variants, at, started, startedAt }
  })
  const saveNow = (): Promise<void> => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    const c = cur.current
    if (c.phase !== 'taking' || finishing.current || c.answers.length !== qs.length) return Promise.resolve()
    const progress: CodeTestProgress = {
      answers: c.answers,
      variants: c.variants,
      at: c.at,
      started_at: c.startedAt,
      used: Math.max(0, Math.round((Date.now() - c.started) / 1000)),
      saved_at: new Date().toISOString()
    }
    return api.courses
      .saveCodeTestProgress({ testId: test.id, progress })
      .then(() => {})
      .catch(() => {})
  }
  useEffect(() => {
    if (phase !== 'taking') return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void saveNow(), 1500)
  }, [answers])
  useEffect(() => {
    if (phase === 'taking') void saveNow()
  }, [at, phase])
  useEffect(() => {
    const away = () => void saveNow()
    const hidden = () => document.visibilityState === 'hidden' && void saveNow()
    window.addEventListener('beforeunload', away)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('beforeunload', away)
      document.removeEventListener('visibilitychange', hidden)
      void saveNow()
    }
  }, [])

  // The clock ticks in TestClock, on its own: the question and its code editor aren't drawn again every second.
  const minutes = test.setup.minutes
  // A timed go may want to tell you when time's up from the background.
  useEffect(() => {
    if (phase === 'taking' && minutes && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {})
  }, [phase, minutes])
  // Time's up: say so (in the app, and as a notification when it's in the background), but let you carry on and finish when you're ready.
  const timeUpSaid = useRef(false)
  const timeUp = () => {
    if (phase !== 'taking' || timeUpSaid.current || finishing.current) return
    timeUpSaid.current = true
    toast('Time’s up! You can keep going: finish and mark whenever you’re ready.', 'info')
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification('Time’s up', { body: `${test.name}: your ${minutes} minutes are up. You can keep going and finish when you’re ready.`, tag: 'studywise-code-test-time', silent: false })
        n.onclick = () => {
          window.focus()
          n.close()
        }
      }
    } catch {
      // Some places only allow notifications from a service worker; the message in the app is enough.
    }
  }

  const finish = async () => {
    if (finishing.current) return
    finishing.current = true
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    setPhase('marking')
    setMarkedN(0)
    const seconds = Math.max(0, Math.round((Date.now() - started) / 1000))
    setTook(seconds)
    const out: Marked[] = []
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i]
      out.push(fromMarked(await markCodeAnswer(sourceOf(q), answers[i], canRun(q) ? (r) => api.code.run(r) : null, variants[i])))
      setMarkedN(i + 1)
    }
    setMarks(out)
    const score = out.filter((m) => m.ok).length
    try {
      const r = await api.courses.finishCodeTest({
        testId: test.id,
        attempt: {
          started_at: startedAt,
          at: new Date().toISOString(),
          score,
          total: qs.length,
          seconds,
          ran: out.some((m) => m.ran),
          answers,
          results: out.map((m) => ({ ok: m.ok, message: [m.message, m.missing?.length ? m.missing.join(' · ') : ''].filter(Boolean).join(' ').slice(0, 2000), ran: m.ran }))
        }
      })
      onTest(r.test)
      useStore.getState().bump()
    } catch (e) {
      toast(`Couldn’t keep this go: ${errorText(e)}`, 'bad')
    }
    setPhase('done')
  }

  const saveAndLeave = async () => {
    await saveNow()
    finishing.current = true
    toast('Saved. Carry on whenever you like.', 'good')
    go({ name: 'tests', courseId: course.id })
  }

  const setAnswer = (p: Partial<CodeAnswer>) => {
    setAnswers((as) => as.map((a, i) => (i === at ? { ...a, ...p } : a)))
    setRanNow((r) => ({ ...r, [at]: null }))
    setChecked((c) => ({ ...c, [at]: null }))
  }
  /** Mark just this question now, the way finishing marks it (it's marked again at the end). */
  const checkIt = async () => {
    const q = qs[at]
    const i = at
    setChecking(true)
    try {
      const m = await markCodeAnswer(sourceOf(q), answers[i], canRun(q) ? (r) => api.code.run(r) : null, variants[i])
      setChecked((c) => ({ ...c, [i]: m }))
      if (m.got) setRanNow((x) => ({ ...x, [i]: m.got! }))
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setChecking(false)
    }
  }
  /** Ask Claude about this question in the side panel, as on a course's topics: it knows the question, the answer and what you've put. */
  const help = () => {
    const q = qs[at]
    const e = q.exercise
    const m = checked[at]
    const code = e.kind === 'fill' || e.kind === 'predict' ? `\n\n\`\`\`\n${e.code}\n\`\`\`` : e.kind === 'write' || e.kind === 'fix' ? (e.starter.trim() ? `\n\nIt starts from:\n\`\`\`\n${e.starter}\n\`\`\`` : '') : ''
    const mine = codeAnswerText(q, answers[at])
    openExplain({
      ctx: {
        question: `${q.language} coding question (${EXERCISE_INFO[e.kind].label}${q.topic ? `, on ${q.topic}` : ''}): ${e.task}${code}`,
        expectedAnswer: [codeRightAnswer(q), e.hint ? `Hint: ${e.hint}` : ''].filter(Boolean).join('\n\n'),
        userAnswer: mine ? [mine, m ? `When I checked it: ${m.check.message}${m.check.missing?.length ? ` (${m.check.missing.join('; ')})` : ''}` : ''].filter(Boolean).join('\n\n') : null,
        selection: null
      },
      title: `Question ${at + 1}: ${e.task.split('\n')[0].slice(0, 80)}`,
      mode: m && !m.check.ok ? 'why_wrong' : 'explain'
    })
  }
  const tryIt = async () => {
    const q = qs[at]
    setRunning(true)
    try {
      const r = await api.code.run(programFor(walks[at], q.exercise, answers[at].code, variants[at]))
      setRanNow((x) => ({ ...x, [at]: r }))
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setRunning(false)
    }
  }

  if (!qs.length)
    return (
      <Shell>
        {back}
        <Empty icon={<CodeXml className="size-7" />} title="This test has no questions">
          <p>Something went wrong when it was written. Write a new one.</p>
        </Empty>
      </Shell>
    )

  if (phase === 'review') {
    if (!review)
      return (
        <Shell>
          {back}
          <Empty icon={<CodeXml className="size-7" />} title="That go isn’t here">
            <p>It may have been one of the oldest goes, which aren’t kept.</p>
            <Button className="mt-4" variant="primary" onClick={() => openCodeTest(course.id, test.id)}>
              Open the test
            </Button>
          </Empty>
        </Shell>
      )
    return (
      <Results
        course={course}
        test={test}
        answers={review.answers}
        marks={review.results.map((r) => ({ ok: r.ok, message: r.message, ran: r.ran }))}
        seconds={review.seconds}
        when={review.at}
        again={() => void sitFresh(test)}
      />
    )
  }

  if (phase === 'intro') return <Intro course={course} test={test} back={back} onStart={begin} onResume={resume} />

  if (phase === 'marking')
    return (
      <Shell>
        <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-24 text-center">
          <Clock className="size-8 animate-pulse text-accent" />
          <div className="text-lg font-semibold">Marking your answers…</div>
          <ProgressBar value={qs.length ? markedN / qs.length : 0} className="w-full" />
          <div className="text-[0.9rem] text-muted tabular">
            {markedN} of {qs.length}
          </div>
        </div>
      </Shell>
    )

  if (phase === 'done') return <Results course={course} test={test} answers={answers} marks={marks} seconds={took} again={begin} />

  // Sitting it.
  const q = qs[at]
  const e = q.exercise
  const a = answers[at] ?? blankAnswer(e)
  const answered = qs.filter((x, i) => answers[i] && !unanswered(x.exercise, answers[i])).length
  const lang = q.language
  return (
    <Shell>
      <div className="sticky top-0 z-10 -mx-2 mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface/90 px-4 py-2.5 backdrop-blur">
        <span className="min-w-0 truncate font-semibold">{test.name}</span>
        <span className="text-[0.88rem] text-muted tabular">
          Question {at + 1} of {qs.length} · {answered} answered
        </span>
        <span className="flex-1" />
        <TestClock started={started} minutes={minutes} onTimeUp={timeUp} />
        <Button size="sm" variant="ghost" onClick={() => void saveAndLeave()} title="Keep your answers and the time used, and carry on later">
          <LogOut className="size-4" /> Save and leave
        </Button>
        <Button size="sm" variant="primary" onClick={() => void finish()}>
          <Flag className="size-4" /> Finish and mark
        </Button>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {qs.map((x, i) => (
          <button
            key={i}
            onClick={() => setAt(i)}
            aria-label={`Question ${i + 1}`}
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              'grid size-8 place-items-center rounded-lg border text-[0.82rem] font-medium tabular transition-colors',
              i === at ? 'border-accent bg-accent text-accent-ink' : answers[i] && !unanswered(x.exercise, answers[i]) ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink'
            )}
          >
            {i + 1}
          </button>
        ))}
      </div>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="accent">{EXERCISE_INFO[e.kind].label}</Pill>
          <span className="text-[0.85rem] text-muted">{[q.week, q.topic, lang].filter(Boolean).join(' · ')}</span>
          <span className="ml-auto text-[0.8rem] text-muted tabular">{plural(q.marks, 'mark')}</span>
        </div>
        <div className="text-[1.02rem]">
          <Markdown>{e.task}</Markdown>
        </div>
        {!!q.databases?.length && e.kind !== 'predict' && <ExampleData walk={walks[at]} uses={e} variant={variants[at] ?? 0} canRun={canRun(q)} />}
        {isCodeExercise(e) && <CodeEditor value={a.code} onChange={(code) => setAnswer({ code })} language={lang} minHeight={e.kind === 'scratch' ? '120px' : '180px'} maxHeight="520px" label="Your code" />}
        {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={a.blanks} reveal={false} onChange={(blanks) => setAnswer({ blanks })} />}
        {e.kind === 'predict' && (
          <>
            <CodeEditor value={e.code} language={lang} readOnly label="Code to read" />
            <div>
              <div className="mb-1.5 text-[0.84rem] font-medium text-ink/80">What does it print?</div>
              <Textarea rows={Math.min(8, Math.max(2, e.output.split('\n').length + 1))} value={a.output} onChange={(ev) => setAnswer({ output: ev.target.value })} className="font-mono text-[0.9rem]" placeholder="Type the output exactly" spellCheck={false} />
            </div>
          </>
        )}
        {isCodeExercise(e) && canRun(q) && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="soft" onClick={() => void tryIt()} disabled={running || !a.code.trim()} loading={running} icon={!running ? <Play className="size-4" /> : undefined} title="Run your code to see what it does (it isn’t marked until the end)">
              Run
            </Button>
            <span className="text-[0.84rem] text-muted">Running doesn’t mark it: that happens when you finish.</span>
          </div>
        )}
        {ranNow[at] && <RanBox result={ranNow[at]!} label="What your code does" />}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button variant="outline" onClick={() => void checkIt()} disabled={checking || unanswered(e, a)} loading={checking} icon={!checking ? <ListChecks className="size-4" /> : undefined} title="Mark this question now (it’s marked again when you finish)">
            Check if correct
          </Button>
          <Button variant="ghost" onClick={help} icon={<CircleHelp className="size-4" />} title="Ask Claude about this question in the side panel">
            Help
          </Button>
        </div>
        {checked[at] && (
          <div className={cx('rounded-lg px-4 py-2.5 text-[0.9rem]', checked[at]!.check.ok ? 'bg-good-soft text-good' : 'bg-bad-soft text-bad')} data-code-check>
            <span className="font-semibold">{checked[at]!.check.ok ? `Correct: ${q.marks} of ${q.marks} marks.` : `Not right yet: 0 of ${q.marks} marks.`}</span> {checked[at]!.check.message}
            {!!checked[at]!.check.missing?.length && <span className="text-ink/70"> {checked[at]!.check.missing!.join(' · ')}</span>}
          </div>
        )}
      </Card>

      <div className="mt-5 flex items-center gap-2">
        <Button variant="ghost" disabled={at === 0} onClick={() => setAt(at - 1)}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <span className="flex-1" />
        {at < qs.length - 1 ? (
          <Button variant="primary" onClick={() => setAt(at + 1)}>
            Next <ArrowRight className="size-4" />
          </Button>
        ) : (
          <Button variant="primary" onClick={() => void finish()}>
            <Flag className="size-4" /> Finish and mark
          </Button>
        )}
      </div>
    </Shell>
  )
}

/** A test before you start: what's in it, the rules, and your goes at it so far. */
function Intro({ course, test, back, onStart, onResume }: { course: CourseFull; test: SavedCodeTest; back: React.ReactNode; onStart: () => void; onResume: (p: CodeTestProgress) => void }) {
  const go = useStore((s) => s.go)
  const qs = test.questions
  const s = test.setup
  const kinds = CODE_TEST_KINDS.map((k) => [k, qs.filter((q) => q.exercise.kind === k).length] as const).filter(([, n]) => n)
  const weekLabels = [...new Set(s.weekIds.map((id) => course.weeks.find((w) => w.id === id)?.label ?? qs.find((q) => q.weekId === id)?.week).filter((x): x is string => !!x))]
  const sum = savedCodeTestSummary(test)
  const marks = qs.reduce((n, q) => n + q.marks, 0)
  const start = async () => {
    if (test.progress && !(await confirmDialog('Start this test again?', `You’re part way through it (${progressText(test)}). Starting again throws that go away.`, { confirmText: 'Start again', danger: true }))) return
    onStart()
  }
  const facts: [string, string][] = [
    ['Questions', `${qs.length} (${plural(marks, 'mark')})`],
    ['Time', s.minutes ? `${s.minutes} minutes` : 'No limit'],
    ['How hard', CODE_TEST_LEVEL_INFO[s.difficulty].label],
    ['Kinds', kinds.map(([k, n]) => `${n} ${EXERCISE_INFO[k].label.toLowerCase()}`).join(' · ')],
    ['Weeks', weekLabels.join(', ') || 'All of them'],
    ['Written', new Date(test.written_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })]
  ]
  return (
    <Shell>
      <PageTitle
        eyebrow={back}
        title={test.name}
        actions={
          !IS_MOBILE && (
            <Button variant="ghost" onClick={() => go({ name: 'codetest', courseId: course.id })}>
              <Plus className="size-4" /> New test
            </Button>
          )
        }
      >
        A coding test for {course.name}, written by Claude. {CODE_TEST_LEVEL_INFO[s.difficulty].about}
      </PageTitle>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {facts.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-[0.8rem] text-muted">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card className="flex flex-col gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="size-4 text-accent" /> Exam conditions
            </div>
            <ul className="ml-5 list-disc text-[0.9rem] text-ink/85 marker:text-muted">
              <li>No answers shown until it’s marked at the end. Check if correct marks a question as you go, and Help asks Claude about it in the side panel.</li>
              <li>{s.minutes ? `You have ${s.minutes} minutes. When the time’s up you’re told, but you can keep going and finish when you’re ready (the clock shows how far over you are).` : 'There’s no time limit, but the clock still shows how long you take.'}</li>
              <li>You can run your own code on this device to see what it does (when the add-on for the language is here). Running doesn’t mark it.</li>
              <li>Leaving part way keeps your answers and stops the clock; carry on later from here or from Tests.</li>
            </ul>
          </Card>
          <div className="flex flex-wrap items-center gap-3">
            {test.progress && (
              <Button variant="primary" size="lg" onClick={() => onResume(test.progress!)}>
                <Play className="size-4" /> Carry on
              </Button>
            )}
            <Button variant={test.progress ? 'outline' : 'primary'} size="lg" onClick={() => void start()}>
              {sum.goes || test.progress ? <RotateCcw className="size-4" /> : <Play className="size-4" />} {test.progress ? 'Start again' : sum.goes ? 'Sit it again' : 'Start'}
            </Button>
            {test.progress && <span className="text-[0.86rem] text-muted">{progressText(test)}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-1.5">
            <div className="font-semibold">Your goes</div>
            {!test.attempts.length ? (
              <p className="text-[0.86rem] text-muted">Not sat yet.</p>
            ) : (
              <>
                <div className="mb-1 text-[0.84rem] text-muted">
                  Best <span className={cx('font-semibold', pctTone(attemptPct(sum.best!)))}>{attemptPct(sum.best!)}%</span> · last <span className={cx('font-semibold', pctTone(attemptPct(sum.last!)))}>{attemptPct(sum.last!)}%</span>
                </div>
                {[...test.attempts].reverse().map((g) => {
                  const p = attemptPct(g)
                  return (
                    <button key={g.id} onClick={() => go({ name: 'codetest', courseId: course.id, testId: test.id, attemptId: g.id })} className="flex items-center gap-3 rounded-md border-t border-line py-1.5 text-left text-[0.88rem] first:border-t-0 hover:text-accent">
                      <span className={cx('w-11 font-semibold tabular', pctTone(p))}>{p}%</span>
                      <span className="tabular text-muted">
                        {g.score}/{g.total} · {fmtClock(g.seconds)}
                      </span>
                      <span className="ml-auto text-muted">{fmtDate(g.at)}</span>
                    </button>
                  )
                })}
              </>
            )}
          </Card>
          <AddonsCard languages={qs.map((q) => q.language)} />
        </div>
      </div>
    </Shell>
  )
}

/** A marked go: your score, then each question with what you put, how it was marked and the answer. */
function Results({ course, test, answers, marks, seconds, when, again }: { course: CourseFull; test: SavedCodeTest; answers: CodeAnswer[]; marks: Marked[]; seconds: number; when?: string; again: () => void }) {
  const go = useStore((s) => s.go)
  const qs = test.questions
  const score = marks.filter((m) => m.ok).length
  const pct = Math.round((score / Math.max(1, qs.length)) * 100)
  const ran = marks.some((m) => m.ran)
  return (
    <Shell>
      <PageTitle
        eyebrow={
          <Button variant="ghost" size="sm" onClick={() => go({ name: 'tests', courseId: course.id })}>
            <ArrowLeft className="size-4" /> Tests
          </Button>
        }
        title={test.name}
        actions={
          <>
            {!IS_MOBILE && (
              <Button variant="ghost" onClick={() => go({ name: 'codetest', courseId: course.id })}>
                <Plus className="size-4" /> New test
              </Button>
            )}
            <Button variant="primary" onClick={again}>
              <RotateCcw className="size-4" /> Sit it again
            </Button>
          </>
        }
      >
        {when ? `Your go on ${new Date(when).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}.` : `${course.name} · ${CODE_TEST_LEVEL_INFO[test.setup.difficulty].label}`}
      </PageTitle>
      <Card className="mb-6 flex flex-wrap items-center gap-6">
        <div className={cx('grid size-20 place-items-center rounded-full text-[1.5rem] font-semibold tabular', pct >= 70 ? 'bg-good-soft text-good' : pct >= 40 ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>{pct}%</div>
        <div>
          <div className="flex items-center gap-2 text-lg font-semibold">
            <Trophy className="size-5 text-accent" /> {score} of {qs.length} right
          </div>
          <div className="text-[0.9rem] text-muted">
            In {fmtClock(seconds)} · {ran ? 'answers were run to mark them' : 'checked for their key parts (get the add-on to have them run)'}
          </div>
        </div>
        {test.attempts.length > 1 && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5 text-[0.8rem]">
            <span className="text-muted">Your goes:</span>
            {test.attempts.slice(-8).map((g) => (
              <span key={g.id} className={cx('rounded-md border border-line px-1.5 py-0.5 font-semibold tabular', pctTone(attemptPct(g)))}>
                {attemptPct(g)}%
              </span>
            ))}
          </div>
        )}
      </Card>
      <div className="flex flex-col gap-4">
        {qs.map((q, i) => {
          const m = marks[i] ?? { ok: false, message: 'Not marked.', ran: false }
          const e = q.exercise
          const a = answers[i] ?? blankAnswer(e)
          const walk = questionWalk(q)
          return (
            <Card key={i} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {m.ok ? <CheckCircle2 className="size-5 text-good" /> : <XCircle className="size-5 text-bad" />}
                <span className="font-semibold">Question {i + 1}</span>
                <Pill>{EXERCISE_INFO[e.kind].label}</Pill>
                <span className="text-[0.85rem] text-muted">{[q.week, q.topic, q.language].filter(Boolean).join(' · ')}</span>
              </div>
              <div className="text-[0.95rem]">
                <Markdown>{e.task}</Markdown>
              </div>
              <div className={cx('rounded-lg px-4 py-2.5 text-[0.9rem]', m.ok ? 'bg-good-soft text-good' : 'bg-bad-soft text-bad')}>
                {m.message}
                {!!m.missing?.length && <span className="text-ink/70"> {m.missing.join(' · ')}</span>}
                {!m.ran && !m.ok && m.message !== 'Not answered.' && addonFor(q.language) && <span className="text-ink/60"> (Checked without running it.)</span>}
              </div>
              {isCodeExercise(e) && !unanswered(e, a) && <CodeEditor value={a.code} language={q.language} readOnly label="Your code" maxHeight="320px" />}
              {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={a.blanks} right={m.blanks} reveal={false} onChange={() => {}} />}
              {e.kind === 'predict' && (
                <>
                  <CodeEditor value={e.code} language={q.language} readOnly label="Code" maxHeight="320px" />
                  <OutputBox label="You said it prints" text={a.output} tone={m.ok ? 'good' : 'bad'} />
                </>
              )}
              {m.got && <RanBox result={m.got} label="What your code does" />}
              {m.want && m.got?.ok && <RanBox result={m.want} label="What it should do" />}
              <details className="group">
                <summary className="cursor-pointer text-[0.9rem] font-medium text-accent">{m.ok ? 'Show the model answer' : 'Show the answer'}</summary>
                <div className="mt-2 flex flex-col gap-2">
                  {isCodeExercise(e) && <CodeEditor value={e.solution} language={q.language} readOnly label="Answer" />}
                  {e.kind === 'predict' && <OutputBox label="It prints" text={e.output} tone="good" />}
                  {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={[]} reveal onChange={() => {}} />}
                  {!!walk.databases?.length && e.kind !== 'predict' && <ExampleData walk={walk} uses={e} variant={0} canRun={false} />}
                  {(e.hint || q.hint) && <p className="text-[0.88rem] text-muted">Hint: {e.hint || q.hint}</p>}
                </div>
              </details>
            </Card>
          )
        })}
      </div>
    </Shell>
  )
}
