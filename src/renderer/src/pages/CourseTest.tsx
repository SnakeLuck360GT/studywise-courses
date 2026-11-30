import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Brain,
  CheckCircle2,
  FileText,
  GraduationCap,
  Lightbulb,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  X,
  XCircle
} from 'lucide-react'
import {
  COURSE_TEST_KINDS,
  COURSE_TEST_KIND_INFO,
  COURSE_TEST_LEVELS,
  COURSE_TEST_LEVEL_INFO,
  COURSE_TEST_MAX,
  courseTestCounts,
  courseTestMarks,
  courseTestSummary,
  defaultCourseTestSetup,
  markCourseAnswer,
  planTotals,
  shuffleOptions,
  sortWeeks,
  type CourseAnswer,
  type CourseFull,
  type CourseTest,
  type CourseTestDraft,
  type CourseTestKind,
  type CourseTestPlan,
  type CourseTestPlanItem,
  type CourseTestQuestion,
  type CourseTestSetup
} from '@shared/course'
import type { Mark } from '@shared/questions'
import { useStore, toast } from '../lib/store'
import { useCommands } from '../lib/commands'
import { api, errorText } from '../lib/api'
import { confirmDialog } from '../lib/dialogs'
import { IS_MOBILE } from '../lib/platform'
import { Markdown } from '../components/Markdown'
import { Shell, PageTitle } from '../components/Shell'
import { JobLive } from '../components/JobLive'
import { Button, Dots, Field, Input, Kbd, Pill, Select, Textarea, cx } from '../components/ui'
import { CourseQuestionView } from '../learn/CourseQuestions'
import { SUBMIT_EVENT } from '../learn/Questions'
import { runningJob } from './Week'

/** Files of example questions you can upload. */
const EXAMPLE_EXT = ['.md', '.markdown', '.txt']

type View = 'auto' | 'setup' | 'plan'

/**
 * A course's end-of-course test. Set it up (multiple choice, essays or both,
 * how many, how hard, which weeks, and example questions to copy the style
 * of), Claude plans it, you change the plan, then it's written and you take it.
 */
