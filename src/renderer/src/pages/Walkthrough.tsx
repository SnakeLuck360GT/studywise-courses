import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Bug, CheckCircle2, CodeXml, Database, Download, Eye, Lightbulb, Loader2, MessageCircleQuestion, Play, RotateCcw, Send, Shuffle, Sparkles, Trophy, X, XCircle } from 'lucide-react'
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
import { CODE_ADDONS, addonFor, type RunResult, type RunTable } from '@shared/codeAddons'
import { databaseFor, databaseSetup, expectedRuns, lacksData, markBlanks, markCode, markPredict, programFor, variantCount, type RunMark } from '@shared/codeMark'
import { loadCodeAddons, offerAddons, useAddonInstalled } from '../components/CodeAddons'
import { useStore, toast } from '../lib/store'
import { useCommands } from '../lib/commands'
import { api, errorText, streamCall } from '../lib/api'
import { IS_MOBILE, IS_SITE } from '../lib/platform'
import { keyLabel } from '@shared/keymap'
import { Markdown } from '../components/Markdown'
import { CodeEditor } from '../components/CodeEditor'
import { Button, Dots, Kbd, Pill, Textarea, cx } from '../components/ui'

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
  /** Running now, or what it did when it last ran (and what the saved answer does). */
  running: boolean
  ran: RunResult | null
  want: RunResult | null
  /** Asking Claude for help: open, and what's been said. */
  helping: boolean
  help: HelpMsg[]
}

/** A turn in the help conversation (kept while you're on the walkthrough, not saved). */
interface HelpMsg {
  role: 'me' | 'tutor'
  content: string
  streaming?: boolean
  error?: boolean
}

