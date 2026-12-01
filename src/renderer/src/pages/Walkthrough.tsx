import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, CodeXml, Eye, Lightbulb, Loader2, RotateCcw, Shuffle, Sparkles, Trophy, X, XCircle } from 'lucide-react'
import type { WeekFull } from '@shared/course'
import {
  BLANK_RE,
  EXERCISE_INFO,
  checkBlanks,
  checkCode,
  checkOutput,
  isCodeExercise,
  mixedIndexes,
  pickExercise,
  scratchIndexes,
  starterOf,
  type CodeReviewOut,
  type Exercise,
  type QuickCheck,
  type Walkthrough
} from '@shared/walkthrough'
import { useStore, toast } from '../lib/store'
import { useCommands } from '../lib/commands'
import { api, errorText } from '../lib/api'
import { IS_MOBILE } from '../lib/platform'
import { keyLabel } from '@shared/keymap'
import { Markdown } from '../components/Markdown'
import { CodeEditor } from '../components/CodeEditor'
import { Button, Kbd, Pill, Textarea, cx } from '../components/ui'

/** Your go at one exercise: what you've typed, and how it was marked. */
interface Attempt {
  code: string
  blanks: string[]
  output: string
  check: QuickCheck | null
  review: CodeReviewOut | null
  reviewing: boolean
  hint: boolean
  answer: boolean
}

const fresh = (e: Exercise): Attempt => ({
  code: starterOf(e),
  blanks: e.kind === 'fill' ? e.blanks.map(() => '') : [],
  output: '',
  check: null,
  review: null,
  reviewing: false,
  hint: false,
  answer: false
})

/**
 * Mixed: each step asks one exercise, picked at random. From scratch: each
 * step asks all its from-scratch drills, small pieces of code written from
 * memory into an empty editor. Kept on this device.
 */
type WalkMode = 'mixed' | 'scratch'
const MODE_KEY = 'studywise.walkMode'
const savedMode = (): WalkMode => (localStorage.getItem(MODE_KEY) === 'scratch' ? 'scratch' : 'mixed')

/**
 * A week's coding walkthrough, like a W3Schools chapter: each step explains a
 * bit of code and shows an example with what it prints, then you have a go
 * (one of the step's exercises, picked at random, or in From scratch mode all
 * of its drills). A step is done once your answers are right; where you've got
 * to is saved as you go.
 */
