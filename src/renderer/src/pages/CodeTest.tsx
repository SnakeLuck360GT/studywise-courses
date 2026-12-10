import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, CodeXml, Download, Flag, Loader2, Play, RotateCcw, Trophy, XCircle } from 'lucide-react'
import type { CourseFull } from '@shared/course'
import { CODE_ADDONS, addonFor, type CodeAddonId, type RunResult } from '@shared/codeAddons'
import { programFor, variantCount } from '@shared/codeMark'
import {
  CODE_TESTS_SETTING,
  CODE_TEST_KINDS,
  CODE_TEST_SIZES,
  CODE_TEST_TIMES,
  addonsFor,
  blankAnswer,
  cleanCodeTests,
  codeSources,
  markCodeAnswer,
  pickCodeQuestions,
  unanswered,
  type CodeAnswer,
  type CodeMarked,
  type CodeSource,
  type CodeTestGo,
  type CodeTestKind
} from '@shared/codeTest'
import { EXERCISE_INFO, isCodeExercise } from '@shared/walkthrough'
import { api, errorText } from '../lib/api'
import { useStore, toast } from '../lib/store'
import { IS_SITE } from '../lib/platform'
import { installAddon, loadCodeAddons, useCodeAddons } from '../components/CodeAddons'
import { CodeEditor } from '../components/CodeEditor'
import { Markdown } from '../components/Markdown'
import { Shell, PageTitle } from '../components/Shell'
import { Button, Card, Empty, Pill, ProgressBar, Segmented, Textarea, cx } from '../components/ui'
import { ExampleData, FillBlanks, OutputBox, RanBox } from './Walkthrough'

// A coding test: questions from the course's walkthroughs, against the clock,
// with no hints or answers until it's marked. See @shared/codeTest.

type Phase = 'setup' | 'taking' | 'marking' | 'done'

interface Setup {
  weekIds: string[]
  kinds: CodeTestKind[]
  count: number
  minutes: number
}

/** A go in progress, kept on this device so leaving the page (or the app) doesn't lose it. */
interface Saved {
  keys: string[]
  variants: number[]
  answers: CodeAnswer[]
  at: number
  started: number
  minutes: number
}
const savedKey = (courseId: string) => `studywise.codeTest.${courseId}`
const setupKey = 'studywise.codeTestSetup'

