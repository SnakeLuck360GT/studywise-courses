import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  Dices,
  ExternalLink,
  GraduationCap,
  History,
  Lightbulb,
  ListChecks,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Timer,
  Trash2,
  Trophy,
  X,
  XCircle
} from 'lucide-react'
import {
  COURSE_TEST_KINDS,
  COURSE_TEST_KIND_INFO,
  COURSE_TEST_LEVELS,
  COURSE_TEST_LEVEL_INFO,
  COURSE_TEST_MAX,
  CODE_MARKS,
  courseTestCounts,
  courseTestMarks,
  courseTestSummary,
  defaultCourseTestSetup,
  isMultiSelect,
  markCourseAnswer,
  mcqAnswers,
  planTotals,
  sortWeeks,
  type CourseAnswer,
  type CourseFull,
  type CourseTestDraft,
  type CourseTestKind,
  type CourseTestPlan,
  type CourseTestPlanItem,
  type CourseTestQuestion,
  type CourseTestSetup
} from '@shared/course'
import {
  REVISION_GUIDE_MAX,
  dealOrder,
  dealtQuestion,
  groupMistakes,
  isMiss,
  logWeeks,
  marksGot,
  mistakeLog,
  testInfo,
  weekForTopic,
  type CourseTestAnswer,
  type CourseTestAttempt,
  type CourseTestProgress,
  type CourseTestSlot,
  type MistakeItem,
  type MistakeStatus,
  type RevisionGuide,
  type SavedCourseTest
} from '@shared/courseTests'
import { useStore, toast } from '../lib/store'
import { useCommands } from '../lib/commands'
import { api, errorText } from '../lib/api'
import { askText, confirmDialog } from '../lib/dialogs'
import { IS_MOBILE } from '../lib/platform'
import { Markdown } from '../components/Markdown'
import { Shell, PageTitle } from '../components/Shell'
import { JobLive } from '../components/JobLive'
import { Button, Dots, Empty, Field, InfoTip, Input, Kbd, Menu, MenuItem, Modal, Pill, Segmented, Select, Textarea, Toggle, cx } from '../components/ui'
import { CourseQuestionView } from '../learn/CourseQuestions'
import { SUBMIT_EVENT } from '../learn/Questions'
import { useJob, useRunningJob } from '../lib/jobs'
import { ExamModelPick, lastExamModel } from '../components/ModelPick'
import { ExampleBank } from '../components/ExampleBank'
import { CodeAnswerCompare, CodeQuestionInput, codeKindLabel, markHere, useCanRun } from '../components/CodeQuestion'
import { codeAnswerText, emptyCodeQuestionAnswer } from '@shared/codeTest'
import { handoutScores } from '@shared/handout'
import { TopicStrengths } from '../components/TopicStrengths'
import { testResults, topicScores, type Cram, type CramPaper } from '@shared/cram'

type Tab = 'tests' | 'cram' | 'revise' | 'new'
type View =
  /** One of the tabs; on "new", the setup or the plan; on "revise", which test's questions (null: every test). */
  | { kind: 'tab'; tab: Tab; sub?: 'setup' | 'plan'; testId?: string | null }
  | { kind: 'take'; testId: string }
  | { kind: 'review'; testId: string; attemptId: string; fresh?: boolean }

const pctText = (score: number, total: number) => `${Math.round((score / Math.max(1, total)) * 100)}%`
const dateText = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * A course's end-of-course tests. Every test written is kept (Your tests), with
 * each go at it; a go you leave is saved, so you can carry on. Questions you got
 * wrong or said you guessed are listed by week and topic (To revise), and Claude
 * writes revision guides from them. New test: set one up (multiple choice,
 * essays or both, how many, how hard, which weeks, example questions to copy the
 * style of), Claude plans it, you change the plan, then it's written.
 */