export function WalkthroughPage({ courseId, weekId }: { courseId: string; weekId: string }) {
  const go = useStore((s) => s.go)
  const [week, setWeek] = useState<WeekFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState(-1) // -1: the intro; steps.length: the end
  const [done, setDone] = useState<number[]>([])
  // Which of each step's exercises you're doing, picked at random the first time you reach it.
  const [picks, setPicks] = useState<Record<number, number>>({})
  const [attempts, setAttempts] = useState<Record<string, Attempt>>({})
  const [mode, setModeState] = useState<WalkMode>(savedMode)
  // Drills you've got right (step:index), so a step in From scratch mode is done once they all are.
  const [right, setRight] = useState<Set<string>>(new Set())
  const setMode = (m: WalkMode) => {
    localStorage.setItem(MODE_KEY, m)
    setModeState(m)
  }
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.courses
      .get({ id: courseId })
      .then((c) => {
        const w = c.weeks.find((x) => x.id === weekId)
        if (!w) throw new Error('This week isn’t in the course any more.')
        if (!w.walkthrough?.steps.length) throw new Error(`${w.label} has no coding walkthrough yet. Write one from the week page.`)
        setWeek(w)
        const p = w.walkthrough.progress
        setDone(p.done)
        // Carry on where you were; the intro the first time.
        setAt(p.done.length || p.step > 0 ? Math.min(p.step, w.walkthrough.steps.length) : -1)
      })
      .catch((e) => setError(errorText(e)))
  }, [courseId, weekId])

  const walk: Walkthrough | null = week?.walkthrough ?? null
  const steps = walk?.steps ?? []
  const total = steps.length
  const leave = () => go({ name: 'week', courseId, weekId })

  const save = (step: number, d: number[]) =>
    void api.courses
      .walkProgress({ weekId, progress: { step: Math.max(0, step), done: d } })
      .then(() => useStore.getState().bump())
      .catch(() => {})

  const goTo = (i: number) => {
    const n = Math.max(-1, Math.min(total, i))
    setAt(n)
    if (n >= 0 && n < total && picks[n] === undefined) setPicks((p) => ({ ...p, [n]: pickMixed(steps[n].exercises) }))
    if (n >= 0) save(n, done)
    top.current?.scrollIntoView({ block: 'start' })
  }
  // The first step shown also needs its pick.
  useEffect(() => {
    if (at >= 0 && at < total && picks[at] === undefined) setPicks((p) => ({ ...p, [at]: pickMixed(steps[at].exercises) }))
  }, [at, total])

  const markDone = (step: number) => {
    if (done.includes(step)) return
    const d = [...done, step].sort((a, b) => a - b)
    setDone(d)
    save(step, d)
  }
  /** One exercise right: the step's done, or in From scratch mode once every drill is. */
  const gotRight = (step: number, index: number, drills: number[] | null) => {
    const next = new Set(right).add(`${step}:${index}`)
    setRight(next)
    if (!drills || drills.every((i) => next.has(`${step}:${i}`))) markDone(step)
  }
  const again = () => {
    setDone([])
    setRight(new Set())
    setAttempts({})
    setPicks({})
    save(0, [])
    setAt(0)
  }

  useCommands({ 'study.end': leave }, [courseId, weekId])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[data-modal]')) return
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('.cm-editor')) return
      if (e.key === 'Escape') leave()
      else if (e.key === 'Enter' && at === -1) {
        e.preventDefault()
        goTo(0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (error)
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <XCircle className="size-10 text-bad" />
          <p className="text-muted">{error}</p>
          <Button onClick={leave}>Back to the week</Button>
        </div>
      </div>
    )
  if (!week || !walk) return null

  const step = at >= 0 && at < total ? steps[at] : null
  const mixed = step ? mixedIndexes(step.exercises) : []
  const exIndex = step ? (mixed.includes(picks[at] ?? -1) ? picks[at]! : (mixed[0] ?? 0)) : 0
  // A walkthrough written before drills only has the mixed mode.
  const hasDrills = steps.some((s) => s.exercises.some((e) => e.kind === 'scratch'))
  const useMode: WalkMode = hasDrills ? mode : 'mixed'
  // From scratch: this step's drills (a step with none asks its usual one).
  const drills = step && useMode === 'scratch' ? scratchIndexes(step.exercises) : []
  const shown = drills.length ? drills : step?.exercises[exIndex] ? [exIndex] : []
  const card = (index: number, n: number) => {
    const exercise = step!.exercises[index]
    const key = `${at}:${index}`
    const attempt = attempts[key] ?? fresh(exercise)
    const setAttempt = (patch: Partial<Attempt>) => setAttempts((cur) => ({ ...cur, [key]: { ...(cur[key] ?? fresh(exercise)), ...patch } }))
    const isRight = right.has(key) || (!drills.length && done.includes(at))
    const nextMixed = mixed[(mixed.indexOf(index) + 1) % mixed.length]
    return (
      <div key={key} className={cx('rounded-xl border-2 bg-surface p-[clamp(16px,3vw,30px)] transition-colors duration-500', isRight ? 'border-good/40' : 'border-accent/30')} data-exercise={exercise.kind}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Pill tone="accent">
            {drills.length ? `Drill ${n + 1} of ${drills.length}` : 'Your turn'} · {EXERCISE_INFO[exercise.kind].label}
          </Pill>
          {drills.length > 0 && isRight && <CheckCircle2 className="size-4 text-good" />}
          <span className="flex-1" />
          {exercise.hint && !attempt.hint && (
            <Button size="sm" variant="ghost" onClick={() => setAttempt({ hint: true })}>
              <Lightbulb className="size-4" /> Hint
            </Button>
          )}
          {!drills.length && mixed.length > 1 && (
            <Button size="sm" variant="ghost" onClick={() => setPicks((p) => ({ ...p, [at]: nextMixed }))} title={`Swap for a ${EXERCISE_INFO[step!.exercises[nextMixed].kind].label.toLowerCase()} exercise`}>
              <Shuffle className="size-4" /> Try a different one
            </Button>
          )}
        </div>
        <Markdown className="mb-4">{exercise.task}</Markdown>
        {attempt.hint && (
          <div className="pop-in mb-4 flex items-start gap-2 rounded-lg bg-warn-soft px-4 py-2.5 text-[0.95rem]">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-warn" /> <span>{exercise.hint}</span>
          </div>
        )}
        <ExerciseView
          weekId={weekId}
          step={at}
          index={index}
          exercise={exercise}
          language={walk!.language}
          attempt={attempt}
          setAttempt={setAttempt}
          onRight={() => gotRight(at, index, drills.length ? drills : null)}
          // Several drills on screen: only the one you're typing in checks with ⌘↩.
          scoped={drills.length > 1}
        />
      </div>
    )
  }

  return (
    <div ref={top} className={cx('flex min-h-full flex-col px-[clamp(16px,3vw,40px)] pb-12', IS_MOBILE ? 'pt-2' : 'pt-5')}>
      <div className={cx('mx-auto flex w-full max-w-[920px] items-center', IS_MOBILE ? 'gap-1' : 'gap-3')}>
        <Button variant="ghost" size="sm" onClick={leave} title="Leave the walkthrough (esc)" aria-label="Exit walkthrough" className={cx('shrink-0', IS_MOBILE && 'size-10 px-0')}>
          <X className={IS_MOBILE ? 'size-5' : 'size-4'} /> {!IS_MOBILE && 'Exit'}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[0.85rem] text-muted">
            <span className="truncate font-semibold">
              {week.label} · coding walkthrough{walk.language ? ` · ${walk.language}` : ''}
            </span>
            <span className="shrink-0 tabular">{at >= total ? 'Done' : at < 0 ? `${total} steps` : `Step ${at + 1}${IS_MOBILE ? '/' : ' of '}${total}`}</span>
          </div>
          <div className="flex gap-1">
            {steps.map((s, i) => (
              <button
                key={i}
                onClick={() => goTo(i)}
                title={`${i + 1}. ${s.title}${done.includes(i) ? ' ✓' : ''}`}
                className={cx('h-2 flex-1 rounded-full transition-colors duration-500', done.includes(i) ? 'bg-good' : i === at ? 'bg-accent' : 'bg-surface-2 hover:bg-line')}
              />
            ))}
          </div>
        </div>
      </div>

      <div className={cx('mx-auto w-full max-w-[920px] flex-1', IS_MOBILE ? 'mt-4' : 'mt-7')}>
        {at === -1 && (
          <div className="pop-in flex flex-col items-start gap-4 rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
            <CodeXml className="size-8 text-accent" strokeWidth={1.6} />
            <h2 className="text-[clamp(1.4rem,2.6vw,1.9rem)] leading-tight font-semibold tracking-tight">{walk.title || 'Coding walkthrough'}</h2>
            {walk.intro && <p className="text-muted">{walk.intro}</p>}
            <p className="text-[0.92rem] text-muted">
              {total} steps. Each one explains a bit of code and shows an example, then it’s your turn: write it yourself, fill in the blanks, fix the bug, predict the output or write a small piece from scratch. Which one you get is random, so going through again is different.
            </p>
            <ModeSwitch mode={useMode} onChange={setMode} hasDrills={hasDrills} />
            <ol className="flex w-full flex-col gap-1 text-[0.92rem]">
              {steps.map((s, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-right tabular text-muted">{i + 1}.</span>
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  {done.includes(i) && <CheckCircle2 className="size-4 text-good" />}
                </li>
              ))}
            </ol>
            <Button variant="primary" size="lg" onClick={() => goTo(0)}>
              Start <Kbd className="ml-1 border-current/30">↩</Kbd>
            </Button>
          </div>
        )}

        {step && shown.length > 0 && (
          <div key={at} className="pop-in flex flex-col gap-5">
            <div>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-[0.85rem] text-muted">
                <span>Step {at + 1}</span>
                {step.topic && <span className="truncate">· {step.topic}</span>}
                {done.includes(at) && (
                  <span className="flex items-center gap-1 text-good">
                    <CheckCircle2 className="size-3.5" /> done
                  </span>
                )}
              </div>
              <h2 className="text-[clamp(1.4rem,2.6vw,1.9rem)] leading-tight font-semibold tracking-tight">{step.title}</h2>
            </div>

            <div className="rounded-xl border border-line bg-surface p-[clamp(16px,3vw,30px)]">
              <Markdown>{step.explain}</Markdown>
            </div>

            {step.code && (
              <div className="flex flex-col gap-2">
                <h3 className="text-[0.78rem] font-semibold tracking-wide text-muted uppercase">Example</h3>
                <CodeEditor value={step.code} language={walk.language} readOnly label="Example code" />
                {step.output && <OutputBox label="Output" text={step.output} />}
              </div>
            )}

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[0.78rem] font-semibold tracking-wide text-muted uppercase">{drills.length ? 'Write it from scratch' : 'Your turn'}</h3>
                {hasDrills && <ModeSwitch mode={useMode} onChange={setMode} hasDrills compact />}
              </div>
              {useMode === 'scratch' && !drills.length && <p className="text-[0.88rem] text-muted">This step has no from-scratch drills, so here’s its usual exercise.</p>}
              {shown.map((i, n) => card(i, n))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button variant="ghost" onClick={() => goTo(at - 1)}>
                <ArrowLeft className="size-4" /> {at === 0 ? 'Intro' : 'Back'}
              </Button>
              <Button variant={done.includes(at) ? 'primary' : 'outline'} onClick={() => goTo(at + 1)}>
                {at + 1 === total ? 'Finish' : done.includes(at) ? 'Next step' : 'Skip to the next step'} <ArrowRight className="size-4" />
              </Button>
            </div>
          </div>
        )}

        {at >= total && total > 0 && (
          <div className="pop-in mx-auto flex w-full max-w-2xl flex-col items-center gap-5 pt-6 text-center">
            <Trophy className="size-8 text-accent" strokeWidth={1.6} />
            <div>
              <h2 className="text-[2rem] leading-tight font-semibold tracking-tight">{done.length === total ? 'Walkthrough done. Nice.' : 'End of the walkthrough.'}</h2>
              <p className="text-muted">{week.label} · coding walkthrough</p>
            </div>
            <div className="w-full rounded-xl bg-surface-2 p-4">
              <div className="text-3xl font-semibold">
                {done.length}/{total}
              </div>
              <div className="text-[0.82rem] font-semibold text-muted">steps done</div>
            </div>
            {done.length < total && (
              <div className="w-full rounded-xl border border-line bg-surface p-4 text-left">
                <h3 className="mb-2 text-[0.78rem] font-semibold text-muted">Still to do</h3>
                <ul className="flex flex-col gap-1">
                  {steps.map((s, i) =>
                    done.includes(i) ? null : (
                      <li key={i}>
                        <button className="text-left text-[0.92rem] text-accent hover:underline" onClick={() => goTo(i)}>
                          {i + 1}. {s.title}
                        </button>
                      </li>
                    )
                  )}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={again}>
                <RotateCcw className="size-4" /> Go through it again
              </Button>
              <Button variant="outline" onClick={leave}>
                Back to the week
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Pick a step's exercise at random, from the ones the mixed mode asks (the others and its first drill). */
function pickMixed(exercises: Exercise[]): number {
  const m = mixedIndexes(exercises)
  return m[pickExercise(m.length)] ?? 0
}

/** Mixed exercises, or every step's from-scratch drills. */
function ModeSwitch({ mode, onChange, hasDrills, compact = false }: { mode: WalkMode; onChange: (m: WalkMode) => void; hasDrills: boolean; compact?: boolean }) {
  const opts: { value: WalkMode; label: string; about: string }[] = [
    { value: 'mixed', label: 'Mixed', about: 'One exercise a step, picked at random from every kind.' },
    { value: 'scratch', label: 'From scratch', about: 'Every step’s drills: small pieces of code you write from memory into an empty editor, like a print statement or a loop header.' }
  ]
  if (compact)
    return (
      <div className="inline-flex rounded-lg bg-surface-2 p-0.5" role="radiogroup" aria-label="Exercises">
        {opts.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={mode === o.value} title={o.about} onClick={() => onChange(o.value)} className={cx('rounded-md px-2.5 py-1 text-[0.82rem] font-medium transition-colors', mode === o.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>
            {o.label}
          </button>
        ))}
      </div>
    )
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="text-[0.84rem] font-medium text-ink/80">Exercises</div>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Exercises">
        {opts.map((o) => {
          const on = mode === o.value
          const off = o.value === 'scratch' && !hasDrills
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={off}
              onClick={() => onChange(o.value)}
              className={cx('flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-50', on ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]')}
            >
              <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <CheckCircle2 className="size-3.5" />}</span>
              <span className="min-w-0 flex-1">
                <span className="font-semibold">{o.label}</span>
                <span className="block text-[0.86rem] text-muted">{off ? 'This walkthrough was written before drills. Write it again from the week page to get them.' : o.about}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function OutputBox({ label, text, tone }: { label: string; text: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={cx('rounded-lg border px-4 py-3', tone === 'good' ? 'border-good/40 bg-good-soft/60' : tone === 'bad' ? 'border-bad/40 bg-bad-soft/60' : 'border-line bg-surface-2/60')}>
      <div className="mb-1 text-[0.72rem] font-semibold tracking-wide text-muted uppercase">{label}</div>
      <pre className="overflow-x-auto font-mono text-[0.88rem] whitespace-pre-wrap">{text || '(prints nothing)'}</pre>
    </div>
  )
}

/** The exercise itself: an editor, the blanks or an output box, with checking. */
function ExerciseView({
  weekId,
  step,
  index,
  exercise: e,
  language,
  attempt: a,
  setAttempt,
  onRight,
  scoped = false
}: {
  weekId: string
  step: number
  index: number
  exercise: Exercise
  language: string
  attempt: Attempt
  setAttempt: (p: Partial<Attempt>) => void
  onRight: () => void
  /** Only check with ⌘↩ when the keys are pressed inside this exercise (several are on screen). */
  scoped?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const check = () => {
    const c = e.kind === 'predict' ? checkOutput(e.output, a.output) : e.kind === 'fill' ? checkBlanks(e.blanks, a.blanks) : checkCode(e, a.code)
    setAttempt({ check: c })
    if (c.ok) onRight()
  }
  const review = async () => {
    if (!isCodeExercise(e)) return
    setAttempt({ reviewing: true, review: null })
    try {
      const r = await api.courses.reviewCode({ weekId, step, exercise: index, code: a.code })
      setAttempt({ reviewing: false, review: r })
      if (r.pass) onRight()
    } catch (err) {
      setAttempt({ reviewing: false })
      toast(errorText(err), 'bad')
    }
  }
  // ⌘/Ctrl+↩ checks, from anywhere in the exercise (the editors keep ↩ for new lines).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (scoped && !box.current?.contains(ev.target as Node)) return
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey) && !document.querySelector('[data-modal]')) {
        ev.preventDefault()
        check()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const c = a.check
  return (
    <div ref={box} className="flex flex-col gap-4">
      {isCodeExercise(e) && (
        <CodeEditor value={a.code} onChange={(code) => setAttempt({ code, check: null })} language={language} minHeight={e.kind === 'scratch' ? '96px' : '160px'} maxHeight="520px" label="Your code" />
      )}

      {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={a.blanks} right={c?.blanks} reveal={a.answer} onChange={(blanks) => setAttempt({ blanks, check: null })} />}

      {e.kind === 'predict' && (
        <>
          <CodeEditor value={e.code} language={language} readOnly label="Code to read" />
          <div>
            <div className="mb-1.5 text-[0.84rem] font-medium text-ink/80">What does it print?</div>
            <Textarea rows={Math.min(8, Math.max(2, e.output.split('\n').length + 1))} value={a.output} onChange={(ev) => setAttempt({ output: ev.target.value, check: null })} className="font-mono text-[0.9rem]" placeholder="Type the output exactly" spellCheck={false} />
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={check}>
          Check {!IS_MOBILE && <Kbd className="ml-1 border-current/30">{keyLabel('⌘↩')}</Kbd>}
        </Button>
        {isCodeExercise(e) && (
          <Button variant="soft" onClick={() => void review()} disabled={a.reviewing || !a.code.trim()} title="Claude reads your code properly: whether it works, what it prints and what to fix">
            {a.reviewing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {a.reviewing ? 'Claude is reading it…' : 'Ask Claude to review'}
          </Button>
        )}
        <span className="flex-1" />
        {isCodeExercise(e) && a.code !== starterOf(e) && (
          <Button size="sm" variant="ghost" onClick={() => setAttempt({ code: starterOf(e), check: null, review: null })}>
            <RotateCcw className="size-4" /> Start again
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setAttempt({ answer: !a.answer })}>
          <Eye className="size-4" /> {a.answer ? 'Hide the answer' : 'Show the answer'}
        </Button>
      </div>

      {c && (
        <div className={cx('pop-in rounded-xl px-5 py-4', c.ok ? 'bg-good-soft' : c.close ? 'bg-warn-soft' : 'bg-bad-soft')} data-quick-check={c.ok ? 'ok' : 'wrong'}>
          <div className={cx('flex items-center gap-2 font-semibold', c.ok ? 'text-good' : c.close ? 'text-warn' : 'text-bad')}>
            {c.ok ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />} {c.message}
          </div>
          {!!c.found?.length && (
            <ul className="mt-2 flex flex-col gap-0.5 text-[0.9rem]">
              {c.found.map((f, i) => (
                <li key={i} className="text-good">
                  ✓ {f}
                </li>
              ))}
            </ul>
          )}
          {!!c.missing?.length && (
            <ul className={cx('flex flex-col gap-0.5 text-[0.9rem]', !c.found?.length && 'mt-2')}>
              {c.missing.map((f, i) => (
                <li key={i} className="text-bad">
                  ✗ {f}
                </li>
              ))}
            </ul>
          )}
          {e.kind === 'predict' && !c.ok && a.answer && <div className="mt-2 text-[0.9rem] text-muted">The answer is below.</div>}
          {isCodeExercise(e) && !a.review && !a.reviewing && <div className="mt-2 text-[0.85rem] text-muted">This only looks for the key parts; it doesn’t run your code. Ask Claude to review it for a proper check.</div>}
        </div>
      )}

      {a.review && <Review review={a.review} code={a.code} />}

      {a.answer && (
        <div className="pop-in flex flex-col gap-2">
          <h3 className="text-[0.78rem] font-semibold tracking-wide text-muted uppercase">Answer</h3>
          {isCodeExercise(e) && <CodeEditor value={e.solution} language={language} readOnly label="Answer" />}
          {e.kind === 'predict' && <OutputBox label="It prints" text={e.output} tone="good" />}
          {e.kind === 'fill' && <p className="text-[0.92rem] text-muted">The answers are filled in above.</p>}
        </div>
      )}
    </div>
  )
}

/** Code with gaps to type into. */
function FillBlanks({ code, blanks, values, right, reveal, onChange }: { code: string; blanks: { answer: string; accept: string[] }[]; values: string[]; right?: boolean[]; reveal: boolean; onChange: (v: string[]) => void }) {
  const parts = code.split(BLANK_RE)
  return (
    <pre className="overflow-x-auto rounded-lg border border-line bg-surface-2/60 px-4 py-3 font-mono text-[0.9rem] leading-[2.1]" data-fill-blanks>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p}
          {i < blanks.length && i < parts.length - 1 && (
            <input
              aria-label={`Blank ${i + 1}`}
              value={reveal ? blanks[i].answer : (values[i] ?? '')}
              readOnly={reveal}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(ev) => onChange(values.map((v, j) => (j === i ? ev.target.value : v)))}
              style={{ width: `${Math.max(4, blanks[i].answer.length + 2, (values[i] ?? '').length + 1)}ch` }}
              className={cx(
                'mx-0.5 rounded border-b-2 bg-surface px-1 py-0 font-mono text-[0.9rem] outline-none focus:border-accent',
                reveal ? 'border-good text-good' : right ? (right[i] ? 'border-good bg-good-soft' : 'border-bad bg-bad-soft') : 'border-accent/50'
              )}
            />
          )}
        </Fragment>
      ))}
    </pre>
  )
}

/** Claude's review of your code: does it work, what it prints, and what to fix (by line). */
function Review({ review: r, code }: { review: CodeReviewOut; code: string }) {
  const lines = code.replace(/\r\n?/g, '\n').split('\n')
  return (
    <div className={cx('pop-in flex flex-col gap-3 rounded-xl border p-5', r.pass ? 'border-good/40' : 'border-bad/40')} data-review={r.pass ? 'pass' : 'fail'}>
      <div className={cx('flex items-center gap-2 font-semibold', r.pass ? 'text-good' : 'text-bad')}>
        <Sparkles className="size-4" /> {r.pass ? 'Claude says it works.' : 'Claude found something to fix.'}
      </div>
      {r.feedback && <Markdown className="text-[0.95rem]">{r.feedback}</Markdown>}
      {r.issues.length > 0 && (
        <ul className="flex flex-col gap-2.5">
          {r.issues.map((x, i) => (
            <li key={i} className="rounded-lg bg-surface-2/70 px-4 py-2.5 text-[0.92rem]">
              {x.line != null && (
                <div className="mb-1 font-mono text-[0.82rem] text-muted">
                  Line {x.line}
                  {lines[x.line - 1]?.trim() ? `: ${lines[x.line - 1].trim()}` : ''}
                </div>
              )}
              <Markdown>{x.problem}</Markdown>
              {x.fix && <Markdown className="mt-1 text-muted">{`**Fix:** ${x.fix}`}</Markdown>}
            </li>
          ))}
        </ul>
      )}
      {(r.output || r.pass) && <OutputBox label="What your code prints" text={r.output} />}
    </div>
  )
}