export function CourseTestPage({ courseId }: { courseId: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const jobs = useStore((s) => s.jobs)
  const [c, setC] = useState<CourseFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>('auto')
  const [draft, setDraft] = useState<CourseTestDraft | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const planning = runningJob(jobs, 'course_test_plan', 'courseId', courseId)
  const writing = runningJob(jobs, 'course_test', 'courseId', courseId)

  useEffect(() => {
    api.courses
      .get({ id: courseId })
      .then((course) => {
        setC(course)
        setDraft((cur) => {
          const saved = course.test_draft
          // First load: what you had set up, or the last test's setup, or the defaults.
          if (!cur) return { setup: { ...defaultCourseTestSetup(), ...(saved?.setup ?? course.test?.setup ?? {}) }, plan: saved?.plan ?? null }
          // A new plan came in (planning finished): show it.
          if (saved?.plan && saved.plan.planned_at !== cur.plan?.planned_at) return { ...cur, plan: saved.plan }
          return cur
        })
      })
      .catch((e) => setError(errorText(e)))
  }, [courseId, version])

  const leave = () => go({ name: 'course', id: courseId })
  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), [])

  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c || !draft) return null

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
      setView('plan')
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const write = async () => {
    if (!draft.plan) return
    flush()
    if (c.test && !(await confirmDialog('Write a new test?', 'It takes the place of the test you have, and its scores go.', { confirmText: 'Write it' }))) return
    try {
      await api.courses.writeCourseTest({ courseId, draft })
      setView('auto')
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const remove = async () => {
    if (!(await confirmDialog('Delete this test?', 'Its questions and scores go. Your setup and plan stay, so you can write it again.', { confirmText: 'Delete', danger: true }))) return
    await api.courses.deleteCourseTest({ courseId })
    useStore.getState().bump()
    setView('auto')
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

  if (planning || writing) {
    const job = (planning ?? writing)!
    return (
      <Shell>
        {header('End-of-course test')}
        <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <GraduationCap className="size-4 text-accent" /> {planning ? 'Planning the test' : 'Writing the test'} <Dots />
          </div>
          <p className="mt-1 text-[0.9rem] text-muted">
            {planning
              ? 'Claude is reading your examples and the course’s topics, and working out what each question will test. You can change the plan before anything is written.'
              : 'Claude is writing each question to the plan, from the course’s notes. You can leave this page; it keeps going.'}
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

  const shown: Exclude<View, 'auto'> | 'test' = view !== 'auto' ? (view === 'plan' && !draft.plan ? 'setup' : view) : c.test ? 'test' : draft.plan ? 'plan' : 'setup'

  if (shown === 'test' && c.test)
    return <TestRunner key={c.test.written_at} c={c} test={c.test} onLeave={leave} onNew={() => setView('setup')} onDelete={() => void remove()} />

  if (IS_MOBILE)
    return (
      <Shell>
        {header('End-of-course test')}
        <p className="rounded-xl border border-dashed border-line px-5 py-6 text-center text-[0.92rem] text-muted">Set up and write the end-of-course test in Studywise on your computer. Once it’s written, you can take it here.</p>
      </Shell>
    )

  if (shown === 'plan' && draft.plan)
    return (
      <Shell>
        {header('Check the plan', 'Nothing’s written yet. Change anything you like: what each question tests, its kind, its marks, or how they’re worded. Then write the test.')}
        <PlanEditor
          c={c}
          setup={draft.setup}
          plan={draft.plan}
          onChange={(p) => edit((d) => ({ ...d, plan: p }))}
          onBack={() => setView('setup')}
          onReplan={() => void plan()}
          onWrite={() => void write()}
        />
      </Shell>
    )

  return (
    <Shell>
      {header('End-of-course test', 'Multiple choice, essays or both, across the course. Give example questions and the test copies how they’re written. Claude plans it first, so you can change it before it’s written.')}
      <SetupForm
        c={c}
        setup={draft.setup}
        hasPlan={!!draft.plan}
        hasTest={!!c.test}
        onChange={(s) => edit((d) => ({ ...d, setup: s }))}
        onPlan={() => void plan()}
        onOpenPlan={() => setView('plan')}
        onOpenTest={() => setView('auto')}
      />
    </Shell>
  )
}

// ---------------------------------------------------------------------------
// 1. Setup

function SetupForm({
  c,
  setup,
  hasPlan,
  hasTest,
  onChange,
  onPlan,
  onOpenPlan,
  onOpenTest
}: {
  c: CourseFull
  setup: CourseTestSetup
  hasPlan: boolean
  hasTest: boolean
  onChange: (s: CourseTestSetup) => void
  onPlan: () => void
  onOpenPlan: () => void
  onOpenTest: () => void
}) {
  const set = (patch: Partial<CourseTestSetup>) => onChange({ ...setup, ...patch })
  const weeks = sortWeeks(c.weeks).filter((w) => w.topics.length)
  const all = !setup.weekIds.length
  const counts = courseTestCounts(setup)
  const weeksOk = weeks.length > 0 && (all || setup.weekIds.some((id) => weeks.some((w) => w.id === id)))
  const ready = (counts.mcq > 0 || counts.essay > 0) && weeksOk
  const hasExamples = !!setup.examples.trim() || setup.exampleFiles.length > 0

  const toggleKind = (k: CourseTestKind) => set({ kinds: setup.kinds.includes(k) ? setup.kinds.filter((x) => x !== k) : COURSE_TEST_KINDS.filter((x) => x === k || setup.kinds.includes(x)) })
  const toggleWeek = (id: string) => {
    const on = all ? weeks.map((w) => w.id) : setup.weekIds
    const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id]
    // Every week ticked is the same as "all", which also takes in weeks added later.
    set({ weekIds: next.length === weeks.length ? [] : next })
  }

  return (
    <div className="flex flex-col gap-7 pb-10">
      {(hasPlan || hasTest) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-[0.9rem]">
          <span className="min-w-0 flex-1 text-muted">{hasTest ? 'You have a test already. Planning a new one doesn’t change it until you write the new one.' : 'You have a plan from before.'}</span>
          {hasPlan && (
            <Button size="sm" variant="ghost" onClick={onOpenPlan}>
              Open the plan
            </Button>
          )}
          {hasTest && (
            <Button size="sm" variant="soft" onClick={onOpenTest}>
              Back to the test
            </Button>
          )}
        </div>
      )}

      <section>
        <h2 className="mb-3 text-[1.05rem] font-semibold tracking-tight">Kinds of question</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {COURSE_TEST_KINDS.map((k) => {
            const on = setup.kinds.includes(k)
            const key = k === 'mcq' ? 'mcqCount' : 'essayCount'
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
                      value={setup[key]}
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
        <h2 className="mb-1 text-[1.05rem] font-semibold tracking-tight">Example questions</h2>
        <p className="mb-3 text-[0.88rem] text-muted">
          Past-paper or practice questions, ideally of each kind you picked. The test copies how they’re written: the wording, layout, number of options, how marks are shown. Not what they’re about: every question comes from your course.
        </p>
        <ExamplesInput setup={setup} onChange={onChange} />
      </section>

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

/** Example questions: type or paste them, or upload .md files (or drop them on the box). */
function ExamplesInput({ setup, onChange }: { setup: CourseTestSetup; onChange: (s: CourseTestSetup) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const addFiles = async (list: FileList | File[]) => {
    const files = [...list]
    const ok = files.filter((f) => EXAMPLE_EXT.some((x) => f.name.toLowerCase().endsWith(x)))
    if (ok.length < files.length) toast('Only Markdown (.md) or text files can be used for examples.', 'bad')
    if (!ok.length) return
    const read = await Promise.all(ok.map(async (f) => ({ name: f.name, text: await f.text() })))
    const kept = setup.exampleFiles.filter((f) => !read.some((r) => r.name === f.name))
    onChange({ ...setup, exampleFiles: [...kept, ...read.filter((r) => r.text.trim())].slice(0, 30) })
  }
  return (
    <div
      className={cx('flex flex-col gap-3 rounded-xl border-2 border-dashed p-3 transition-colors', over ? 'border-accent bg-accent-soft/30' : 'border-transparent')}
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === 'file')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setOver(false)
        void addFiles(e.dataTransfer.files)
      }}
    >
      <Textarea
        rows={8}
        value={setup.examples}
        onChange={(e) => onChange({ ...setup, examples: e.target.value })}
        placeholder={'Paste example questions here, e.g.\n\n1. Which of the following best describes the work function?\n   A. … B. … C. … D. …\n\n2. Explain why increasing the intensity of light below the threshold frequency does not release electrons. [4 marks]'}
        className="font-mono text-[0.88rem]"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" /> Upload .md files
        </Button>
        <span className="text-[0.82rem] text-muted">or drop them here</span>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={EXAMPLE_EXT.join(',')}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {setup.exampleFiles.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {setup.exampleFiles.map((f) => (
            <li key={f.name} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface py-1 pr-1 pl-2.5 text-[0.86rem]">
              <FileText className="size-3.5 text-muted" />
              <span className="max-w-[16rem] truncate font-medium">{f.name}</span>
              <span className="text-[0.78rem] text-muted">{f.text.length.toLocaleString()} chars</span>
              <button
                className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-bad"
                onClick={() => onChange({ ...setup, exampleFiles: setup.exampleFiles.filter((x) => x.name !== f.name) })}
                aria-label={`Remove ${f.name}`}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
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
    const item: CourseTestPlanItem = { kind, topic: topics[0] ?? '', focus: '', marks: kind === 'mcq' ? 1 : 6 }
    // Multiple choice goes after the other multiple choice; essays at the end.
    const at = kind === 'mcq' ? plan.questions.filter((q) => q.kind === 'mcq').length : plan.questions.length
    onChange({ ...plan, questions: [...plan.questions.slice(0, at), item, ...plan.questions.slice(at)] })
  }
  const empty = plan.questions.filter((q) => !q.focus.trim()).length
  const tooMany = totals.mcq > COURSE_TEST_MAX.mcq || totals.essay > COURSE_TEST_MAX.essay

  return (
    <div className="flex flex-col gap-6 pb-10">
      <div className="flex flex-wrap gap-2 text-[0.9rem]">
        {totals.mcq > 0 && <Pill tone="accent">{totals.mcq} multiple choice</Pill>}
        {totals.essay > 0 && (
          <Pill tone="accent">
            {totals.essay} essay{totals.essay === 1 ? '' : 's'}
          </Pill>
        )}
        <Pill>{totals.marks} marks in all</Pill>
        <Pill>{COURSE_TEST_LEVEL_INFO[setup.difficulty].label}</Pill>
      </div>

      {(hasKind('mcq') || hasKind('essay')) && (
        <section className="grid gap-3 sm:grid-cols-2">
          {COURSE_TEST_KINDS.filter(hasKind).map((k) => (
            <Field key={k} label={`How the ${k === 'mcq' ? 'multiple-choice' : 'essay'} questions will be written`} className={hasKind('mcq') && hasKind('essay') ? '' : 'sm:col-span-2'}>
              <Textarea rows={3} value={plan.style[k]} onChange={(e) => onChange({ ...plan, style: { ...plan.style, [k]: e.target.value } })} placeholder="Exam-style." />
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
                <Select value={q.kind} onChange={(e) => setItem(i, { kind: e.target.value as CourseTestKind, marks: e.target.value === 'mcq' ? 1 : Math.max(2, q.marks) })} className="h-8 w-[6.5rem] text-[0.86rem]" aria-label="Kind">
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
                {q.kind === 'essay' && (
                  <label className="flex shrink-0 items-center gap-1 text-[0.82rem] text-muted" title="One mark per point in its mark scheme">
                    <Input
                      type="number"
                      min={1}
                      max={COURSE_TEST_MAX.marks}
                      value={q.marks}
                      onChange={(e) => setItem(i, { marks: Math.max(1, Math.min(COURSE_TEST_MAX.marks, Math.round(Number(e.target.value) || 1))) })}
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
          <Button size="sm" variant="ghost" onClick={() => add('essay')} disabled={totals.essay >= COURSE_TEST_MAX.essay}>
            <Plus className="size-4" /> Essay
          </Button>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button variant="primary" size="lg" disabled={!plan.questions.length || empty > 0 || tooMany} onClick={onWrite}>
          <Sparkles className="size-4" /> Write the test
        </Button>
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
              ? `At most ${COURSE_TEST_MAX.mcq} multiple choice and ${COURSE_TEST_MAX.essay} essays.`
              : 'One AI call with the course’s notes.'}
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Taking it

interface Slot {
  answer: CourseAnswer | null
  mark: Mark | null
  hint: boolean
  marking?: boolean
}

/** Multiple choice first in a new order, options shuffled, then the essays in order, every time you take it. */
function deal(questions: CourseTestQuestion[]): CourseTestQuestion[] {
  const mcqs = questions.flatMap((q) => (q.type === 'mcq' ? [{ ...q, ...shuffleOptions(q.options, q.answer) }] : []))
  for (let i = mcqs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[mcqs[i], mcqs[j]] = [mcqs[j], mcqs[i]]
  }
  return [...mcqs, ...questions.filter((q) => q.type === 'explain')]
}

/** Marks a question got: 1 for a right multiple choice, the marks awarded for an essay. */
function marksGot(q: CourseTestQuestion, m: Mark | null | undefined): number {
  if (!m) return 0
  if (q.type === 'explain') return m.detail?.marks?.got ?? Math.round((m.score / 10) * courseTestMarks(q))
  return m.verdict === 'correct' ? 1 : 0
}

const pctText = (score: number, total: number) => `${Math.round((score / Math.max(1, total)) * 100)}%`

function TestRunner({ c, test, onLeave, onNew, onDelete }: { c: CourseFull; test: CourseTest; onLeave: () => void; onNew: () => void; onDelete: () => void }) {
  const [run, setRun] = useState(0)
  const [at, setAt] = useState(-1) // -1: the intro; questions.length: the summary
  const [slots, setSlots] = useState<Record<number, Slot>>({})
  const questions = useMemo(() => deal(test.questions), [test, run])
  const total = questions.length
  const outOf = questions.reduce((n, q) => n + courseTestMarks(q), 0)
  const q = at >= 0 && at < total ? questions[at] : null
  const slot: Slot = slots[at] ?? { answer: null, mark: null, hint: false }
  const score = questions.reduce((n, x, i) => n + marksGot(x, slots[i]?.mark), 0)
  const essays = test.questions.filter((x) => x.type === 'explain').length

  const patch = (i: number, p: Partial<Slot>) => setSlots((cur) => ({ ...cur, [i]: { ...(cur[i] ?? { answer: null, mark: null, hint: false }), ...p } }))
  const submit = async (a: CourseAnswer) => {
    if (!q || slot.mark || slot.marking) return
    const i = at
    if (q.type !== 'explain') return patch(i, { answer: a, mark: markCourseAnswer(q, a) })
    patch(i, { answer: a, marking: true })
    try {
      const r = await api.courses.mark({ courseId: c.id, question: q, answer: a.type === 'free_answer' ? a.text : '' })
      patch(i, { mark: r.mark, marking: false })
    } catch (e) {
      patch(i, { marking: false, answer: null })
      toast(errorText(e), 'bad')
    }
  }
  const next = () => {
    if (at + 1 === total) {
      // The last question: save the score before the summary shows it.
      void api.courses
        .courseTestScore({ courseId: c.id, score, total: Math.max(1, outOf) })
        .then(() => useStore.getState().bump())
        .catch(() => {})
    }
    setAt((i) => Math.min(total, i + 1))
  }
  const again = () => {
    setSlots({})
    setAt(0)
    setRun((r) => r + 1)
  }

  useCommands({ 'study.end': onLeave }, [c.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || document.querySelector('[data-modal]')) return
      if (e.key === 'Escape') return onLeave()
      if (e.key !== 'Enter') return
      e.preventDefault()
      if (at === -1) setAt(0)
      else if (q && slot.mark) next()
      else if (q && q.type === 'mcq') window.dispatchEvent(new Event(SUBMIT_EVENT))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const verdict = slot.mark?.verdict
  return (
    <div className={cx('flex min-h-full flex-col px-[clamp(16px,3vw,40px)] pb-10', IS_MOBILE ? 'pt-2' : 'pt-5')}>
      <div className={cx('mx-auto flex w-full max-w-[860px] items-center', IS_MOBILE ? 'gap-1' : 'gap-3')}>
        <Button variant="ghost" size="sm" onClick={onLeave} title="Leave the test (esc)" aria-label="Exit test" className={cx('shrink-0', IS_MOBILE && 'size-10 px-0')}>
          <X className={IS_MOBILE ? 'size-5' : 'size-4'} /> {!IS_MOBILE && 'Exit test'}
        </Button>
        <Button variant="ghost" size="icon" onClick={() => setAt((i) => Math.max(-1, i - 1))} disabled={at <= 0 || at >= total || !!slot.marking} title="Back a question">
          <ArrowLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[0.85rem] text-muted">
            <span className="truncate font-semibold">{c.name} · end-of-course test</span>
            <span className="shrink-0 tabular">{at >= total ? 'Done' : at < 0 ? `${total} questions` : `${at + 1}${IS_MOBILE ? '/' : ' of '}${total}`}</span>
          </div>
          <div className="flex gap-1">
            {questions.map((_, i) => {
              const m = slots[i]?.mark
              return (
                <div
                  key={i}
                  className={cx(
                    'h-2 flex-1 rounded-full transition-colors duration-500',
                    m ? (m.verdict === 'correct' ? 'bg-good' : m.verdict === 'partial' ? 'bg-warn' : 'bg-bad') : i === at ? 'bg-accent' : 'bg-surface-2'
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
            <h2 className="text-[clamp(1.4rem,2.6vw,1.9rem)] leading-tight font-semibold tracking-tight">End-of-course test</h2>
            <p className="text-muted">
              {courseTestSummary(test)}, across {c.name}. No notes: it’s from memory.{' '}
              {essays ? 'Multiple choice is marked as you go; Claude marks each essay against its mark scheme when you hand it in.' : 'Each one is marked as you go.'}
            </p>
            {test.best && (
              <p className="text-[0.9rem] text-muted">
                Best so far {test.best.score}/{test.best.total} marks ({pctText(test.best.score, test.best.total)}){test.last && test.last.at !== test.best.at ? ` · last time ${test.last.score}/${test.last.total}` : ''}.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="lg" onClick={() => setAt(0)}>
                Start the test <Kbd className="ml-1 border-current/30">↩</Kbd>
              </Button>
              {!IS_MOBILE && (
                <Button variant="ghost" onClick={onNew}>
                  <RefreshCw className="size-4" /> Make a new test
                </Button>
              )}
              <Button variant="ghost" onClick={onDelete}>
                <Trash2 className="size-4" /> Delete
              </Button>
            </div>
          </div>
        )}

        {q && (
          <div key={`${run}:${at}`} className="pop-in">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Pill tone="accent">{q.type === 'mcq' ? 'Multiple choice' : 'Essay'}</Pill>
              {q.topic && <span className="truncate text-[0.85rem] text-muted">{q.topic}</span>}
              <span className="flex-1" />
              {!slot.mark && q.hint && (
                <Button size="sm" variant="ghost" onClick={() => patch(at, { hint: true })} disabled={slot.hint}>
                  <Lightbulb className="size-4" /> Hint
                </Button>
              )}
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
              {q.type === 'explain' && !slot.mark ? (
                <EssayAnswer key={`${run}:${at}`} q={q} marking={!!slot.marking} onAnswer={(text) => void submit({ type: 'free_answer', text })} />
              ) : (
                <CourseQuestionView q={q} qid={`${c.id}:${run}:${at}`} mark={slot.mark} answer={slot.answer} onAnswer={(a) => void submit(a)} disabled={!!slot.mark} />
              )}
            </div>
            {slot.mark && (
              <div className="pop-in mt-4 flex flex-col gap-3">
                <div className={cx('flex flex-wrap items-center gap-3 rounded-xl px-5 py-4', verdict === 'correct' ? 'bg-good-soft text-good' : verdict === 'partial' ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>
                  {verdict === 'correct' ? <CheckCircle2 className="size-6" /> : <XCircle className="size-6" />}
                  <span className="text-lg font-semibold">
                    {q.type === 'explain' ? `${marksGot(q, slot.mark)} / ${courseTestMarks(q)} marks` : verdict === 'correct' ? 'Correct!' : 'Not quite'}
                  </span>
                  <span className="flex-1" />
                  <Button size="sm" variant="ink" onClick={next}>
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
            {!slot.mark && !slot.marking && (
              <div className="mt-4 flex justify-end">
                <Button size="sm" variant="ghost" onClick={next}>
                  Skip
                </Button>
              </div>
            )}
          </div>
        )}

        {at >= total && total > 0 && <Summary questions={questions} slots={slots} score={score} outOf={outOf} name={c.name} onAgain={again} onLeave={onLeave} onNew={IS_MOBILE ? null : onNew} />}
      </div>
    </div>
  )
}

/** A roomy box for an essay answer: ↩ is a new line, ⌘/Ctrl+↩ hands it in. */
function EssayAnswer({ q, marking, onAnswer }: { q: Extract<CourseTestQuestion, { type: 'explain' }>; marking: boolean; onAnswer: (text: string) => void }) {
  const [text, setText] = useState('')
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
        onChange={(e) => setText(e.target.value)}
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

function Summary({
  questions,
  slots,
  score,
  outOf,
  name,
  onAgain,
  onLeave,
  onNew
}: {
  questions: CourseTestQuestion[]
  slots: Record<number, Slot>
  score: number
  outOf: number
  name: string
  onAgain: () => void
  onLeave: () => void
  onNew: (() => void) | null
}) {
  const pct = score / Math.max(1, outOf)
  // Marks on each topic, weakest first, so you know what to go back over.
  const topics = useMemo(() => {
    const m = new Map<string, { got: number; of: number }>()
    questions.forEach((q, i) => {
      const k = q.topic || 'Other'
      const t = m.get(k) ?? { got: 0, of: 0 }
      t.of += courseTestMarks(q)
      t.got += marksGot(q, slots[i]?.mark)
      m.set(k, t)
    })
    return [...m.entries()].sort((a, b) => a[1].got / a[1].of - b[1].got / b[1].of)
  }, [questions, slots])
  const missed = questions.map((q, i) => ({ q, s: slots[i] })).filter((x) => marksGot(x.q, x.s?.mark) < courseTestMarks(x.q))
  return (
    <div className="pop-in mx-auto flex w-full max-w-2xl flex-col items-center gap-5 pt-6 text-center">
      <Trophy className="size-8 text-accent" strokeWidth={1.6} />
      <div>
        <h2 className="text-[2rem] leading-tight font-semibold tracking-tight">{pct >= 0.7 ? 'Test done. Nice.' : pct >= 0.4 ? 'Test done.' : 'Test done. Worth another go.'}</h2>
        <p className="text-muted">{name} · end-of-course test</p>
      </div>
      <div className="w-full rounded-xl bg-surface-2 p-4">
        <div className="text-3xl font-semibold">{pctText(score, outOf)}</div>
        <div className="text-[0.82rem] font-semibold text-muted">
          {score}/{outOf} marks
        </div>
      </div>
      {topics.length > 1 && (
        <div className="w-full rounded-xl border border-line bg-surface p-4 text-left">
          <h3 className="mb-2 text-[0.78rem] font-semibold text-muted">By topic (marks)</h3>
          <ul className="flex flex-col gap-1.5">
            {topics.map(([t, r]) => (
              <li key={t} className="flex items-center gap-3 text-[0.92rem]">
                <span className="min-w-0 flex-1 truncate">{t}</span>
                <span className={cx('tabular font-semibold', r.got === r.of ? 'text-good' : r.got / r.of < 0.5 ? 'text-bad' : 'text-warn')}>
                  {r.got}/{r.of}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {missed.length > 0 && (
        <details className="w-full rounded-xl border border-line bg-surface p-4 text-left">
          <summary className="cursor-pointer text-[0.92rem] font-semibold">
            {missed.length} question{missed.length === 1 ? '' : 's'} to go over
          </summary>
          <ol className="mt-3 flex flex-col gap-4">
            {missed.map(({ q, s }, i) => (
              <li key={i} className="flex flex-col gap-1">
                <Markdown className="font-semibold">{q.q}</Markdown>
                {q.type === 'mcq' ? (
                  <>
                    <div className="text-[0.92rem] text-good">✓ {q.options[q.answer]}</div>
                    {q.why && <Markdown className="text-[0.88rem] text-muted">{q.why}</Markdown>}
                  </>
                ) : (
                  <>
                    <div className="text-[0.88rem] font-semibold text-muted">
                      {s?.mark ? `${marksGot(q, s.mark)}/${courseTestMarks(q)} marks` : 'Skipped'} · mark scheme:
                    </div>
                    <ul className="list-disc pl-5 text-[0.9rem]">
                      {q.points.map((p, j) => (
                        <li key={j}>{p}</li>
                      ))}
                    </ul>
                    <details className="text-[0.9rem]">
                      <summary className="cursor-pointer text-muted">Model answer</summary>
                      <Markdown className="mt-1">{q.model}</Markdown>
                    </details>
                  </>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onAgain}>
          <RotateCcw className="size-4" /> Take it again
        </Button>
        {onNew && (
          <Button variant="outline" onClick={onNew}>
            <RefreshCw className="size-4" /> Make a new test
          </Button>
        )}
        <Button variant="ghost" onClick={onLeave}>
          <GraduationCap className="size-4" /> Back to the course
        </Button>
      </div>
    </div>
  )
}