function loadSetup(): Partial<Setup> {
  try {
    return JSON.parse(localStorage.getItem(setupKey) ?? '{}') as Partial<Setup>
  } catch {
    return {}
  }
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`

export function CodeTestPage({ courseId }: { courseId: string }) {
  const go = useStore((s) => s.go)
  const [course, setCourse] = useState<CourseFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('setup')
  const [setup, setSetup] = useState<Setup>(() => {
    const s = loadSetup()
    return { weekIds: [], kinds: s.kinds?.length ? s.kinds.filter((k) => CODE_TEST_KINDS.includes(k)) : ['write', 'fix', 'fill', 'predict'], count: s.count ?? 10, minutes: s.minutes ?? 20 }
  })
  const [questions, setQuestions] = useState<CodeSource[]>([])
  const [variants, setVariants] = useState<number[]>([])
  const [answers, setAnswers] = useState<CodeAnswer[]>([])
  const [at, setAt] = useState(0)
  const [started, setStarted] = useState(0)
  const [minutes, setMinutes] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [marks, setMarks] = useState<CodeMarked[]>([])
  const [marked, setMarked] = useState(0)
  const [took, setTook] = useState(0)
  const [ranNow, setRanNow] = useState<Record<number, RunResult | null>>({})
  const [running, setRunning] = useState(false)
  const states = useCodeAddons((s) => s.states)
  const busy = useCodeAddons((s) => s.busy)

  useEffect(() => {
    void loadCodeAddons()
    api.courses
      .get({ id: courseId })
      .then(setCourse)
      .catch((e) => setError(errorText(e)))
  }, [courseId])

  const sources = useMemo(() => (course ? codeSources(course.weeks) : []), [course])
  const weeks = useMemo(() => (course ? course.weeks.filter((w) => sources.some((s) => s.weekId === w.id)) : []), [course, sources])
  const installed = (id: CodeAddonId) => !!states?.find((s) => s.id === id)?.installed
  const canRun = (s: Pick<CodeSource, 'walk'>) => {
    const a = addonFor(s.walk.language)
    return !!a && installed(a)
  }

  // Carry on a go you left part way through.
  useEffect(() => {
    if (!sources.length || phase !== 'setup') return
    try {
      const raw = localStorage.getItem(savedKey(courseId))
      if (!raw) return
      const s = JSON.parse(raw) as Saved
      const qs = s.keys.map((k) => sources.find((x) => x.key === k))
      if (qs.some((q) => !q)) return localStorage.removeItem(savedKey(courseId))
      setQuestions(qs as CodeSource[])
      setVariants(s.variants)
      setAnswers(s.answers)
      setAt(Math.min(s.at, qs.length - 1))
      setStarted(s.started)
      setMinutes(s.minutes)
      setPhase('taking')
    } catch {
      localStorage.removeItem(savedKey(courseId))
    }
  }, [sources])

  useEffect(() => {
    if (phase !== 'taking') return
    const saved: Saved = { keys: questions.map((q) => q.key), variants, answers, at, started, minutes }
    localStorage.setItem(savedKey(courseId), JSON.stringify(saved))
  }, [phase, questions, variants, answers, at])

  // The clock.
  useEffect(() => {
    if (phase !== 'taking') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [phase])
  const elapsed = Math.floor((now - started) / 1000)
  const left = minutes ? minutes * 60 - elapsed : null
  const finishing = useRef(false)
  useEffect(() => {
    if (phase === 'taking' && left !== null && left <= 0 && !finishing.current) {
      toast('Time’s up. Marking your answers…')
      void finish()
    }
  }, [left, phase])

  const pool = sources.filter((s) => (!setup.weekIds.length || setup.weekIds.includes(s.weekId)) && setup.kinds.includes(s.exercise.kind))
  const needs = addonsFor(setup.weekIds.length ? sources.filter((s) => setup.weekIds.includes(s.weekId)) : sources)
  const missing = needs.filter((a) => !installed(a))

  const start = () => {
    const qs = pickCodeQuestions(sources, setup)
    if (!qs.length) return toast('No questions of those kinds in the weeks picked.', 'bad')
    localStorage.setItem(setupKey, JSON.stringify({ kinds: setup.kinds, count: setup.count, minutes: setup.minutes }))
    setQuestions(qs)
    setVariants(qs.map((q) => (canRun(q) ? Math.floor(Math.random() * variantCount(q.walk, q.exercise)) : 0)))
    setAnswers(qs.map((q) => blankAnswer(q.exercise)))
    setAt(0)
    setRanNow({})
    setStarted(Date.now())
    setNow(Date.now())
    setMinutes(setup.minutes)
    finishing.current = false
    setPhase('taking')
  }

  const finish = async () => {
    if (finishing.current) return
    finishing.current = true
    setPhase('marking')
    setMarked(0)
    const seconds = Math.round((Date.now() - started) / 1000)
    setTook(seconds)
    const out: CodeMarked[] = []
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      out.push(await markCodeAnswer(q, answers[i], canRun(q) ? (r) => api.code.run(r) : null, variants[i]))
      setMarked(i + 1)
    }
    setMarks(out)
    localStorage.removeItem(savedKey(courseId))
    const score = out.filter((m) => m.check.ok).length
    const go: CodeTestGo = {
      id: `ct-${Date.now().toString(36)}`,
      at: new Date().toISOString(),
      score,
      total: questions.length,
      seconds,
      minutes,
      ran: out.some((m) => m.ran),
      questions: questions.map((q, i) => ({ key: q.key, kind: q.exercise.kind, from: q.from, step: q.stepTitle, ok: out[i].check.ok }))
    }
    try {
      const all = cleanCodeTests((await api.settings.all())[CODE_TESTS_SETTING])
      all[courseId] = [...(all[courseId] ?? []), go]
      await api.settings.set({ key: CODE_TESTS_SETTING, value: cleanCodeTests(all) })
      await api.profile.codeTestDone({ courseId, score, total: questions.length }).catch(() => {})
    } catch (e) {
      toast(`Couldn’t keep this go: ${errorText(e)}`, 'bad')
    }
    setPhase('done')
  }

  const setAnswer = (p: Partial<CodeAnswer>) => {
    setAnswers((as) => as.map((a, i) => (i === at ? { ...a, ...p } : a)))
    setRanNow((r) => ({ ...r, [at]: null }))
  }
  const tryIt = async () => {
    const q = questions[at]
    setRunning(true)
    try {
      const r = await api.code.run(programFor(q.walk, q.exercise, answers[at].code, variants[at]))
      setRanNow((x) => ({ ...x, [at]: r }))
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setRunning(false)
    }
  }

  if (error)
    return (
      <Shell>
        <Empty icon={<CodeXml className="size-7" />} title="Couldn’t open the coding test">
          <p>{error}</p>
        </Empty>
      </Shell>
    )
  if (!course)
    return (
      <Shell>
        <div className="skeleton h-[60vh] w-full rounded-xl" />
      </Shell>
    )

  const back = (
    <Button variant="ghost" size="sm" onClick={() => go({ name: 'tests', courseId })}>
      <ArrowLeft className="size-4" /> Tests
    </Button>
  )

  if (!sources.length)
    return (
      <Shell>
        {back}
        <Empty icon={<CodeXml className="size-7" />} title="No coding walkthroughs yet">
          <p>
            A coding test asks questions from {course.name}’s coding walkthroughs.{' '}
            {IS_SITE ? 'They’re written in the Studywise app; once one syncs here, you can test yourself on it.' : 'Write a walkthrough from a week’s page first.'}
          </p>
          {!IS_SITE && (
            <Button className="mt-4" variant="primary" onClick={() => go({ name: 'course', id: courseId })}>
              Go to {course.name}
            </Button>
          )}
        </Empty>
      </Shell>
    )

  if (phase === 'setup') {
    const toggleWeek = (id: string) => setSetup((s) => ({ ...s, weekIds: s.weekIds.includes(id) ? s.weekIds.filter((x) => x !== id) : [...s.weekIds, id] }))
    const toggleKind = (k: CodeTestKind) => setSetup((s) => ({ ...s, kinds: s.kinds.includes(k) ? s.kinds.filter((x) => x !== k) : [...s.kinds, k] }))
    const n = Math.min(setup.count, pool.length)
    return (
      <Shell>
        <PageTitle eyebrow={back} title={`Coding test · ${course.name}`}>
          Questions from your walkthroughs, against the clock, with no hints or answers until the end. {missing.length ? 'Without the add-on, code is checked for its key parts instead of being run.' : 'Your answers are run and checked against what they should do.'}
        </PageTitle>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="flex flex-col gap-6">
            <div>
              <div className="mb-2 flex items-baseline gap-2">
                <h3 className="font-semibold">Weeks</h3>
                <span className="text-[0.85rem] text-muted">{setup.weekIds.length ? `${setup.weekIds.length} picked` : 'All of them'}</span>
                {setup.weekIds.length > 0 && (
                  <button className="ml-auto text-[0.85rem] text-accent hover:underline" onClick={() => setSetup((s) => ({ ...s, weekIds: [] }))}>
                    All weeks
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {weeks.map((w) => {
                  const on = setup.weekIds.includes(w.id)
                  const count = sources.filter((s) => s.weekId === w.id).length
                  return (
                    <button
                      key={w.id}
                      onClick={() => toggleWeek(w.id)}
                      aria-pressed={on}
                      className={cx('rounded-lg border px-3 py-1.5 text-[0.88rem] transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink/80 hover:border-accent/50')}
                    >
                      {w.label} <span className="text-muted">· {count}</span>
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
                  const count = sources.filter((s) => s.exercise.kind === k && (!setup.weekIds.length || setup.weekIds.includes(s.weekId))).length
                  return (
                    <button
                      key={k}
                      onClick={() => toggleKind(k)}
                      aria-pressed={on}
                      disabled={!count}
                      className={cx('flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors disabled:opacity-40', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-accent/50')}
                    >
                      <span className="flex w-full items-center gap-2 font-medium">
                        <span className={cx('grid size-4 place-items-center rounded border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <CheckCircle2 className="size-3" />}</span>
                        {EXERCISE_INFO[k].label}
                        <span className="ml-auto text-[0.8rem] font-normal text-muted tabular">{count}</span>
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
                <Segmented value={String(setup.count)} onChange={(v) => setSetup((s) => ({ ...s, count: Number(v) }))} options={CODE_TEST_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
              </div>
              <div>
                <h3 className="mb-2 font-semibold">Time</h3>
                <Segmented value={String(setup.minutes)} onChange={(v) => setSetup((s) => ({ ...s, minutes: Number(v) }))} options={CODE_TEST_TIMES.map((m) => ({ value: String(m), label: m ? `${m} min` : 'No limit' }))} />
              </div>
            </div>
          </Card>

          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-3">
              <div className="text-[0.85rem] text-muted">Your test</div>
              <div className="text-[1.6rem] leading-tight font-semibold tabular">
                {n} question{n === 1 ? '' : 's'}
              </div>
              <div className="text-[0.88rem] text-muted">
                {setup.minutes ? `${setup.minutes} minutes` : 'No time limit'} · from {pool.length} in {setup.weekIds.length || weeks.length} week{(setup.weekIds.length || weeks.length) === 1 ? '' : 's'}
              </div>
              <Button variant="primary" size="lg" disabled={!n} onClick={start}>
                <Play className="size-4" /> Start the test
              </Button>
            </Card>
            {needs.length > 0 && (
              <Card className="flex flex-col gap-2.5">
                <div className="font-semibold">Running your code</div>
                {needs.map((a) => (
                  <div key={a} className="flex items-center gap-2 text-[0.9rem]">
                    {installed(a) ? (
                      <>
                        <CheckCircle2 className="size-4 text-good" /> {CODE_ADDONS[a].label} runs on this device
                      </>
                    ) : (
                      <Button size="sm" variant="soft" disabled={busy[a] !== undefined} onClick={() => void installAddon(a)}>
                        {busy[a] !== undefined ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Get the {CODE_ADDONS[a].label} add-on
                      </Button>
                    )}
                  </div>
                ))}
              </Card>
            )}
            <PastGoes courseId={courseId} />
          </div>
        </div>
      </Shell>
    )
  }

  if (phase === 'marking')
    return (
      <Shell>
        <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-24 text-center">
          <Loader2 className="size-8 animate-spin text-accent" />
          <div className="text-lg font-semibold">Marking your answers…</div>
          <ProgressBar value={questions.length ? marked / questions.length : 0} className="w-full" />
          <div className="text-[0.9rem] text-muted tabular">
            {marked} of {questions.length}
          </div>
        </div>
      </Shell>
    )

  if (phase === 'done') return <Results course={course} questions={questions} answers={answers} marks={marks} variants={variants} seconds={took} again={() => setPhase('setup')} canRun={canRun} />

  // Taking it.
  const q = questions[at]
  const e = q.exercise
  const a = answers[at]
  const answered = questions.filter((x, i) => !unanswered(x.exercise, answers[i])).length
  const lang = q.walk.language
  return (
    <Shell>
      <div className="sticky top-0 z-10 -mx-2 mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface/90 px-4 py-2.5 backdrop-blur">
        <span className="font-semibold">{course.name}</span>
        <span className="text-[0.88rem] text-muted tabular">
          Question {at + 1} of {questions.length} · {answered} answered
        </span>
        <span className="flex-1" />
        <span className={cx('inline-flex items-center gap-1.5 font-mono text-[0.95rem] tabular', left !== null && left < 60 ? 'text-bad' : left !== null && left < 300 ? 'text-warn' : 'text-ink/80')}>
          <Clock className="size-4" /> {left !== null ? fmt(left) : fmt(elapsed)}
        </span>
        <Button size="sm" variant="primary" onClick={() => void finish()}>
          <Flag className="size-4" /> Finish and mark
        </Button>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {questions.map((x, i) => (
          <button
            key={x.key}
            onClick={() => setAt(i)}
            aria-label={`Question ${i + 1}`}
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              'grid size-8 place-items-center rounded-lg border text-[0.82rem] font-medium tabular transition-colors',
              i === at ? 'border-accent bg-accent text-accent-ink' : !unanswered(x.exercise, answers[i]) ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink'
            )}
          >
            {i + 1}
          </button>
        ))}
      </div>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="accent">{EXERCISE_INFO[e.kind].label}</Pill>
          <span className="text-[0.85rem] text-muted">
            {q.from} · {q.stepTitle} · {lang}
          </span>
        </div>
        <div className="text-[1.02rem]">
          <Markdown>{e.task}</Markdown>
        </div>
        {q.walk.databases && e.kind !== 'predict' && <ExampleData walk={q.walk} uses={e} variant={variants[at]} canRun={canRun(q)} />}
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
            <Button variant="soft" onClick={() => void tryIt()} disabled={running || !a.code.trim()} title="Run your code to see what it does (it isn’t marked until the end)">
              {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} Run
            </Button>
            <span className="text-[0.84rem] text-muted">Running doesn’t mark it: that happens when you finish.</span>
          </div>
        )}
        {ranNow[at] && <RanBox result={ranNow[at]!} label="What your code does" />}
      </Card>

      <div className="mt-5 flex items-center gap-2">
        <Button variant="ghost" disabled={at === 0} onClick={() => setAt(at - 1)}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <span className="flex-1" />
        {at < questions.length - 1 ? (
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

/** The marked test: your score, then each question with what you put, how it was marked and the answer. */
function Results({
  course,
  questions,
  answers,
  marks,
  variants,
  seconds,
  again,
  canRun
}: {
  course: CourseFull
  questions: CodeSource[]
  answers: CodeAnswer[]
  marks: CodeMarked[]
  variants: number[]
  seconds: number
  again: () => void
  canRun: (s: CodeSource) => boolean
}) {
  const go = useStore((s) => s.go)
  const score = marks.filter((m) => m.check.ok).length
  const pct = Math.round((score / Math.max(1, questions.length)) * 100)
  return (
    <Shell>
      <PageTitle
        eyebrow={
          <Button variant="ghost" size="sm" onClick={() => go({ name: 'tests', courseId: course.id })}>
            <ArrowLeft className="size-4" /> Tests
          </Button>
        }
        title={`Coding test · ${course.name}`}
        actions={
          <Button variant="primary" onClick={again}>
            <RotateCcw className="size-4" /> Another test
          </Button>
        }
      />
      <Card className="mb-6 flex flex-wrap items-center gap-6">
        <div className={cx('grid size-20 place-items-center rounded-full text-[1.5rem] font-semibold tabular', pct >= 70 ? 'bg-good-soft text-good' : pct >= 40 ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>{pct}%</div>
        <div>
          <div className="flex items-center gap-2 text-lg font-semibold">
            <Trophy className="size-5 text-accent" /> {score} of {questions.length} right
          </div>
          <div className="text-[0.9rem] text-muted">
            In {fmt(seconds)} · {marks.some((m) => m.ran) ? 'answers were run to mark them' : 'checked for their key parts (get the add-on to have them run)'}
          </div>
        </div>
      </Card>
      <div className="flex flex-col gap-4">
        {questions.map((q, i) => {
          const m = marks[i]
          const e = q.exercise
          const a = answers[i]
          return (
            <Card key={q.key} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {m.check.ok ? <CheckCircle2 className="size-5 text-good" /> : <XCircle className="size-5 text-bad" />}
                <span className="font-semibold">Question {i + 1}</span>
                <Pill>{EXERCISE_INFO[e.kind].label}</Pill>
                <span className="text-[0.85rem] text-muted">
                  {q.from} · {q.stepTitle}
                </span>
              </div>
              <div className="text-[0.95rem]">
                <Markdown>{e.task}</Markdown>
              </div>
              <div className={cx('rounded-lg px-4 py-2.5 text-[0.9rem]', m.check.ok ? 'bg-good-soft text-good' : 'bg-bad-soft text-bad')}>
                {m.check.message}
                {!!m.check.missing?.length && <span className="text-ink/70"> {m.check.missing.join(' · ')}</span>}
              </div>
              {isCodeExercise(e) && !unanswered(e, a) && <CodeEditor value={a.code} language={q.walk.language} readOnly label="Your code" maxHeight="320px" />}
              {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={a.blanks} right={m.check.blanks} reveal={false} onChange={() => {}} />}
              {e.kind === 'predict' && (
                <>
                  <CodeEditor value={e.code} language={q.walk.language} readOnly label="Code" maxHeight="320px" />
                  <OutputBox label="You said it prints" text={a.output} tone={m.check.ok ? 'good' : 'bad'} />
                </>
              )}
              {m.got && <RanBox result={m.got} label="What your code does" />}
              {m.want && m.got?.ok && <RanBox result={m.want} label="What it should do" />}
              {!m.check.ok && (
                <details className="group">
                  <summary className="cursor-pointer text-[0.9rem] font-medium text-accent">Show the answer</summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {isCodeExercise(e) && <CodeEditor value={e.solution} language={q.walk.language} readOnly label="Answer" />}
                    {e.kind === 'predict' && <OutputBox label="It prints" text={e.output} tone="good" />}
                    {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={[]} reveal onChange={() => {}} />}
                    {e.hint && <p className="text-[0.88rem] text-muted">Hint: {e.hint}</p>}
                  </div>
                </details>
              )}
              {!canRun(q) && addonFor(q.walk.language) && variants[i] === 0 && null}
            </Card>
          )
        })}
      </div>
    </Shell>
  )
}

/** Your last few goes at this course's coding tests. */
function PastGoes({ courseId }: { courseId: string }) {
  const [goes, setGoes] = useState<CodeTestGo[] | null>(null)
  useEffect(() => {
    api.settings
      .all()
      .then((s) => setGoes(cleanCodeTests(s[CODE_TESTS_SETTING])[courseId] ?? []))
      .catch(() => setGoes([]))
  }, [courseId])
  if (!goes?.length) return null
  return (
    <Card className="flex flex-col gap-2">
      <div className="font-semibold">Your goes</div>
      {goes
        .slice(-6)
        .reverse()
        .map((g) => {
          const pct = Math.round((g.score / Math.max(1, g.total)) * 100)
          return (
            <div key={g.id} className="flex items-center gap-3 text-[0.88rem]">
              <span className={cx('w-11 font-semibold tabular', pct >= 70 ? 'text-good' : pct >= 40 ? 'text-warn' : 'text-bad')}>{pct}%</span>
              <span className="tabular text-muted">
                {g.score}/{g.total}
              </span>
              <span className="ml-auto text-muted">{new Date(g.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
            </div>
          )
        })}
    </Card>
  )
}