const fresh = (e: Exercise): Attempt => ({
  code: starterOf(e),
  blanks: e.kind === 'fill' ? e.blanks.map(() => '') : [],
  output: '',
  check: null,
  review: null,
  reviewing: false,
  hint: false,
  answer: false,
  running: false,
  ran: null,
  want: null,
  helping: false,
  help: []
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
export function WalkthroughPage({ courseId, weekId, topicId }: { courseId: string; weekId: string; topicId?: string }) {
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
        const t = topicId ? w.topics.find((x) => x.id === topicId) : null
        if (topicId && !t) throw new Error('This topic isn’t in the week any more.')
        const wk = t ? t.walkthrough : w.walkthrough
        if (!wk?.steps.length) throw new Error(`${t ? (t.content?.title ?? t.plan.title) : w.label} has no coding walkthrough yet. Write one from the week page.`)
        setWeek(w)
        const p = wk.progress
        savedAt.current = p.at
        setDone(p.done)
        // Carry on where you were; the intro the first time.
        setAt(p.done.length || p.step > 0 ? Math.min(p.step, wk.steps.length) : -1)
      })
      .catch((e) => setError(errorText(e)))
  }, [courseId, weekId, topicId])

  const place = useRef({ at, done })
  place.current = { at, done }
  // When this device last saved your place (or loaded it): a sync bringing a different one means you've carried on elsewhere.
  const savedAt = useRef<string | undefined>(undefined)
  const synced = useStore((s) => s.synced)
  useEffect(() => {
    if (!synced) return
    let alive = true
    api.courses
      .get({ id: courseId })
      .then((c) => {
        const w = c.weeks.find((x) => x.id === weekId)
        const wk = topicId ? w?.topics.find((x) => x.id === topicId)?.walkthrough : w?.walkthrough
        const p = wk?.progress
        if (!alive || !w || !wk || !p?.at || p.at === savedAt.current) return
        savedAt.current = p.at
        // Where you are already (your own save, say): nothing to move to.
        const here = place.current
        if (Math.min(p.step, wk.steps.length) === here.at && JSON.stringify(p.done) === JSON.stringify(here.done)) return
        setWeek(w)
        setDone(p.done)
        setAt(p.done.length || p.step > 0 ? Math.min(p.step, wk.steps.length) : -1)
        toast('Carrying on from where you got to on your other device.', 'info')
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [synced])

  // One topic's, or the whole week's.
  const topic = topicId ? (week?.topics.find((x) => x.id === topicId) ?? null) : null
  const name = topic ? (topic.content?.title ?? topic.plan.title) : (week?.label ?? '')
  const walk: Walkthrough | null = (topicId ? topic?.walkthrough : week?.walkthrough) ?? null
  // What runs its code: offered each time you start one without it on this device.
  const addon = walk ? addonFor(walk.language) : null
  const canRun = useAddonInstalled(addon)
  const askedFor = useRef('')
  // Which set of each example database's data you get, picked at random each visit and each go through.
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1000))
  // Without the add-on it's always the first set, which the saved outputs are for.
  const variantOf = (n: number) => (canRun ? seed + n : 0)
  useEffect(() => {
    if (!walk) return
    if (addon && askedFor.current !== (topicId ?? weekId)) {
      askedFor.current = topicId ?? weekId
      void offerAddons([addon], `This walkthrough’s code is ${walk.language}.`)
    } else void loadCodeAddons()
  }, [addon, weekId, topicId, !walk])
  const steps = walk?.steps ?? []
  const total = steps.length
  const leave = () => go({ name: 'week', courseId, weekId })

  const save = (step: number, d: number[]) =>
    void api.courses
      .walkProgress({ weekId, ...(topicId ? { topicId } : {}), progress: { step: Math.max(0, step), done: d } })
      .then((w) => {
        if (!topicId) savedAt.current = w.walkthrough?.progress.at
        useStore.getState().bump()
      })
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
    setSeed(Math.floor(Math.random() * 1000))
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
          walk={walk!}
          variant={variantOf(at * 10 + index)}
          canRun={canRun}
          weekId={weekId}
          topicId={topicId}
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
              {name} · coding walkthrough{walk.language ? ` · ${walk.language}` : ''}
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
            <RunState walk={walk} canRun={canRun} />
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

            {step.db && step.code && <ExampleData key={at} walk={walk} uses={step} variant={variantOf(at)} canRun={canRun} />}

            {step.code && (
              <div className="flex flex-col gap-2">
                <h3 className="text-[0.78rem] font-semibold tracking-wide text-muted uppercase">Example</h3>
                <CodeEditor value={step.code} language={walk.language} readOnly label="Example code" />
                <ExampleRun key={at} walk={walk} uses={step} variant={variantOf(at)} code={step.code} output={step.output} canRun={canRun} />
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
              <p className="text-muted">{name} · coding walkthrough</p>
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

export function OutputBox({ label, text, tone }: { label: string; text: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={cx('rounded-lg border px-4 py-3', tone === 'good' ? 'border-good/40 bg-good-soft/60' : tone === 'bad' ? 'border-bad/40 bg-bad-soft/60' : 'border-line bg-surface-2/60')}>
      <div className="mb-1 text-[0.72rem] font-semibold tracking-wide text-muted uppercase">{label}</div>
      <pre className="overflow-x-auto font-mono text-[0.88rem] whitespace-pre-wrap">{text || '(prints nothing)'}</pre>
    </div>
  )
}

function ResultTable({ table }: { table: RunTable }) {
  return (
    <div className="max-h-80 overflow-auto rounded-lg border border-line" data-result-table>
      <table className="w-full border-collapse text-[0.86rem]">
        <thead>
          <tr>
            {table.columns.map((c, i) => (
              <th key={i} className="sticky top-0 bg-surface-2 px-3 py-1.5 text-left font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.slice(0, 100).map((r, i) => (
            <tr key={i} className="border-t border-line">
              {r.map((v, j) => (
                <td key={j} className={cx('px-3 py-1 font-mono whitespace-nowrap', v === null && 'text-muted italic')}>
                  {v === null ? 'NULL' : String(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-line px-3 py-1 text-[0.78rem] text-muted">
        {table.rows.length} row{table.rows.length === 1 ? '' : 's'}
        {table.rows.length > 100 && ' (showing the first 100)'}
      </div>
    </div>
  )
}

/** What some code did when it ran: its tables or output, or why it didn't work. */
export function RanBox({ result: r, label }: { result: RunResult; label: string }) {
  return (
    <div className="flex flex-col gap-2" data-ran={r.ok ? 'ok' : 'error'}>
      {r.tables?.length ? (
        <>
          <div className="text-[0.72rem] font-semibold tracking-wide text-muted uppercase">{label}</div>
          {r.tables.map((t, i) => (
            <ResultTable key={i} table={t} />
          ))}
        </>
      ) : (
        (r.ok || r.output) && <OutputBox label={label} text={r.output} />
      )}
      {r.error && <OutputBox label="Error" text={r.error} tone="bad" />}
      {r.warnings && <OutputBox label="Warnings" text={r.warnings} />}
    </div>
  )
}

/** A step's example: what it prints, and running it yourself. */
function ExampleRun({ walk, uses, variant, code, output, canRun }: { walk: Walkthrough; uses: { db?: string }; variant: number; code: string; output: string; canRun: boolean }) {
  const [ran, setRan] = useState<RunResult | null>(null)
  const [running, setRunning] = useState(false)
  const several = variantCount(walk, uses) > 1
  const run = async () => {
    setRunning(true)
    try {
      setRan(await api.code.run(programFor(walk, uses, code, variant)))
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setRunning(false)
    }
  }
  // The saved output is for one set of data: with another on screen, show what it really gives.
  useEffect(() => {
    if (canRun && several) void run()
  }, [canRun, several, variant])
  return (
    <>
      {canRun && (
        <div>
          <Button size="sm" variant="soft" onClick={() => void run()} disabled={running}>
            {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} {running ? 'Running…' : 'Run the example'}
          </Button>
        </div>
      )}
      {ran ? <RanBox result={ran} label="Output" /> : output && !(canRun && several) && <OutputBox label="Output" text={output} />}
    </>
  )
}

/** The example database: what's in each table or collection, or the code that makes it. */
export function ExampleData({ walk, uses, variant, canRun }: { walk: Walkthrough; uses: { db?: string }; variant: number; canRun: boolean }) {
  const [open, setOpen] = useState(false)
  const [tables, setTables] = useState<{ name: string; table: RunTable }[] | null>(null)
  const data = databaseFor(walk, uses)
  const setup = databaseSetup(walk.language, data, variant)
  const kind = addonFor(walk.language)
  useEffect(() => {
    if (!open || !canRun || (kind !== 'sql' && kind !== 'mongo')) return
    let live = true
    api.code
      .run({ language: walk.language, code: kind === 'sql' ? 'SELECT 1' : 'print("")', setup })
      .then((r) => live && r.state && setTables(tablesOf(r.state)))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open, canRun, kind, setup])
  if (!data) return null
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface px-5 py-3" data-example-data>
      <button type="button" className="flex items-center gap-2 text-left text-[0.92rem] font-semibold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Database className="size-4 text-accent" /> Example database: {data.name} <span className="min-w-0 flex-1 truncate font-normal text-muted">{data.about}</span>
        <span className="font-normal text-accent">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <>
          <p className="text-[0.86rem] text-muted">It’s made fresh for every run, so you can’t break it. {variantCount(walk, uses) > 1 && 'Your answer is also tried on different data.'}</p>
          {tables ? (
            tables.map((t) => (
              <div key={t.name} className="flex flex-col gap-1">
                <div className="font-mono text-[0.85rem] font-semibold">{t.name}</div>
                <ResultTable table={t.table} />
              </div>
            ))
          ) : (
            <CodeEditor value={setup} language={walk.language} readOnly maxHeight="360px" label="Example database" />
          )}
        </>
      )}
    </div>
  )
}
function tablesOf(state: string): { name: string; table: RunTable }[] {
  const text = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'number' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))
  const list = JSON.parse(state) as ({ name: string; columns: string[]; rows: unknown[][] } | [string, Record<string, unknown>[]])[]
  return list.map((t) => {
    if (!Array.isArray(t)) return { name: t.name, table: { columns: t.columns, rows: t.rows.map((r) => r.map(text)) } }
    const columns = [...new Set(t[1].flatMap((d) => Object.keys(d)))]
    return { name: t[0], table: { columns, rows: t[1].map((d) => columns.map((c) => text(d[c]))) } }
  })
}

/** Whether its code runs on this device, and getting what does. */
function RunState({ walk, canRun }: { walk: Walkthrough; canRun: boolean }) {
  const addon = addonFor(walk.language)
  if (!addon) return null
  if (lacksData(walk)) return <p className="text-[0.88rem] text-muted">This was written before walkthroughs came with an example database, so its code can’t run. Write it again from the week page to get one.</p>
  return canRun ? (
    <p className="flex items-center gap-2 text-[0.88rem] text-good">
      <Play className="size-4" /> Your code runs on this device.
    </p>
  ) : (
    <Button size="sm" variant="soft" onClick={() => void offerAddons([addon], `This walkthrough’s code is ${walk.language}.`)}>
      <Download className="size-4" /> Get the {CODE_ADDONS[addon].label} add-on to run your code
    </Button>
  )
}

/** The exercise itself: an editor, the blanks or an output box, with checking. */
function ExerciseView({
  walk,
  variant,
  canRun,
  weekId,
  topicId,
  step,
  index,
  exercise: e,
  language,
  attempt: a,
  setAttempt,
  onRight,
  scoped = false
}: {
  walk: Walkthrough
  /** Which set of its database's data is shown this time. */
  variant: number
  /** The add-on for its language is on this device, so answers are run. */
  canRun: boolean
  weekId: string
  topicId?: string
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
  const run = (r: Parameters<typeof api.code.run>[0]) => api.code.run(r)
  // What the saved answer does, worked out once (null: running can't mark this one).
  const expected = useRef<Promise<RunResult[] | null> | null>(null)
  const want = () => (expected.current ??= isCodeExercise(e) ? expectedRuns(walk, e, run).catch(() => null) : Promise.resolve(null))
  // Got ready while you write, so checking is quick.
  useEffect(() => {
    expected.current = null
    if (canRun) void want()
  }, [canRun, e])
  const done = (c: QuickCheck, m?: Partial<Pick<RunMark, 'got' | 'want'>>) => {
    setAttempt({ check: c, running: false, ran: m?.got ?? null, want: c.ok ? null : (m?.want ?? null) })
    if (c.ok) onRight()
  }
  const check = async () => {
    if (a.running) return
    const quick = e.kind === 'predict' ? checkOutput(e.output, a.output) : e.kind === 'fill' ? checkBlanks(e.blanks, a.blanks, language) : checkCode(e, a.code, language)
    const empty = isCodeExercise(e) ? !a.code.trim() || a.code === starterOf(e) : e.kind === 'predict' ? !a.output.trim() : false
    if (!canRun || empty || (quick.ok && !isCodeExercise(e))) return done(quick)
    setAttempt({ running: true, check: null, ran: null, want: null })
    try {
      if (isCodeExercise(e)) {
        const w = await want()
        if (!w) return done(quick)
        const m = await markCode(walk, e, a.code, w, run, variant)
        return done(m.check, m)
      }
      if (e.kind === 'predict') {
        const m = await markPredict(walk, e, a.output, run)
        return done(m?.check.ok ? { ...m.check, message: 'Right: that’s what it prints when it runs.' } : quick)
      }
      const m = await markBlanks(walk, e, a.blanks, run, variant)
      return done(m?.check.ok ? m.check : quick)
    } catch {
      done(quick)
    }
  }
  /** Run it without marking it. */
  const tryIt = async () => {
    if (a.running) return
    setAttempt({ running: true, check: null, ran: null, want: null })
    try {
      setAttempt({ running: false, ran: await run(programFor(walk, e, a.code, variant)) })
    } catch (err) {
      setAttempt({ running: false })
      toast(errorText(err), 'bad')
    }
  }
  const review = async () => {
    if (!isCodeExercise(e)) return
    setAttempt({ reviewing: true, review: null })
    try {
      const r = await api.courses.reviewCode({ weekId, ...(topicId ? { topicId } : {}), step, exercise: index, code: a.code })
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
        void check()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const c = a.check
  return (
    <div ref={box} className="flex flex-col gap-4">
      {walk.databases && e.kind !== 'predict' && <ExampleData walk={walk} uses={e} variant={variant} canRun={canRun} />}
      {isCodeExercise(e) && (
        <CodeEditor value={a.code} onChange={(code) => setAttempt({ code, check: null, ran: null, want: null })} language={language} minHeight={e.kind === 'scratch' ? '96px' : '160px'} maxHeight="520px" label="Your code" />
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
        <Button variant="primary" onClick={() => void check()} disabled={a.running}>
          {a.running && <Loader2 className="size-4 animate-spin" />} {a.running ? 'Running…' : 'Check'} {!IS_MOBILE && <Kbd className="ml-1 border-current/30">{keyLabel('⌘↩')}</Kbd>}
        </Button>
        {isCodeExercise(e) && canRun && (
          <Button variant="soft" onClick={() => void tryIt()} disabled={a.running || !a.code.trim()} title="Run your code without marking it">
            <Play className="size-4" /> Run
          </Button>
        )}
        {isCodeExercise(e) && (
          <Button variant="soft" onClick={() => void review()} disabled={a.reviewing || !a.code.trim()} title="Claude reads your code properly: whether it works, what it prints and what to fix">
            {a.reviewing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {a.reviewing ? 'Claude is reading it…' : 'Ask Claude to review'}
          </Button>
        )}
        <span className="flex-1" />
        {isCodeExercise(e) && a.code !== starterOf(e) && (
          <Button size="sm" variant="ghost" onClick={() => setAttempt({ code: starterOf(e), check: null, review: null, ran: null, want: null })}>
            <RotateCcw className="size-4" /> Start again
          </Button>
        )}
        {/* The website has no AI. */}
        {!IS_SITE && (
          <Button size="sm" variant={a.helping ? 'soft' : 'ghost'} onClick={() => setAttempt({ helping: !a.helping })} title="Ask Claude: a hint, the idea explained another way, what’s wrong with yours, or anything else">
            <MessageCircleQuestion className="size-4" /> Ask for help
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
          {isCodeExercise(e) && !a.ran && !a.review && !a.reviewing && <div className="mt-2 text-[0.85rem] text-muted">This only looks for the key parts; it doesn’t run your code. Ask Claude to review it for a proper check.</div>}
        </div>
      )}

      {a.ran && <RanBox result={a.ran} label={isCodeExercise(e) ? 'What your code does' : 'What it does'} />}
      {a.want && a.ran?.ok && <RanBox result={a.want} label="What it should do" />}

      {a.review && <Review review={a.review} code={a.code} />}

      {a.answer && (
        <div className="pop-in flex flex-col gap-2">
          <h3 className="text-[0.78rem] font-semibold tracking-wide text-muted uppercase">Answer</h3>
          {isCodeExercise(e) && <CodeEditor value={e.solution} language={language} readOnly label="Answer" />}
          {e.kind === 'predict' && <OutputBox label="It prints" text={e.output} tone="good" />}
          {e.kind === 'fill' && <p className="text-[0.92rem] text-muted">The answers are filled in above.</p>}
        </div>
      )}

      {a.helping && <WalkHelp weekId={weekId} topicId={topicId} step={step} index={index} exercise={e} attempt={a} setAttempt={setAttempt} />}
    </div>
  )
}

/** What you've got so far, for Claude to read (code with its lines numbered). */
function attemptText(e: Exercise, a: Attempt): string {
  if (isCodeExercise(e)) {
    if (!a.code.trim() || a.code === starterOf(e)) return ''
    return '```\n' + a.code.replace(/\r\n?/g, '\n').split('\n').map((l, i) => `${String(i + 1).padStart(3)}| ${l}`).join('\n') + '\n```'
  }
  if (e.kind === 'fill') return a.blanks.some((b) => b.trim()) ? a.blanks.map((b, i) => `Blank ${i + 1}: ${b.trim() || '(empty)'}`).join('\n') : ''
  if (e.kind === 'predict') return a.output.trim() ? `I think it prints:\n${a.output}` : ''
  return ''
}

/** How it went when you checked or ran it, for Claude to read. */
function resultText(a: Attempt): string {
  const out: string[] = []
  if (a.check) out.push([a.check.message, ...(a.check.missing ?? []).map((m) => `Missing: ${m}`)].join('\n'))
  if (a.ran) out.push(a.ran.ok ? `Running it printed:\n${a.ran.output || '(nothing)'}` : `Running it failed:\n${a.ran.error ?? ''}`)
  if (a.want && a.ran?.ok) out.push(`It should print:\n${a.want.output}`)
  if (a.review) out.push(`Your review said: ${a.review.feedback}`)
  return out.join('\n\n')
}

/**
 * Asking Claude for help with an exercise: quick asks (a hint, the idea
 * explained another way, what's wrong with yours, the answer explained) or
 * your own question, as a conversation that knows the step, the exercise and
 * what you've written.
 */
function WalkHelp({ weekId, topicId, step, index, exercise: e, attempt: a, setAttempt }: { weekId: string; topicId?: string; step: number; index: number; exercise: Exercise; attempt: Attempt; setAttempt: (p: Partial<Attempt>) => void }) {
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  // The latest turns, read when each reply streams in (setAttempt merges into the attempt as it is then).
  const msgs = useRef(a.help)
  msgs.current = a.help
  const set = (help: HelpMsg[]) => {
    msgs.current = help
    setAttempt({ help })
  }
  const attempt = attemptText(e, a)
  const ask = async (what: string, label: string) => {
    if (busy) return
    const history = msgs.current.filter((m) => !m.error && !m.streaming).map(({ role, content }) => ({ role, content }))
    const before = [...msgs.current, { role: 'me' as const, content: label }]
    set([...before, { role: 'tutor', content: '', streaming: true }])
    setBusy(true)
    try {
      const r = await streamCall(
        (streamId) => api.courses.walkHelp({ weekId, ...(topicId ? { topicId } : {}), step, exercise: index, ask: what, attempt, result: resultText(a), history, streamId }),
        (full) => set([...before, { role: 'tutor', content: full, streaming: true }])
      )
      set([...before, { role: 'tutor', content: r.text }])
    } catch (err) {
      set([...before, { role: 'tutor', content: errorText(err), error: true }])
    } finally {
      setBusy(false)
    }
  }
  const send = () => {
    const q = input.trim()
    if (!q || busy) return
    setInput('')
    void ask(q, q)
  }
  const quick: { id: string; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'hint', label: 'Give me a hint', icon: <Lightbulb className="size-4" />, show: true },
    { id: 'explain', label: 'Explain it another way', icon: <BookOpen className="size-4" />, show: true },
    { id: 'wrong', label: 'What’s wrong with mine?', icon: <Bug className="size-4" />, show: !!attempt },
    { id: 'answer', label: 'Walk me through the answer', icon: <Eye className="size-4" />, show: true }
  ]
  return (
    <div className="pop-in flex flex-col gap-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-4" data-walk-help>
      <div className="flex items-center gap-2 text-[0.9rem] font-semibold">
        <Sparkles className="size-4 text-accent" /> Ask Claude
        <span className="flex-1" />
        <button className="text-muted hover:text-ink" onClick={() => setAttempt({ helping: false })} aria-label="Close help">
          <X className="size-4" />
        </button>
      </div>
      {a.help.length > 0 && (
        <div className="flex flex-col gap-2.5">
          {a.help.map((m, i) =>
            m.role === 'me' ? (
              <div key={i} className="max-w-[85%] self-end rounded-xl bg-accent px-3 py-2 text-[0.92rem] text-accent-ink">
                {m.content}
              </div>
            ) : (
              <div key={i} className={cx('rounded-xl bg-surface px-4 py-3', m.error && 'text-bad')}>
                {m.content ? <Markdown>{m.content}</Markdown> : <Dots />}
              </div>
            )
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {quick
          .filter((q) => q.show)
          .map((q) => (
            <Button key={q.id} size="sm" variant="outline" disabled={busy} onClick={() => void ask(q.id, q.label)}>
              {q.icon} {q.label}
            </Button>
          ))}
      </div>
      <div className="flex items-end gap-2">
        <Textarea
          rows={1}
          value={input}
          onChange={(ev) => setInput(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' && !ev.shiftKey && !ev.metaKey && !ev.ctrlKey) {
              ev.preventDefault()
              send()
            }
          }}
          placeholder="Or ask anything about this step…"
          className="min-h-0 flex-1 resize-none"
        />
        <Button variant="primary" onClick={send} disabled={busy || !input.trim()} aria-label="Send">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </Button>
      </div>
    </div>
  )
}

/** Code with gaps to type into. */
export function FillBlanks({ code, blanks, values, right, reveal, onChange }: { code: string; blanks: { answer: string; accept: string[] }[]; values: string[]; right?: boolean[]; reveal: boolean; onChange: (v: string[]) => void }) {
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