export function CourseTestPage({ courseId, tab, testId }: { courseId: string; tab?: Tab; testId?: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [c, setC] = useState<CourseFull | null>(null)
  const [tests, setTests] = useState<SavedCourseTest[] | null>(null)
  // The course's end-of-week tests: their wrong and guessed questions go on the same list.
  const [weekTests, setWeekTests] = useState<SavedCourseTest[]>([])
  // Cram papers: listed in their own section, and with the tests they say which topics you're weak on.
  const [cram, setCram] = useState<Cram | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A test on the revise tab is the list for that test; otherwise it's the test to take.
  const [view, setView] = useState<View | null>(tab === 'revise' ? { kind: 'tab', tab, testId: testId ?? null } : testId ? { kind: 'take', testId } : tab ? { kind: 'tab', tab } : null)
  const [draft, setDraft] = useState<CourseTestDraft | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const planning = useRunningJob('course_test_plan', 'courseId', courseId)
  const writing = useRunningJob('course_test', 'courseId', courseId)

  useEffect(() => {
    Promise.all([api.courses.get({ id: courseId }), api.courses.tests({ courseId }), api.courses.weekTests({ courseId }).catch((): SavedCourseTest[] => [])])
      .then(([course, list, weekly]) => {
        setC(course)
        setTests(list)
        setWeekTests(weekly)
        setDraft((cur) => {
          const saved = course.test_draft
          // First load: what you had set up, or the last test's setup, or the defaults.
          if (!cur) return { setup: { ...defaultCourseTestSetup(), ...(saved?.setup ?? list[0]?.setup ?? {}) }, plan: saved?.plan ?? null }
          // A new plan came in (planning finished): show it.
          if (saved?.plan && saved.plan.planned_at !== cur.plan?.planned_at) return { ...cur, plan: saved.plan }
          return cur
        })
      })
      .catch((e) => setError(errorText(e)))
    api.courses
      .cram({ courseId })
      .then(setCram)
      .catch(() => setCram(null))
  }, [courseId, version])

  // A test just written: show it with your other tests.
  const wasWriting = useRef(false)
  useEffect(() => {
    if (writing) wasWriting.current = true
    else if (wasWriting.current) {
      wasWriting.current = false
      setView({ kind: 'tab', tab: 'tests' })
    }
  }, [writing])

  const allTests = useMemo(() => [...(tests ?? []), ...weekTests], [tests, weekTests])
  const log = useMemo(() => (c && tests ? mistakeLog(allTests, logWeeks(c.weeks)) : []), [c, tests, allTests])
  const leave = () => go({ name: 'course', id: courseId })
  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), [])

  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c || !draft || !tests) return null

  /** Change the setup or the plan; it's saved a moment later, so leaving the page keeps it. */
  const edit = (fn: (d: CourseTestDraft) => CourseTestDraft) =>
    setDraft((cur) => {
      if (!cur) return cur
      const next = fn(cur)
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void api.courses.saveCourseTestDraft({ courseId, draft: next }).catch(() => {}), 700)
      return next
    })
  const flush = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
  }

  const plan = async () => {
    flush()
    try {
      await api.courses.planCourseTest({ courseId, setup: draft.setup })
      setDraft({ ...draft, plan: null })
      setView({ kind: 'tab', tab: 'new', sub: 'plan' })
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const write = async () => {
    if (!draft.plan) return
    flush()
    try {
      await api.courses.writeCourseTest({ courseId, draft, model: lastExamModel('course') })
      setView({ kind: 'tab', tab: 'new' })
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const replaceTest = (t: SavedCourseTest) => {
    if (t.weekId) setWeekTests((cur) => cur.map((x) => (x.id === t.id ? t : x)))
    else setTests((cur) => (cur ?? []).map((x) => (x.id === t.id ? t : x)))
  }
  const toTests = () => setView({ kind: 'tab', tab: 'tests' })
  const revise = (id: string | null = null) => setView({ kind: 'tab', tab: 'revise', testId: id })

  const current: View = view ?? (tests.length ? { kind: 'tab', tab: 'tests' } : { kind: 'tab', tab: 'new' })

  if (current.kind === 'take') {
    const t = allTests.find((x) => x.id === current.testId)
    if (t)
      return (
        <TestRunner
          key={t.id}
          c={c}
          test={t}
          onLeave={toTests}
          onSaved={replaceTest}
          onDone={(saved) => {
            replaceTest(saved)
            const last = saved.attempts.at(-1)
            setView(last ? { kind: 'review', testId: saved.id, attemptId: last.id, fresh: true } : { kind: 'tab', tab: 'tests' })
          }}
        />
      )
  }

  const header = (title: string, sub?: ReactNode) => (
    <PageTitle
      eyebrow={
        <button className="hover:text-ink" onClick={leave}>
          {c.name}
        </button>
      }
      title={title}
    >
      {sub}
    </PageTitle>
  )

  if (current.kind === 'review') {
    const t = allTests.find((x) => x.id === current.testId)
    const a = t?.attempts.find((x) => x.id === current.attemptId)
    if (t && a)
      return (
        <Shell>
          <AttemptReview
            c={c}
            test={t}
            attempt={a}
            fresh={!!current.fresh}
            onAgain={() => setView({ kind: 'take', testId: t.id })}
            onBack={toTests}
            onRevise={() => revise(null)}
            onChanged={replaceTest}
          />
        </Shell>
      )
  }

  const tabNow: Tab = current.kind === 'tab' ? current.tab : 'tests'
  const toRevise = log.filter((m) => m.status !== 'fixed').length
  const paperCount = cram?.papers.filter((p) => p.questions.length).length ?? 0
  const tabs = (
    <div className="no-scrollbar -mx-4 mb-7 overflow-x-auto px-4 sm:mx-0 sm:px-0">
    <Segmented
      value={tabNow}
      onChange={(t) => setView({ kind: 'tab', tab: t })}
      options={[
        {
          value: 'tests' as Tab,
          label: (
            <span className="flex items-center gap-1.5">
              <History className="size-4" /> Tests{tests.length ? ` · ${tests.length}` : ''}
            </span>
          )
        },
        {
          value: 'cram' as Tab,
          label: (
            <span className="flex items-center gap-1.5">
              <Timer className="size-4" /> Cram papers{paperCount ? ` · ${paperCount}` : ''}
            </span>
          )
        },
        {
          value: 'revise' as Tab,
          label: (
            <span className="flex items-center gap-1.5">
              <ListChecks className="size-4" /> To revise{toRevise ? ` · ${toRevise}` : ''}
            </span>
          )
        },
        ...(IS_MOBILE
          ? []
          : [
              {
                value: 'new' as Tab,
                label: (
                  <span className="flex items-center gap-1.5">
                    <Plus className="size-4" /> New test
                  </span>
                )
              }
            ])
      ]}
    />
    </div>
  )

  if (tabNow === 'tests')
    return (
      <Shell>
        {header('End-of-course tests', 'Every test you make is kept here, with each go you’ve had at it. Leave a test halfway and your place is saved.')}
        {tabs}
        <TestHistory
          c={c}
          tests={tests}
          weekTests={weekTests}
          cram={cram}
          onTake={(id) => setView({ kind: 'take', testId: id })}
          onReview={(id, attemptId) => setView({ kind: 'review', testId: id, attemptId })}
          onRevise={(id) => revise(id)}
          onNew={() => setView({ kind: 'tab', tab: 'new', sub: 'setup' })}
          onChanged={replaceTest}
          onDeleted={(id) => setTests((cur) => (cur ?? []).filter((x) => x.id !== id))}
        />
      </Shell>
    )

  if (tabNow === 'cram') {
    const papers = cram?.papers.filter((p) => p.questions.length) ?? []
    return (
      <Shell>
        {header('End-of-course tests', 'Cram papers are timed past papers, each aimed at what you got wrong before: sit one against the clock, then go over every mistake. Cram mode writes them.')}
        {tabs}
        <CramSection papers={papers} onOpen={(paperId, view) => go({ name: 'cram', courseId: c.id, paperId, view, from: 'tests' })} onCram={() => go({ name: 'cram', courseId: c.id })} />
        <div className="mt-8">
          <TopicStrengths
            scores={topicScores([...papers.filter((p) => p.result), ...testResults([...tests, ...weekTests]), ...handoutScores(c.weeks.flatMap((w) => w.topics.map((t) => ({ title: t.content?.title ?? t.plan.title, handout: t.handout }))))])}
            note="From your cram papers and your latest go at each handout question, end-of-course test and end-of-week test. The next paper asks most about the weak ones."
          />
        </div>
      </Shell>
    )
  }

  if (tabNow === 'revise')
    return (
      <Shell>
        {header('End-of-course tests', 'Every question you got wrong, or said you guessed, in your end-of-course and end-of-week tests, by week and topic. Tick the ones you want and Claude writes you a revision guide on exactly those.')}
        {tabs}
        <RevisionLog key={current.kind === 'tab' ? (current.testId ?? '') : ''} c={c} tests={allTests} log={log} initialTestId={current.kind === 'tab' ? (current.testId ?? null) : null} />
      </Shell>
    )

  // New test: planning or writing, the plan, or the setup.
  if (planning || writing) {
    const job = (planning ?? writing)!
    return (
      <Shell>
        {header('End-of-course tests')}
        {tabs}
        <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <GraduationCap className="size-4 text-accent" /> {planning ? 'Planning the test' : 'Writing the test'} <Dots />
          </div>
          <p className="mt-1 text-[0.9rem] text-muted">
            {planning
              ? 'Claude is reading your examples and the course’s topics, and working out what each question will test. You can change the plan before anything is written.'
              : 'Claude is writing each question to the plan, from the course’s notes. You can leave this page; it keeps going. It’s added to your tests (the ones you have stay).'}
          </p>
          <div className="mt-4">
            <JobLive job={job} />
          </div>
          <Button className="mt-4" size="sm" variant="ghost" onClick={() => void api.jobs.cancel({ id: job.id })}>
            Cancel
          </Button>
        </div>
      </Shell>
    )
  }

  const sub = (current.kind === 'tab' && current.sub) || (!tests.length && draft.plan ? 'plan' : 'setup')
  if (sub === 'plan' && draft.plan)
    return (
      <Shell>
        {header('Check the plan', 'Nothing’s written yet. Change anything you like: what each question tests, its kind, its marks, or how they’re worded. Then write the test.')}
        {tabs}
        <PlanEditor
          c={c}
          setup={draft.setup}
          plan={draft.plan}
          onChange={(p) => edit((d) => ({ ...d, plan: p }))}
          onBack={() => setView({ kind: 'tab', tab: 'new', sub: 'setup' })}
          onReplan={() => void plan()}
          onWrite={() => void write()}
        />
      </Shell>
    )

  return (
    <Shell>
      {header('End-of-course tests', 'Multiple choice, essays or both, across the course. Give example questions and the test copies how they’re written. Claude plans it first, so you can change it before it’s written.')}
      {tabs}
      <SetupForm
        c={c}
        setup={draft.setup}
        hasPlan={!!draft.plan}
        onChange={(s) => edit((d) => ({ ...d, setup: s }))}
        onPlan={() => void plan()}
        onOpenPlan={() => setView({ kind: 'tab', tab: 'new', sub: 'plan' })}
      />
    </Shell>
  )
}

// ---------------------------------------------------------------------------
// Your tests: every one kept, with each go at it

type TestSort = 'recent' | 'weeks' | 'written'

/** When you last had a go at a test (finished, or saved part way), or null for never. */
const lastTaken = (t: SavedCourseTest): string | null => [t.attempts.at(-1)?.at, t.progress?.saved_at].filter((x): x is string => !!x).sort().at(-1) ?? null

function TestHistory({
  c,
  tests,
  weekTests,
  cram,
  onTake,
  onReview,
  onRevise,
  onNew,
  onChanged,
  onDeleted
}: {
  c: CourseFull
  tests: SavedCourseTest[]
  weekTests: SavedCourseTest[]
  cram: Cram | null
  onTake: (id: string) => void
  onReview: (id: string, attemptId: string) => void
  onRevise: (id: string) => void
  onNew: () => void
  onChanged: (t: SavedCourseTest) => void
  onDeleted: (id: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [sort, setSort] = useState<TestSort>('recent')
  const go = useStore((s) => s.go)
  const rename = async (t: SavedCourseTest) => {
    const name = await askText('Rename this test', { label: 'Name', initial: t.name, confirmText: 'Rename' })
    if (!name?.trim() || name.trim() === t.name) return
    try {
      onChanged(await api.courses.renameCourseTest({ testId: t.id, name }))
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const remove = async (t: SavedCourseTest) => {
    if (!(await confirmDialog(`Delete ${t.name}?`, 'Its questions and every go you’ve had at it go, and its questions come off your list to revise. Revision guides you’ve had written stay in Notes.', { confirmText: 'Delete', danger: true }))) return
    try {
      await api.courses.deleteCourseTest({ testId: t.id })
      onDeleted(t.id)
      useStore.getState().bump()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }

  // Weeks in course order, so tests can be grouped by the weeks they cover.
  const order = sortWeeks(c.weeks)
  const at = new Map(order.map((w, i) => [w.id, i]))
  const weeksOf = (t: SavedCourseTest) => t.setup.weekIds.filter((id) => at.has(id)).sort((a, b) => at.get(a)! - at.get(b)!)
  const sorted = [...tests].sort((a, b) => {
    if (sort === 'written') return b.written_at.localeCompare(a.written_at)
    if (sort === 'weeks') {
      const wa = weeksOf(a)
      const wb = weeksOf(b)
      // Whole-course tests first, then by the first week covered, then the newest.
      return (wa.length ? 1 : 0) - (wb.length ? 1 : 0) || (at.get(wa[0]) ?? -1) - (at.get(wb[0]) ?? -1) || wa.length - wb.length || b.written_at.localeCompare(a.written_at)
    }
    // Recently taken: the last go (or one in progress) first; ones not taken yet after, newest first.
    const la = lastTaken(a)
    const lb = lastTaken(b)
    if (la && lb) return lb.localeCompare(la)
    if (la || lb) return la ? -1 : 1
    return b.written_at.localeCompare(a.written_at)
  })
  // Sorted by weeks: a heading for each set of weeks.
  const groupOf = (t: SavedCourseTest) => {
    const ids = weeksOf(t)
    return ids.length ? ids.map((id) => order[at.get(id)!].label).join(', ') : 'The whole course'
  }
  const row = (t: SavedCourseTest) => (
    <TestRow
      key={t.id}
      c={c}
      t={t}
      open={open === t.id}
      onToggle={() => setOpen(open === t.id ? null : t.id)}
      onTake={() => onTake(t.id)}
      onReview={(a) => onReview(t.id, a)}
      onRevise={() => onRevise(t.id)}
      onRename={() => void rename(t)}
      onDelete={() => void remove(t)}
    />
  )
  const papers = cram?.papers.filter((p) => p.questions.length) ?? []
  const scores = topicScores([...papers.filter((p) => p.result), ...testResults([...tests, ...weekTests]), ...handoutScores(c.weeks.flatMap((w) => w.topics.map((t) => ({ title: t.content?.title ?? t.plan.title, handout: t.handout }))))])

  return (
    <div className="flex flex-col gap-8 pb-10">
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[1.05rem] font-semibold tracking-tight">Tests</h2>
          {tests.length > 1 && (
            <Segmented
              value={sort}
              onChange={setSort}
              options={[
                { value: 'recent', label: 'Recently taken' },
                { value: 'weeks', label: 'By weeks' },
                { value: 'written', label: 'Newest' }
              ]}
            />
          )}
          <span className="flex-1" />
          {!IS_MOBILE && (
            <Button size="sm" variant="soft" onClick={onNew}>
              <Plus className="size-4" /> New test
            </Button>
          )}
        </div>
        {!tests.length ? (
          <Empty icon={<GraduationCap className="size-7" strokeWidth={1.6} />} title="No tests yet">
            <p>Set one up: multiple choice, essays or both, across the course, written like your example questions. Every test you make is kept here, with each go you have at it.</p>
            {!IS_MOBILE && (
              <Button className="mt-4" variant="primary" onClick={onNew}>
                <Plus className="size-4" /> Set up a test
              </Button>
            )}
          </Empty>
        ) : sort === 'weeks' ? (
          sorted.map((t, i) => {
            const g = groupOf(t)
            const first = i === 0 || groupOf(sorted[i - 1]) !== g
            return (
              <div key={t.id} className="flex flex-col gap-3">
                {first && <h3 className={cx('text-[0.84rem] font-semibold text-muted', i > 0 && 'mt-2')}>{g}</h3>}
                {row(t)}
              </div>
            )
          })
        ) : (
          sorted.map(row)
        )}
      </section>

      <TopicStrengths scores={scores} note="From your cram papers and your latest go at each handout question, end-of-course test and end-of-week test. Cram papers ask most about the weak ones." />
    </div>
  )
}

/**
 * The course's cram papers, under its tests: ready to sit, from the
 * marketplace, and done (most recently sat first), each started or gone over
 * in cram mode. Writing papers and the daily plan stay in cram mode.
 */
function CramSection({ papers, onOpen, onCram }: { papers: CramPaper[]; onOpen: (paperId: string, view: 'take' | 'review') => void; onCram: () => void }) {
  const ready = papers.filter((p) => !p.result).sort((a, b) => b.written_at.localeCompare(a.written_at))
  const done = papers.filter((p) => p.result).sort((a, b) => b.result!.at.localeCompare(a.result!.at))
  const name = (p: CramPaper) => p.shared?.name ?? `${p.minutes}-minute paper`
  const marks = (p: CramPaper) => p.questions.reduce((n, q) => n + courseTestMarks(q), 0)
  const dayText = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  }
  const paperRow = (p: CramPaper) => (
    <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4">
      <Timer className={cx('size-5 shrink-0', p.result ? 'text-muted' : 'text-accent')} />
      <div className="min-w-[14rem] flex-1">
        <div className="font-semibold">
          {name(p)}
          {p.shared?.author && <span className="ml-2 text-[0.86rem] font-normal text-muted">by {p.shared.author}</span>}
        </div>
        <div className="text-[0.86rem] text-muted">
          {plural(p.questions.length, 'question')} · {marks(p)} marks · {p.answerMinutes} minutes on the clock{p.day ? ` · for ${dayText(p.day)}` : ''} · written {dateText(p.written_at)}
        </div>
        <div className="mt-0.5 text-[0.88rem] text-muted">
          {p.result
            ? `Last ${p.result.score}/${p.result.total} (${pctText(p.result.score, p.result.total)}) on ${dateText(p.result.at)}${p.earlier?.length ? ` · before: ${p.earlier.map((e) => pctText(e.score, e.total)).join(', ')}` : ''}`
            : 'Not sat yet.'}
        </div>
      </div>
      {p.result && (
        <Button size="sm" variant="ghost" onClick={() => onOpen(p.id, 'review')}>
          <BookOpen className="size-4" /> Go over it
        </Button>
      )}
      <Button size="sm" variant={p.result ? 'soft' : 'primary'} onClick={() => onOpen(p.id, 'take')}>
        <Play className="size-4" /> {p.result ? 'Take it again' : 'Start the paper'}
      </Button>
    </div>
  )
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={onCram}>
          <Timer className="size-4" /> {papers.length ? 'Cram mode: write a paper' : 'Try cram mode'}
        </Button>
      </div>
      {!papers.length ? (
        <p className="rounded-xl border border-dashed border-line px-5 py-4 text-[0.9rem] text-muted">No cram papers yet. Ones that come with the course from the marketplace show up here too. Cram mode writes a paper that fits the time you have (or one a day until the exam), you sit it against the clock, then go over every mistake.</p>
      ) : (
        <>
          {ready.length > 0 && <h3 className="text-[0.84rem] font-semibold text-muted">Ready to sit</h3>}
          {ready.map(paperRow)}
          {done.length > 0 && <h3 className={cx('text-[0.84rem] font-semibold text-muted', ready.length > 0 && 'mt-2')}>Sat, most recent first</h3>}
          {done.map(paperRow)}
        </>
      )}
    </section>
  )
}

function TestRow({
  c,
  t,
  open,
  onToggle,
  onTake,
  onReview,
  onRevise,
  onRename,
  onDelete
}: {
  c: CourseFull
  t: SavedCourseTest
  open: boolean
  onToggle: () => void
  onTake: () => void
  onReview: (attemptId: string) => void
  onRevise: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const info = testInfo(t)
  const weeks = t.setup.weekIds.length ? sortWeeks(c.weeks.filter((w) => t.setup.weekIds.includes(w.id))).map((w) => w.label) : null
  const last = t.attempts.at(-1)
  return (
    <div className={cx('overflow-hidden rounded-xl border bg-surface', info.progress ? 'border-accent/50' : 'border-line')}>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <GraduationCap className={cx('size-5 shrink-0', info.progress ? 'text-accent' : 'text-muted')} />
        <div className="min-w-[14rem] flex-1">
          <div className="font-semibold">{t.name}</div>
          <div className="text-[0.86rem] text-muted">
            {courseTestSummary(t)} · {COURSE_TEST_LEVEL_INFO[t.setup.difficulty]?.label ?? ''} · {weeks ? weeks.join(', ') : 'every week'} · written {dateText(t.written_at)}
            {t.setup.shared ? ' · from the marketplace' : ''}
          </div>
          <div className="mt-0.5 text-[0.88rem]">
            {info.progress && (
              <span className="font-semibold text-accent">
                Part way through: {info.progress.answered} of {info.progress.of} answered
              </span>
            )}
            {info.progress && info.best && <span className="text-muted"> · </span>}
            {info.best && info.last ? (
              <span className="text-muted">
                Best {info.best.score}/{info.best.total} ({pctText(info.best.score, info.best.total)}) · last {info.last.score}/{info.last.total} on {dateText(info.last.at)} · {plural(info.goes, 'go', 'goes')}
              </span>
            ) : (
              !info.progress && <span className="text-muted">Not taken yet.</span>
            )}
          </div>
        </div>
        <Button size="sm" variant={info.progress || !info.goes ? 'primary' : 'soft'} onClick={onTake}>
          <Play className="size-4" /> {info.progress ? 'Carry on' : info.goes ? 'Take it again' : 'Take the test'}
        </Button>
        <Menu
          trigger={(o) => (
            <Button variant="ghost" size="icon" onClick={o} aria-label={`More for ${t.name}`}>
              <MoreHorizontal className="size-5" />
            </Button>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon={<Pencil className="size-4" />} onClick={() => (close(), onRename())}>
                Rename…
              </MenuItem>
              <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => (close(), onDelete())}>
                Delete…
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
      {info.goes > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-t border-line px-3 py-1.5">
          {last && last.answers.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => onReview(last.id)}>
              <BookOpen className="size-4" /> Go over your last go
            </Button>
          )}
          {info.to_revise > 0 && (
            <Button size="sm" variant="ghost" onClick={onRevise} title="The questions from this test you got wrong or guessed last time">
              <ListChecks className="size-4 text-bad" /> {info.to_revise} to revise
            </Button>
          )}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={open}>
            <History className="size-4" /> Every go <ChevronDown className={cx('size-4 transition-transform', open && 'rotate-180')} />
          </Button>
        </div>
      )}
      {open && (
        <ol className="border-t border-line px-5 py-2">
          {[...t.attempts].reverse().map((a) => {
            const wrong = a.answers.filter(isMiss).length
            const guessed = a.answers.filter((x) => x.guessed).length
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5 text-[0.9rem]">
                <span className="w-24 shrink-0 text-muted tabular">{dateText(a.at)}</span>
                <span className="font-semibold tabular">
                  {a.score}/{a.total}
                </span>
                <span className="text-muted tabular">{pctText(a.score, a.total)}</span>
                {a.answers.length > 0 && (
                  <span className="text-muted">
                    {wrong} wrong · {guessed} guessed
                  </span>
                )}
                <span className="flex-1" />
                {a.answers.length > 0 ? (
                  <Button size="sm" variant="ghost" onClick={() => onReview(a.id)}>
                    Go over
                  </Button>
                ) : (
                  <span className="text-[0.8rem] text-muted">Score only (from before goes were kept)</span>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// To revise: the questions you got wrong or guessed, and revision guides from them

function StatusPill({ status }: { status: MistakeStatus }) {
  if (status === 'wrong')
    return (
      <Pill tone="bad">
        <XCircle className="mr-1 inline size-3.5" />
        Wrong
      </Pill>
    )
  if (status === 'guessed')
    return (
      <Pill tone="warn">
        <Dices className="mr-1 inline size-3.5" />
        Guessed
      </Pill>
    )
  return (
    <Pill tone="good">
      <CheckCircle2 className="mr-1 inline size-3.5" />
      Got it since
    </Pill>
  )
}

/** What you put next to the right answer: the option and why, or your essay, the feedback, the mark scheme and a model answer. */
function AnswerCompare({ q, a }: { q: CourseTestQuestion; a: Pick<CourseTestAnswer, 'answer' | 'got' | 'of' | 'feedback'> | null }) {
  if (q.type === 'mcq') {
    const right = a ? !isMiss(a) : false
    return (
      <div className="mt-1.5 flex flex-col gap-1 text-[0.92rem]">
        {a && !right && <div className="text-bad">✗ You put: {a.answer || 'nothing (skipped)'}</div>}
        {mcqAnswers(q).map((k) => (
          <div key={k} className="text-good">
            ✓ {q.options[k]}
          </div>
        ))}
        {q.why && <Markdown className="text-[0.88rem] text-muted">{q.why}</Markdown>}
      </div>
    )
  }
  if (q.type === 'code')
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        {a && <div className="text-[0.85rem] font-semibold text-muted">{a.answer.trim() ? `${a.got}/${a.of} marks` : 'Skipped'}</div>}
        <CodeAnswerCompare q={q} answer={a?.answer ?? ''} feedback={a?.feedback} />
      </div>
    )
  if (q.type !== 'explain') return null
  return (
    <div className="mt-1.5 flex flex-col gap-1.5 text-[0.92rem]">
      {a && <div className="text-[0.85rem] font-semibold text-muted">{a.answer.trim() ? `${a.got}/${a.of} marks` : 'Skipped'}</div>}
      {a?.answer.trim() && (
        <details>
          <summary className="cursor-pointer text-muted">What you wrote</summary>
          <p className="mt-1 rounded-lg bg-surface-2 p-3 whitespace-pre-wrap">{a.answer}</p>
        </details>
      )}
      {a?.feedback.trim() && <p className="whitespace-pre-wrap text-muted">{a.feedback}</p>}
      <div className="text-[0.85rem] font-semibold text-muted">Mark scheme:</div>
      <ul className="list-disc pl-5">
        {q.points.map((p, j) => (
          <li key={j}>{p}</li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer text-muted">Model answer</summary>
        <Markdown className="mt-1">{q.model}</Markdown>
      </details>
    </div>
  )
}

function MistakeRow({ m, ticked, onTick, showTest }: { m: MistakeItem; ticked: boolean; onTick: () => void; showTest: boolean }) {
  const q = m.question
  const times = [m.wrong ? `wrong ${m.wrong}×` : '', m.guessed ? `guessed ${m.guessed}×` : ''].filter(Boolean).join(', ')
  return (
    <li className="flex gap-3 px-4 py-3">
      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" checked={ticked} onChange={onTick} aria-label="Put this question in the revision guide" />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8rem] text-muted">
          <StatusPill status={m.status} />
          <span>{q.type === 'mcq' ? (isMultiSelect(q) ? 'Select all that apply' : 'Multiple choice') : `${q.type === 'code' ? 'Coding' : 'Essay'} · ${courseTestMarks(q)} marks`}</span>
          {m.goes > 1 && (
            <span>
              · {times} in {plural(m.goes, 'go', 'goes')}
            </span>
          )}
          {showTest && <span>· {m.testName}</span>}
        </div>
        <Markdown className="font-medium">{q.q}</Markdown>
        <details className="mt-1 text-[0.92rem]">
          <summary className="cursor-pointer text-[0.86rem] text-muted">{m.status === 'guessed' ? 'The answer, and why' : 'What you put, and the answer'}</summary>
          <AnswerCompare q={q} a={m.lastMiss} />
        </details>
      </div>
    </li>
  )
}

function RevisionLog({ c, tests, log, initialTestId }: { c: CourseFull; tests: SavedCourseTest[]; log: MistakeItem[]; initialTestId: string | null }) {
  const version = useStore((s) => s.version)
  const running = useRunningJob('course_revision_guide', 'courseId', c.id)
  const [testId, setTestId] = useState(initialTestId && tests.some((t) => t.id === initialTestId) ? initialTestId : '')
  // Only tests with something on the list (and the one you came from), end-of-course first, then each week's.
  const withMisses = tests.filter((t) => t.id === testId || log.some((m) => m.testId === t.id))
  const [showFixed, setShowFixed] = useState(false)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [focus, setFocus] = useState('')
  const [guides, setGuides] = useState<RevisionGuide[]>(c.revision_guides)
  const [reading, setReading] = useState<RevisionGuide | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)

  useEffect(() => {
    api.courses
      .revisionGuides({ courseId: c.id })
      .then(setGuides)
      .catch(() => {})
  }, [c.id, version])
  // The guide you asked for is written: open it.
  const guideJob = useJob(jobId)
  useEffect(() => {
    const j = guideJob
    if (!j || j.status === 'running' || j.status === 'queued') return
    setJobId(null)
    const noteId = (j.result as { noteId?: string } | null)?.noteId
    if (j.status !== 'done' || !noteId) return
    void api.courses.revisionGuides({ courseId: c.id }).then((g) => {
      setGuides(g)
      setReading(g.find((x) => x.note_id === noteId) ?? null)
    })
  }, [guideJob, c.id])
  // A new filter starts with every question in it ticked (except ones you've since got right).
  useEffect(() => setPicked(null), [testId, showFixed])

  const scoped = testId ? log.filter((m) => m.testId === testId) : log
  const shown = showFixed ? scoped : scoped.filter((m) => m.status !== 'fixed')
  const sel = picked ?? new Set(shown.filter((m) => m.status !== 'fixed').map((m) => m.key))
  const chosen = shown.filter((m) => sel.has(m.key))
  const allTicked = shown.length > 0 && chosen.length === shown.length
  const fixedN = scoped.filter((m) => m.status === 'fixed').length
  const tick = (keys: string[], on: boolean) => {
    const next = new Set(sel)
    for (const k of keys) {
      if (on) next.add(k)
      else next.delete(k)
    }
    setPicked(next)
  }

  const write = async () => {
    try {
      const j = await api.courses.writeRevisionGuide({ courseId: c.id, keys: chosen.map((m) => m.key), testId: testId || null, instructions: focus })
      setJobId(j.id)
      if (IS_MOBILE) toast('Your computer is writing it. It shows up here once it’s synced.', 'info')
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const removeGuide = async (g: RevisionGuide) => {
    if (!(await confirmDialog('Delete this revision guide?', 'Its note goes from Notes too.', { confirmText: 'Delete', danger: true }))) return
    setGuides(await api.courses.deleteRevisionGuide({ courseId: c.id, guideId: g.id }))
  }

  const guideList = guides.length > 0 && (
    <section>
      <h2 className="mb-2 text-[1.05rem] font-semibold tracking-tight">Your revision guides</h2>
      <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {guides.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <NotebookPen className="size-4 shrink-0 text-muted" />
            <div className="min-w-[14rem] flex-1">
              <div className="truncate font-medium">{g.title}</div>
              <div className="text-[0.82rem] text-muted">
                From {plural(g.questions, 'question')}
                {g.test_id ? ` in ${tests.find((t) => t.id === g.test_id)?.name ?? 'a test since deleted'}` : ' across your tests'}
              </div>
            </div>
            <Button size="sm" variant="soft" onClick={() => setReading(g)}>
              <BookOpen className="size-4" /> Read
            </Button>
            <Button size="icon" variant="ghost" title="Delete this guide (and its note)" aria-label="Delete guide" onClick={() => void removeGuide(g)}>
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
  const viewer = <GuideViewer guide={reading} onClose={() => setReading(null)} />

  if (!log.length)
    return (
      <div className="flex flex-col gap-6 pb-10">
        <Empty icon={<ListChecks className="size-7" strokeWidth={1.6} />} title="Nothing to revise yet">
          Questions you get wrong in a test, or mark as a guess while you take it, show up here by week and topic. Then Claude can write you a revision guide on exactly those.
        </Empty>
        {guideList}
        {viewer}
      </div>
    )

  return (
    <div className="flex flex-col gap-6 pb-10">
      <section className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
        <div className="flex items-center gap-2 font-semibold">
          <NotebookPen className="size-4 text-accent" /> A revision guide on exactly these
        </div>
        <p className="mt-1 text-[0.9rem] text-muted">
          Claude goes through each question you ticked, works out what went wrong, and writes notes from your course: the idea explained properly, mix-ups side by side, a line to remember for each, and fresh questions to test yourself. It’s kept here and in Notes.
        </p>
        {running ? (
          <div className="mt-4">
            <JobLive job={running} />
            <Button className="mt-3" size="sm" variant="ghost" onClick={() => void api.jobs.cancel({ id: running.id })}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            <Input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Anything to focus on? (optional) e.g. more worked examples, keep it short" aria-label="Anything to focus on" />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" disabled={!chosen.length} onClick={() => void write()}>
                <Sparkles className="size-4" /> Write a revision guide
              </Button>
              <span className="text-[0.86rem] text-muted">
                {chosen.length
                  ? `From the ${plural(chosen.length, 'question')} ticked below${chosen.length > REVISION_GUIDE_MAX ? ` (the first ${REVISION_GUIDE_MAX})` : ''}. One AI call with the notes on their topics.`
                  : 'Tick some questions below.'}
              </span>
            </div>
          </div>
        )}
      </section>

      {guideList}

      <div className="flex flex-wrap items-center gap-3">
        {withMisses.length > 1 && (
          <Select value={testId} onChange={(e) => setTestId(e.target.value)} className="h-9 w-auto" aria-label="Which test">
            <option value="">Every test</option>
            {withMisses.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
        <div className="flex flex-wrap gap-2 text-[0.88rem]">
          <Pill tone="bad">{shown.filter((m) => m.status === 'wrong').length} wrong</Pill>
          <Pill tone="warn">{shown.filter((m) => m.status === 'guessed').length} guessed</Pill>
          <Pill>{plural(new Set(shown.map((m) => m.topic)).size, 'topic')}</Pill>
        </div>
        <span className="flex-1" />
        {fixedN > 0 && <Toggle checked={showFixed} onChange={setShowFixed} label={`Ones you’ve since got right (${fixedN})`} />}
        {shown.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setPicked(allTicked ? new Set() : new Set(shown.map((m) => m.key)))}>
            {allTicked ? 'Untick all' : 'Tick all'}
          </Button>
        )}
      </div>

      {groupMistakes(shown).map((w) => (
        <section key={`${w.weekId ?? ''}:${w.week}`}>
          <h2 className="mb-2 text-[1.05rem] font-semibold tracking-tight">{w.week || 'Other topics'}</h2>
          <div className="flex flex-col gap-4">
            {w.topics.map((t) => {
              const keys = t.items.map((m) => m.key)
              const all = keys.every((k) => sel.has(k))
              return (
                <div key={t.topic} className="overflow-hidden rounded-xl border border-line bg-surface">
                  <label className="flex cursor-pointer items-center gap-3 border-b border-line bg-surface-2/50 px-4 py-2.5">
                    <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={all} onChange={() => tick(keys, !all)} aria-label={`Tick every question on ${t.topic}`} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{t.topic}</span>
                    <span className="text-[0.82rem] text-muted">{plural(t.items.length, 'question')}</span>
                  </label>
                  <ul className="divide-y divide-line">
                    {t.items.map((m) => (
                      <MistakeRow key={m.key} m={m} ticked={sel.has(m.key)} onTick={() => tick([m.key], !sel.has(m.key))} showTest={tests.length > 1 && !testId} />
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        </section>
      ))}
      {!shown.length && <p className="text-[0.9rem] text-muted">{fixedN ? 'You’ve got every one of these right since. Turn on “Ones you’ve since got right” to see them.' : 'Nothing here.'}</p>}
      {viewer}
    </div>
  )
}

/** A revision guide, read in place (it's a note, so it can be opened in Notes too). */
function GuideViewer({ guide, onClose }: { guide: RevisionGuide | null; onClose: () => void }) {
  const go = useStore((s) => s.go)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!guide) return
    setText(null)
    api.notes
      .get({ id: guide.note_id })
      .then((n) => setText(n.content))
      .catch((e) => setText(`_${errorText(e)}_`))
  }, [guide])
  return (
    <Modal
      open={!!guide}
      onClose={onClose}
      title={guide?.title}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={() => guide && go({ name: 'notes', id: guide.note_id })}>
            <ExternalLink className="size-4" /> Open in Notes
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {text === null ? <Dots /> : <Markdown>{text}</Markdown>}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// 1. Setup

function SetupForm({
  c,
  setup,
  hasPlan,
  onChange,
  onPlan,
  onOpenPlan
}: {
  c: CourseFull
  setup: CourseTestSetup
  hasPlan: boolean
  onChange: (s: CourseTestSetup) => void
  onPlan: () => void
  onOpenPlan: () => void
}) {
  const set = (patch: Partial<CourseTestSetup>) => onChange({ ...setup, ...patch })
  const weeks = sortWeeks(c.weeks).filter((w) => w.topics.length)
  const all = !setup.weekIds.length
  const counts = courseTestCounts(setup)
  const weeksOk = weeks.length > 0 && (all || setup.weekIds.some((id) => weeks.some((w) => w.id === id)))
  const ready = (counts.mcq > 0 || counts.essay > 0 || counts.code > 0) && weeksOk
  const [exampleCount, setExampleCount] = useState(0)
  const hasExamples = exampleCount > 0 || !!setup.examples.trim() || setup.exampleFiles.length > 0

  const toggleKind = (k: CourseTestKind) => set({ kinds: setup.kinds.includes(k) ? setup.kinds.filter((x) => x !== k) : COURSE_TEST_KINDS.filter((x) => x === k || setup.kinds.includes(x)) })
  const toggleWeek = (id: string) => {
    const on = all ? weeks.map((w) => w.id) : setup.weekIds
    const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id]
    // Every week ticked is the same as "all", which also takes in weeks added later.
    set({ weekIds: next.length === weeks.length ? [] : next })
  }

  return (
    <div className="flex flex-col gap-7 pb-10">
      {hasPlan && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft/40 px-4 py-3 text-[0.9rem]">
          <span className="min-w-0 flex-1">You have a plan from before.</span>
          <Button size="sm" variant="soft" onClick={onOpenPlan}>
            Open the plan
          </Button>
        </div>
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Kinds of question</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {COURSE_TEST_KINDS.map((k) => {
            const on = setup.kinds.includes(k)
            const key = k === 'mcq' ? 'mcqCount' : k === 'code' ? 'codeCount' : 'essayCount'
            return (
              <div key={k} className={cx('flex flex-col gap-3 rounded-xl border p-4 transition-colors', on ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface')}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={on} onChange={() => toggleKind(k)} />
                  <span>
                    <span className="font-semibold">{COURSE_TEST_KIND_INFO[k].label}</span>
                    <span className="block text-[0.86rem] text-muted">{COURSE_TEST_KIND_INFO[k].about}</span>
                  </span>
                </label>
                {on && (
                  <label className="flex items-center gap-2 pl-7 text-[0.9rem]">
                    How many
                    <Input
                      type="number"
                      min={1}
                      max={COURSE_TEST_MAX[k]}
                      value={setup[key] ?? 4}
                      onChange={(e) => set({ [key]: Math.max(0, Math.min(COURSE_TEST_MAX[k], Math.round(Number(e.target.value) || 0))) })}
                      className="h-8 w-20"
                    />
                  </label>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
          Example questions
          <InfoTip label="About example questions">Past-paper or practice questions, ideally of each kind you picked. The test copies how they’re written: the wording, layout, number of options, how marks are shown. Not what they’re about: every question comes from your course. Cram mode uses the same examples.</InfoTip>
        </h2>
        <ExampleBank courseId={c.id} onCount={setExampleCount} pasteAnywhere />
      </section>

      {setup.kinds.includes('code') && (
        <section>
          <h2 className="mb-2 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
            Example coding questions
            <InfoTip label="About coding examples">Coding questions from past papers or labs. The coding questions copy how they’re set (write a function, fix a bug, trace the output, write a query), how long the code is and how marks are shown. Cram papers use them too.</InfoTip>
          </h2>
          <ExampleBank courseId={c.id} group="code" />
        </section>
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">How hard</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {COURSE_TEST_LEVELS.map((l) => (
            <label
              key={l}
              className={cx('flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors', setup.difficulty === l ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:border-ink/30')}
            >
              <input type="radio" name="course-test-level" className="mt-1 accent-[var(--accent)]" checked={setup.difficulty === l} onChange={() => set({ difficulty: l })} />
              <span>
                <span className="font-semibold">{COURSE_TEST_LEVEL_INFO[l].label}</span>
                <span className="block text-[0.86rem] text-muted">
                  {COURSE_TEST_LEVEL_INFO[l].about}
                  {l === 'examples' && !hasExamples ? ' With no examples, it’s medium.' : ''}
                </span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Weeks it covers</h2>
        {weeks.length ? (
          <div className="flex flex-wrap gap-2">
            {weeks.map((w) => {
              const on = all || setup.weekIds.includes(w.id)
              return (
                <button
                  key={w.id}
                  onClick={() => toggleWeek(w.id)}
                  className={cx('rounded-full border px-3 py-1 text-[0.88rem] font-medium transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
                  aria-pressed={on}
                >
                  {w.label}
                  <span className="ml-1.5 text-[0.78rem] opacity-70">{w.topics.length}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <p className="text-[0.9rem] text-muted">Plan some weeks first: the test is made from their topics.</p>
        )}
        {!weeksOk && weeks.length > 0 && <p className="mt-2 text-[0.85rem] text-bad">Pick at least one week.</p>}
      </section>

      <Field label="Anything else? (optional)" hint="These take priority over the usual test-writing rules.">
        <Textarea rows={2} value={setup.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="e.g. More on weeks 7–9. Essays should each link two topics. No calculation questions." />
      </Field>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button variant="primary" size="lg" disabled={!ready} onClick={onPlan}>
          <Sparkles className="size-4" /> Plan the test
        </Button>
        <span className="text-[0.86rem] text-muted">
          {ready
            ? `${[counts.mcq ? `${counts.mcq} multiple choice` : '', counts.essay ? `${counts.essay} essay${counts.essay === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')}. One quick AI call; nothing is written until you’ve checked the plan.`
            : 'Pick at least one kind of question.'}
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2. The plan, yours to change

function PlanEditor({
  c,
  setup,
  plan,
  onChange,
  onBack,
  onReplan,
  onWrite
}: {
  c: CourseFull
  setup: CourseTestSetup
  plan: CourseTestPlan
  onChange: (p: CourseTestPlan) => void
  onBack: () => void
  onReplan: () => void
  onWrite: () => void
}) {
  const topics = useMemo(() => {
    const weeks = setup.weekIds.length ? c.weeks.filter((w) => setup.weekIds.includes(w.id)) : c.weeks
    return [...new Set(sortWeeks(weeks).flatMap((w) => w.topics.map((t) => t.content?.title ?? t.plan.title)))]
  }, [c, setup.weekIds])
  const totals = planTotals(plan)
  const hasKind = (k: CourseTestKind) => plan.questions.some((q) => q.kind === k)
  const setItem = (i: number, patch: Partial<CourseTestPlanItem>) => onChange({ ...plan, questions: plan.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) })
  const move = (i: number, by: number) => {
    const qs = [...plan.questions]
    const j = i + by
    if (j < 0 || j >= qs.length) return
    ;[qs[i], qs[j]] = [qs[j], qs[i]]
    onChange({ ...plan, questions: qs })
  }
  const add = (kind: CourseTestKind) => {
    const item: CourseTestPlanItem = { kind, topic: topics[0] ?? '', focus: '', marks: kind === 'mcq' ? 1 : kind === 'code' ? 3 : 6 }
    // Multiple choice goes after the other multiple choice, coding after that; essays at the end.
    const at = kind === 'mcq' ? plan.questions.filter((q) => q.kind === 'mcq').length : kind === 'code' ? plan.questions.filter((q) => q.kind !== 'essay').length : plan.questions.length
    onChange({ ...plan, questions: [...plan.questions.slice(0, at), item, ...plan.questions.slice(at)] })
  }
  const empty = plan.questions.filter((q) => !q.focus.trim()).length
  const tooMany = totals.mcq > COURSE_TEST_MAX.mcq || totals.essay > COURSE_TEST_MAX.essay || totals.code > COURSE_TEST_MAX.code

  return (
    <div className="flex flex-col gap-6 pb-10">
      <div className="flex flex-wrap gap-2 text-[0.9rem]">
        {totals.mcq > 0 && <Pill tone="accent">{totals.mcq} multiple choice</Pill>}
        {totals.code > 0 && <Pill tone="accent">{totals.code} coding</Pill>}
        {totals.essay > 0 && (
          <Pill tone="accent">
            {totals.essay} essay{totals.essay === 1 ? '' : 's'}
          </Pill>
        )}
        <Pill>{totals.marks} marks in all</Pill>
        <Pill>{COURSE_TEST_LEVEL_INFO[setup.difficulty].label}</Pill>
      </div>

      {COURSE_TEST_KINDS.some(hasKind) && (
        <section className="grid gap-3 sm:grid-cols-2">
          {COURSE_TEST_KINDS.filter(hasKind).map((k) => (
            <Field key={k} label={`How the ${k === 'mcq' ? 'multiple-choice' : k === 'code' ? 'coding' : 'essay'} questions will be written`} className={COURSE_TEST_KINDS.filter(hasKind).length === 2 ? '' : 'sm:col-span-2'}>
              <Textarea rows={3} value={plan.style[k] ?? ''} onChange={(e) => onChange({ ...plan, style: { ...plan.style, [k]: e.target.value } })} placeholder="Exam-style." />
            </Field>
          ))}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">The questions</h2>
        <ol className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {plan.questions.map((q, i) => (
            <li key={i} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2 sm:w-[19rem] sm:shrink-0">
                <span className="w-6 shrink-0 text-right text-[0.85rem] font-semibold text-muted tabular">{i + 1}</span>
                <Select value={q.kind} onChange={(e) => setItem(i, { kind: e.target.value as CourseTestKind, marks: e.target.value === 'mcq' ? 1 : e.target.value === 'code' ? Math.min(CODE_MARKS.max, Math.max(2, q.marks)) : Math.max(2, q.marks) })} className="h-8 w-[6.5rem] text-[0.86rem]" aria-label="Kind">
                  {COURSE_TEST_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {COURSE_TEST_KIND_INFO[k].short}
                    </option>
                  ))}
                </Select>
                <Select value={q.topic} onChange={(e) => setItem(i, { topic: e.target.value })} className="h-8 min-w-0 flex-1 text-[0.86rem]" aria-label="Topic" title={q.topic}>
                  {!topics.includes(q.topic) && <option value={q.topic}>{q.topic || 'Any topic'}</option>}
                  {topics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2 pl-8 sm:pl-0">
                <Input value={q.focus} onChange={(e) => setItem(i, { focus: e.target.value })} placeholder="What it asks about" className={cx('h-8 min-w-0 flex-1 text-[0.9rem]', !q.focus.trim() && 'border-bad/60')} aria-label="What it asks" />
                {q.kind !== 'mcq' && (
                  <label className="flex shrink-0 items-center gap-1 text-[0.82rem] text-muted" title={q.kind === 'code' ? 'All of them when the code is right' : 'One mark per point in its mark scheme'}>
                    <Input
                      type="number"
                      min={1}
                      max={q.kind === 'code' ? CODE_MARKS.max : COURSE_TEST_MAX.marks}
                      value={q.marks}
                      onChange={(e) => setItem(i, { marks: Math.max(1, Math.min(q.kind === 'code' ? CODE_MARKS.max : COURSE_TEST_MAX.marks, Math.round(Number(e.target.value) || 1))) })}
                      className="h-8 w-14 text-[0.86rem]"
                      aria-label="Marks"
                    />
                    marks
                  </label>
                )}
                <Button size="icon" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" title="Move up">
                  <ArrowUp className="size-4" />
                </Button>
                <Button size="icon" variant="ghost" onClick={() => move(i, 1)} disabled={i === plan.questions.length - 1} aria-label="Move down" title="Move down">
                  <ArrowDown className="size-4" />
                </Button>
                <Button size="icon" variant="ghost" onClick={() => onChange({ ...plan, questions: plan.questions.filter((_, j) => j !== i) })} aria-label="Remove" title="Remove this question">
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </li>
          ))}
          {!plan.questions.length && <li className="px-4 py-6 text-center text-[0.9rem] text-muted">No questions. Add some, or plan it again.</li>}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => add('mcq')} disabled={totals.mcq >= COURSE_TEST_MAX.mcq}>
            <Plus className="size-4" /> Multiple choice
          </Button>
          <Button size="sm" variant="ghost" onClick={() => add('code')} disabled={totals.code >= COURSE_TEST_MAX.code}>
            <Plus className="size-4" /> Coding
          </Button>
          <Button size="sm" variant="ghost" onClick={() => add('essay')} disabled={totals.essay >= COURSE_TEST_MAX.essay}>
            <Plus className="size-4" /> Essay
          </Button>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button variant="primary" size="lg" disabled={!plan.questions.length || empty > 0 || tooMany} onClick={onWrite}>
          <Sparkles className="size-4" /> Write the test
        </Button>
        <ExamModelPick kind="course" />
        <Button variant="outline" onClick={onReplan} title="A fresh plan from your setup (your changes here go)">
          <RefreshCw className="size-4" /> Plan again
        </Button>
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" /> Change the setup
        </Button>
        <span className="text-[0.86rem] text-muted">
          {empty > 0
            ? `Say what question${empty === 1 ? '' : 's'} ${plan.questions.map((q, i) => (q.focus.trim() ? null : i + 1)).filter(Boolean).join(', ')} ${empty === 1 ? 'asks' : 'ask'} about, or remove ${empty === 1 ? 'it' : 'them'}.`
            : tooMany
              ? `At most ${COURSE_TEST_MAX.mcq} multiple choice, ${COURSE_TEST_MAX.code} coding and ${COURSE_TEST_MAX.essay} essays.`
              : 'One AI call with the course’s notes.'}
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Taking it

const emptySlot: CourseTestSlot = { answer: null, mark: null, hint: false, guessed: false }

/** A new go: multiple choice first in a new order with options shuffled, then the essays. */
const freshProgress = (test: SavedCourseTest): CourseTestProgress => ({ started_at: new Date().toISOString(), saved_at: '', order: dealOrder(test.questions), at: -1, slots: {} })

/**
 * Taking a test. Your place, answers (essays as you write them) and guesses
 * are saved a moment after each change, so you can leave and carry on later.
 * Finishing keeps the go with the test.
 */
export function TestRunner({
  c,
  test,
  onLeave,
  onSaved,
  onDone
}: {
  c: CourseFull
  test: SavedCourseTest
  onLeave: () => void
  /** The test with your place saved, when you leave. */
  onSaved: (t: SavedCourseTest) => void
  onDone: (saved: SavedCourseTest) => void
}) {
  useEffect(() => {
    useStore.setState({ testing: true })
    return () => useStore.setState({ testing: false })
  }, [])
  const [p, setP] = useState<CourseTestProgress>(() => (test.progress?.order.length ? test.progress : freshProgress(test)))
  const canRun = useCanRun()
  const [intro, setIntro] = useState(true)
  const [markingAt, setMarkingAt] = useState<number | null>(null)
  const [finishing, setFinishing] = useState(false)
  const questions = useMemo(() => p.order.map((o) => dealtQuestion(test.questions[o.i], o.options)), [test, p.order])
  const total = questions.length
  const at = intro ? -1 : p.at
  const q = at >= 0 && at < total ? questions[at] : null
  const slot: CourseTestSlot = p.slots[at] ?? emptySlot
  const answered = Object.values(p.slots).filter((s) => s.mark).length
  const resumable = !!test.progress?.order.length && (p.at > 0 || Object.values(p.slots).some((x) => x.mark || x.answer))
  const essays = test.questions.filter((x) => x.type === 'explain').length
  const info = testInfo(test)

  // Saved a moment after each change, and straight away when you leave.
  const latest = useRef(p)
  latest.current = p
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  // Changed at all this time: leaving then hands back the test with your place, even when it was already saved.
  const touched = useRef(false)
  const finished = useRef(false)
  const saveNow = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!dirty.current || finished.current) return
    dirty.current = false
    void api.courses.saveTestProgress({ testId: test.id, progress: latest.current }).catch(() => {})
  }, [test.id])
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) return void (firstRender.current = false)
    dirty.current = true
    touched.current = true
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(saveNow, 600)
  }, [p, saveNow])
  useEffect(() => () => saveNow(), [saveNow])
  /** Leave: your place is saved first, so your tests show where you got to. */
  const leave = async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (touched.current && !finished.current) {
      dirty.current = false
      try {
        onSaved(await api.courses.saveTestProgress({ testId: test.id, progress: latest.current }))
      } catch {
        /* kept on the next change */
      }
    }
    onLeave()
  }

  const patch = (i: number, s: Partial<CourseTestSlot>) => setP((cur) => ({ ...cur, slots: { ...cur.slots, [i]: { ...(cur.slots[i] ?? emptySlot), ...s } } }))
  const moveTo = (i: number) => setP((cur) => ({ ...cur, at: Math.max(0, Math.min(total, i)) }))

  const start = () => {
    setIntro(false)
    if (p.at < 0) moveTo(0)
  }
  const carryOn = () => {
    setIntro(false)
    if (p.at < 0 || p.at >= total) moveTo(Math.max(0, questions.findIndex((_, i) => !p.slots[i]?.mark)))
  }
  const startAgain = () => {
    setP({ ...freshProgress(test), at: 0 })
    setIntro(false)
  }

  const submit = async (a: CourseAnswer) => {
    if (!q || slot.mark || markingAt !== null) return
    const i = at
    if (q.type === 'code') {
      patch(i, { answer: a })
      setMarkingAt(i)
      try {
        patch(i, { mark: await markHere(q, a.type === 'code' ? a : null, canRun(q.language)) })
      } catch (e) {
        toast(errorText(e), 'bad')
      } finally {
        setMarkingAt(null)
      }
      return
    }
    if (q.type !== 'explain') return patch(i, { answer: a, mark: markCourseAnswer(q, a) })
    patch(i, { answer: a })
    setMarkingAt(i)
    try {
      const r = await api.courses.mark({ courseId: c.id, question: q, answer: a.type === 'free_answer' ? a.text : '' })
      patch(i, { mark: r.mark })
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setMarkingAt(null)
    }
  }
  const finish = async () => {
    if (finishing) return
    setFinishing(true)
    finished.current = true
    if (timer.current) clearTimeout(timer.current)
    try {
      const saved = await api.courses.finishCourseTest({ testId: test.id, progress: { ...latest.current, at: total } })
      useStore.getState().bump()
      onDone(saved)
    } catch (e) {
      finished.current = false
      setFinishing(false)
      toast(errorText(e), 'bad')
    }
  }
  const next = () => (at + 1 >= total ? void finish() : moveTo(at + 1))
  const toggleGuess = () => q && patch(at, { guessed: !slot.guessed })

  useCommands({ 'study.end': () => void leave() }, [c.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || document.querySelector('[data-modal]')) return
      if (e.key === 'Escape') return void leave()
      if ((e.key === 'g' || e.key === 'G') && q) return toggleGuess()
      if (e.key !== 'Enter') return
      e.preventDefault()
      if (at === -1) (resumable ? carryOn : start)()
      else if (q && slot.mark) next()
      else if (q && q.type === 'mcq') window.dispatchEvent(new Event(SUBMIT_EVENT))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const verdict = slot.mark?.verdict
  const marking = markingAt === at
  return (
    <div className={cx('flex min-h-full flex-col px-[clamp(16px,3vw,40px)] pb-10', IS_MOBILE ? 'pt-2' : 'pt-5')}>
      <div className={cx('mx-auto flex w-full max-w-[860px] items-center', IS_MOBILE ? 'gap-1' : 'gap-3')}>
        <Button variant="ghost" size="sm" onClick={() => void leave()} title="Leave the test: your place is saved (esc)" aria-label="Exit test" className={cx('shrink-0', IS_MOBILE && 'size-10 px-0')}>
          <X className={IS_MOBILE ? 'size-5' : 'size-4'} /> {!IS_MOBILE && 'Exit test'}
        </Button>
        <Button variant="ghost" size="icon" onClick={() => moveTo(at - 1)} disabled={at <= 0 || at >= total || marking} title="Back a question">
          <ArrowLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[0.85rem] text-muted">
            <span className="truncate font-semibold">
              {c.name} · {test.name}
            </span>
            <span className="shrink-0 tabular">{at >= total ? 'Done' : at < 0 ? `${total} questions` : `${at + 1}${IS_MOBILE ? '/' : ' of '}${total}`}</span>
          </div>
          <div className="flex gap-1">
            {questions.map((_, i) => {
              const s = p.slots[i]
              const m = s?.mark
              return (
                <div
                  key={i}
                  title={s?.guessed ? 'You marked this as a guess' : undefined}
                  className={cx(
                    'h-2 flex-1 rounded-full transition-colors duration-500',
                    m ? (m.verdict === 'correct' ? 'bg-good' : m.verdict === 'partial' ? 'bg-warn' : 'bg-bad') : i === at ? 'bg-accent' : 'bg-surface-2',
                    s?.guessed && 'opacity-50'
                  )}
                />
              )
            })}
          </div>
        </div>
      </div>

      <div className={cx('mx-auto w-full max-w-[860px] flex-1', IS_MOBILE ? 'mt-4' : 'mt-7')}>
        {at === -1 && (
          <div className="pop-in flex flex-col items-start gap-4 rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
            <Brain className="size-8 text-accent" strokeWidth={1.6} />
            <h2 className="text-[clamp(1.4rem,2.6vw,1.9rem)] leading-tight font-semibold tracking-tight">{test.name}</h2>
            <p className="text-muted">
              {courseTestSummary(test)}, across {c.name}. No notes: it’s from memory.{' '}
              {essays ? 'Multiple choice is marked as you go; Claude marks each essay against its mark scheme when you hand it in.' : 'Each one is marked as you go.'}
            </p>
            <p className="flex items-start gap-2 text-[0.92rem] text-muted">
              <Dices className="mt-0.5 size-4 shrink-0 text-warn" />
              <span>
                Not sure of an answer? Press <b className="text-ink">I’m guessing</b> (or G). Guesses go on your list to revise even when they’re right.
              </span>
            </p>
            {info.best && (
              <p className="text-[0.9rem] text-muted">
                Best so far {info.best.score}/{info.best.total} marks ({pctText(info.best.score, info.best.total)}){info.last && info.last.at !== info.best.at ? ` · last time ${info.last.score}/${info.last.total}` : ''}.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {resumable ? (
                <>
                  <Button variant="primary" size="lg" onClick={carryOn}>
                    <Play className="size-4" /> Carry on · {answered} of {total} answered <Kbd className="ml-1 border-current/30">↩</Kbd>
                  </Button>
                  <Button variant="ghost" onClick={startAgain}>
                    <RotateCcw className="size-4" /> Start again
                  </Button>
                </>
              ) : (
                <Button variant="primary" size="lg" onClick={start}>
                  Start the test <Kbd className="ml-1 border-current/30">↩</Kbd>
                </Button>
              )}
            </div>
            <p className="text-[0.82rem] text-muted">Your place is saved as you go: leave whenever you like and carry on later, here or on another device.</p>
          </div>
        )}

        {q && (
          <div key={`${p.started_at}:${at}`} className="pop-in">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Pill tone="accent">{q.type === 'mcq' ? (isMultiSelect(q) ? 'Select all that apply' : 'Multiple choice') : q.type === 'code' ? codeKindLabel(q) : 'Essay'}</Pill>
              {q.topic && <span className="truncate text-[0.85rem] text-muted">{q.topic}</span>}
              <span className="flex-1" />
              {!slot.mark && q.hint && (
                <Button size="sm" variant="ghost" onClick={() => patch(at, { hint: true })} disabled={slot.hint}>
                  <Lightbulb className="size-4" /> Hint
                </Button>
              )}
              <Button
                size="sm"
                variant={slot.guessed ? 'soft' : 'ghost'}
                className={slot.guessed ? 'text-warn' : ''}
                onClick={toggleGuess}
                aria-pressed={slot.guessed}
                title="Not sure? Mark it as a guess (G): it goes on your list to revise even if it’s right"
              >
                <Dices className="size-4" /> {slot.guessed ? 'Marked as a guess' : 'I’m guessing'}
              </Button>
            </div>
            {slot.hint && !slot.mark && (
              <div className="pop-in mb-4 flex items-start gap-2 rounded-lg bg-warn-soft px-4 py-2.5 text-[0.95rem]">
                <Lightbulb className="mt-0.5 size-4 shrink-0 text-warn" /> <span>{q.hint}</span>
              </div>
            )}
            <div
              className={cx(
                'rounded-xl border bg-surface p-[clamp(18px,3.4vw,36px)] transition-colors duration-500',
                verdict === 'correct' ? 'border-good/50' : verdict === 'partial' ? 'border-warn/50' : verdict ? 'border-bad/50' : 'border-line'
              )}
            >
              {q.type === 'code' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <Markdown className="min-w-0 flex-1 text-[clamp(1.05rem,2vw,1.25rem)] leading-snug">{q.exercise.task}</Markdown>
                    <span className="mt-1 shrink-0 rounded-md bg-surface-2 px-2 py-0.5 text-[0.85rem] font-semibold text-muted tabular">
                      {courseTestMarks(q)} mark{courseTestMarks(q) === 1 ? '' : 's'}
                    </span>
                  </div>
                  <CodeQuestionInput
                    key={`${p.started_at}:${at}`}
                    q={q}
                    showTask={false}
                    value={slot.answer?.type === 'code' ? slot.answer : null}
                    onChange={(a) => patch(at, { answer: a })}
                    canRun={canRun(q.language)}
                    disabled={!!slot.mark || marking}
                  />
                  {!slot.mark && (
                    <div>
                      <Button variant="primary" size="lg" loading={marking} onClick={() => void submit(slot.answer?.type === 'code' ? slot.answer : emptyCodeQuestionAnswer(q))}>
                        {marking ? 'Marking…' : 'Hand it in'}
                      </Button>
                    </div>
                  )}
                  {slot.mark && <CodeAnswerCompare q={q} answer={codeAnswerText(q, slot.answer?.type === 'code' ? slot.answer : null)} feedback={slot.mark.detail?.short_feedback} />}
                </div>
              ) : q.type === 'explain' && !slot.mark ? (
                <EssayAnswer
                  key={`${p.started_at}:${at}`}
                  q={q}
                  initial={slot.answer?.type === 'free_answer' ? slot.answer.text : ''}
                  marking={marking}
                  onDraft={(text) => patch(at, { answer: { type: 'free_answer', text } })}
                  onAnswer={(text) => void submit({ type: 'free_answer', text })}
                />
              ) : (
                <CourseQuestionView q={q} qid={`${test.id}:${p.started_at}:${at}`} mark={slot.mark} answer={slot.answer} onAnswer={(a) => void submit(a)} disabled={!!slot.mark} />
              )}
            </div>
            {slot.mark && (
              <div className="pop-in mt-4 flex flex-col gap-3">
                <div className={cx('flex flex-wrap items-center gap-3 rounded-xl px-5 py-4', verdict === 'correct' ? 'bg-good-soft text-good' : verdict === 'partial' ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>
                  {verdict === 'correct' ? <CheckCircle2 className="size-6" /> : <XCircle className="size-6" />}
                  <span className="text-lg font-semibold">
                    {q.type === 'explain' || q.type === 'code' ? `${marksGot(q, slot.mark)} / ${courseTestMarks(q)} marks` : verdict === 'correct' ? 'Correct!' : 'Not quite'}
                  </span>
                  {slot.guessed && verdict === 'correct' && <span className="text-[0.88rem] font-medium opacity-80">A guess, so it’s on your list to revise</span>}
                  <span className="flex-1" />
                  <Button size="sm" variant="ink" onClick={next} loading={finishing}>
                    {at + 1 === total ? 'See your score' : 'Continue'} <Kbd className="ml-1 border-current/30">↩</Kbd>
                  </Button>
                </div>
                {q.type === 'mcq' && q.why && (
                  <div className="rounded-xl border border-line bg-surface p-5">
                    <h3 className="mb-1 text-[0.78rem] font-semibold text-muted">Why</h3>
                    <Markdown>{q.why}</Markdown>
                  </div>
                )}
              </div>
            )}
            {!slot.mark && !marking && (
              <div className="mt-4 flex justify-end">
                <Button size="sm" variant="ghost" onClick={next} loading={finishing}>
                  {at + 1 === total ? 'Skip and finish' : 'Skip'}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** A roomy box for an essay answer: ↩ is a new line, ⌘/Ctrl+↩ hands it in. What you write is kept as you go. */
function EssayAnswer({
  q,
  initial,
  marking,
  onDraft,
  onAnswer
}: {
  q: Extract<CourseTestQuestion, { type: 'explain' }>
  initial: string
  marking: boolean
  onDraft: (text: string) => void
  onAnswer: (text: string) => void
}) {
  const [text, setText] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => void setTimeout(() => ref.current?.focus(), 80), [])
  const marks = courseTestMarks(q)
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  const send = () => text.trim() && !marking && onAnswer(text)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <Markdown className="min-w-0 flex-1 text-[clamp(1.15rem,2.2vw,1.45rem)] leading-snug font-semibold">{q.q}</Markdown>
        <span className="mt-1 shrink-0 rounded-md bg-surface-2 px-2 py-0.5 text-[0.85rem] font-semibold text-muted tabular" title="One mark for each point in the mark scheme">
          {marks} mark{marks === 1 ? '' : 's'}
        </span>
      </div>
      <Textarea
        ref={ref}
        rows={12}
        value={text}
        disabled={marking}
        onChange={(e) => {
          setText(e.target.value)
          onDraft(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          }
        }}
        placeholder="Write your answer as you would in the exam…"
        className="text-[1.02rem] leading-relaxed"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" size="lg" disabled={!text.trim()} loading={marking} onClick={send}>
          {marking ? 'Marking…' : 'Hand it in'}
          {!marking && <Kbd className="ml-1 border-current/30">{IS_MOBILE ? '' : '⌘↩'}</Kbd>}
        </Button>
        <span className="text-[0.85rem] text-muted tabular">
          {words} word{words === 1 ? '' : 's'}
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 4. Going over a go: the score, marks by topic, and each question with what
// you put, the answer, and whether you guessed (which you can still change).

export function AttemptReview({
  c,
  test,
  attempt,
  fresh,
  onAgain,
  onBack,
  backLabel = 'Your tests',
  onRevise,
  onChanged
}: {
  c: CourseFull
  test: SavedCourseTest
  attempt: CourseTestAttempt
  fresh: boolean
  onAgain: () => void
  onBack: () => void
  /** Where onBack goes: your tests, or back to the week. */
  backLabel?: string
  onRevise: () => void
  onChanged: (t: SavedCourseTest) => void
}) {
  const weeks = useMemo(() => logWeeks(c.weeks), [c])
  const rows = attempt.answers.flatMap((a) => (test.questions[a.i] ? [{ a, q: test.questions[a.i] }] : []))
  const toGo = rows.filter(({ a }) => isMiss(a) || a.guessed)
  const [filter, setFilter] = useState<'revise' | 'all'>(toGo.length ? 'revise' : 'all')
  const list = filter === 'revise' ? toGo : rows
  const pct = attempt.score / Math.max(1, attempt.total)
  const right = rows.filter(({ a }) => !isMiss(a)).length
  const guessed = rows.filter(({ a }) => a.guessed).length
  // Marks on each topic, weakest first, so you know what to go back over.
  const topics = useMemo(() => {
    const m = new Map<string, { got: number; of: number }>()
    for (const { a, q } of rows) {
      const k = q.topic || 'Other'
      const t = m.get(k) ?? { got: 0, of: 0 }
      t.of += a.of
      t.got += a.got
      m.set(k, t)
    }
    return [...m.entries()].sort((x, y) => x[1].got / x[1].of - y[1].got / y[1].of)
  }, [rows])

  const setGuess = async (i: number, on: boolean) => {
    try {
      onChanged(await api.courses.setGuessed({ testId: test.id, attemptId: attempt.id, i, guessed: on }))
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const guide = async () => {
    try {
      await api.courses.writeRevisionGuide({ courseId: c.id, keys: toGo.map(({ a }) => `${test.id}:${a.i}`), testId: test.id, instructions: '' })
      onRevise()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 pb-10">
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <Trophy className="size-8 text-accent" strokeWidth={1.6} />
        <h2 className="text-[2rem] leading-tight font-semibold tracking-tight">{fresh ? (pct >= 0.7 ? 'Test done. Nice.' : pct >= 0.4 ? 'Test done.' : 'Test done. Worth another go.') : 'Going over it'}</h2>
        <p className="text-muted">
          {c.name} · {test.name} · {dateText(attempt.at)}
        </p>
      </div>
      <div className="w-full rounded-xl bg-surface-2 p-4 text-center">
        <div className="text-3xl font-semibold">{pctText(attempt.score, attempt.total)}</div>
        <div className="text-[0.82rem] font-semibold text-muted">
          {attempt.score}/{attempt.total} marks · {right} right · {rows.length - right} wrong · {guessed} guessed
        </div>
      </div>

      {toGo.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-4">
          <NotebookPen className="size-5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1 text-[0.9rem]">
            <div className="font-semibold">{plural(toGo.length, 'question')} to revise</div>
            <div className="text-muted">They’re on your list to revise, by week and topic. Claude can write a revision guide on exactly these.</div>
          </div>
          <Button size="sm" variant="primary" onClick={() => void guide()}>
            <Sparkles className="size-4" /> Write a revision guide
          </Button>
          <Button size="sm" variant="ghost" onClick={onRevise}>
            <ListChecks className="size-4" /> See the list
          </Button>
        </div>
      )}

      {topics.length > 1 && (
        <div className="w-full rounded-xl border border-line bg-surface p-4">
          <h3 className="mb-2 text-[0.78rem] font-semibold text-muted">By topic (marks)</h3>
          <ul className="flex flex-col gap-1.5">
            {topics.map(([t, r]) => {
              const week = weekForTopic(t, weeks)?.label
              return (
                <li key={t} className="flex items-center gap-3 text-[0.92rem]">
                  <span className="min-w-0 flex-1 truncate">
                    {t}
                    {week && <span className="text-muted"> · {week}</span>}
                  </span>
                  <span className={cx('tabular font-semibold', r.got === r.of ? 'text-good' : r.got / r.of < 0.5 ? 'text-bad' : 'text-warn')}>
                    {r.got}/{r.of}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-[1.05rem] font-semibold tracking-tight">The questions</h3>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'revise' as const, label: `To go over · ${toGo.length}` },
            { value: 'all' as const, label: `All · ${rows.length}` }
          ]}
        />
      </div>
      <ol className="flex flex-col gap-3">
        {list.map(({ a, q }) => {
          const week = q.topic ? weekForTopic(q.topic, weeks)?.label : undefined
          const missed = isMiss(a)
          return (
            <li key={a.i} className="rounded-xl border border-line bg-surface p-4">
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[0.8rem]">
                {missed ? (
                  <Pill tone="bad">
                    <XCircle className="mr-1 inline size-3.5" />
                    {!a.answer.trim() ? 'Skipped' : q.type !== 'mcq' ? `${a.got}/${a.of} marks` : 'Wrong'}
                  </Pill>
                ) : (
                  <Pill tone="good">
                    <CheckCircle2 className="mr-1 inline size-3.5" />
                    {q.type !== 'mcq' ? `${a.got}/${a.of} marks` : 'Right'}
                  </Pill>
                )}
                {q.topic && (
                  <span className="min-w-0 truncate text-muted">
                    {q.topic}
                    {week ? ` · ${week}` : ''}
                  </span>
                )}
                <span className="flex-1" />
                <label className="flex cursor-pointer items-center gap-1.5 text-[0.84rem] text-muted" title="A guess goes on your list to revise even if it was right">
                  <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={a.guessed} onChange={(e) => void setGuess(a.i, e.target.checked)} />
                  <Dices className={cx('size-3.5', a.guessed && 'text-warn')} /> I guessed
                </label>
              </div>
              <Markdown className="font-semibold">{q.q}</Markdown>
              <AnswerCompare q={q} a={a} />
            </li>
          )
        })}
        {!list.length && <li className="py-4 text-center text-muted">Nothing to go over: every question right, and none guessed.</li>}
      </ol>

      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onAgain}>
          <RotateCcw className="size-4" /> Take it again
        </Button>
        <Button variant="ghost" onClick={onBack}>
          <History className="size-4" /> {backLabel}
        </Button>
      </div>
    </div>
  )
}
