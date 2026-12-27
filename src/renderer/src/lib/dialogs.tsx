import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Check } from 'lucide-react'
import { NOTE_LEVELS, NOTE_LEVEL_INFO, QUICK_MINUTES, WEEK_TEST_INFO, WEEK_TEST_LEVELS, clampMinutes, isWeekTestLevel, type NoteLevel, type WeekTestLevel } from '@shared/course'
import { Button, Input, Modal, Select, Textarea, Toggle, cx } from '../components/ui'
import { ExamModelPick } from '../components/ModelPick'

interface Ask {
  title: string
  label?: string
  initial?: string
  confirmText?: string
  danger?: boolean
  /**
   * "confirm" shows only a message; "text" asks for a string; "choose" picks from
   * options; "plan" asks whether to plan, with the level(s) of coverage to write
   * at and optional instructions; "write" picks
   * levels of detail, with optional instructions; "weektest" picks a test's
   * difficulty, with optional instructions.
   */
  kind: 'text' | 'confirm' | 'choose' | 'plan' | 'write' | 'levels' | 'weektest' | 'pick' | 'instructions'
  message?: string
  /** For "levels": the levels there are to pick from, with a note on each (how many topics have it). */
  only?: NoteLevel[]
  notes?: Partial<Record<NoteLevel, string>>
  options?: { value: string; label: string }[]
  /** For "write": levels ticked to start with, whether more than one can be picked, and levels already written. */
  levels?: NoteLevel[]
  multi?: boolean
  written?: NoteLevel[]
  /** For "write" and "plan": quick revision's time per topic to start with (empty for the usual). */
  minutes?: number
  /** For "write": also offer a coding walkthrough of the week(s), ticked or not to start with, with a note after it. */
  coding?: { on: boolean; note?: string }
  cancelText?: string
  /** A third button (for "confirm"), between Cancel and the main one. */
  altText?: string
  placeholder?: string
  /** For "weektest": the difficulty picked to start with. */
  testLevel?: WeekTestLevel
  /** For "pick": a checklist, in groups, each ticked or not to start with. */
  picks?: PickItem[]
  /** For "pick": the main button's text for how many are ticked. */
  pickText?: (n: number) => string
  resolve: (v: string | null) => void
}

const useDialog = create<{ ask: Ask | null; set: (a: Ask | null) => void }>((set) => ({ ask: null, set: (ask) => set({ ask }) }))

export function askText(title: string, opts: { label?: string; initial?: string; confirmText?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ title, kind: 'text', ...opts, resolve }))
}
/** Just optional instructions, before Claude writes something. '' when none are typed; null when cancelled. */
export function askInstructions(title: string, opts: { message?: string; placeholder?: string; confirmText?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ title, kind: 'instructions', ...opts, resolve }))
}
export function confirmDialog(title: string, message?: string, opts: { confirmText?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => useDialog.getState().set({ title, kind: 'confirm', message, ...opts, resolve: (v) => resolve(v !== null) }))
}
/** Confirm with a second way on (like "Somewhere else…"): 'ok', 'alt', or null when cancelled. */
export function confirmOrElse(title: string, message: string, opts: { confirmText: string; altText: string }): Promise<'ok' | 'alt' | null> {
  return new Promise((resolve) => useDialog.getState().set({ title, kind: 'confirm', message, ...opts, resolve: (v) => resolve(v === 'alt' ? 'alt' : v === null ? null : 'ok') }))
}
export function chooseDialog(title: string, options: { value: string; label: string }[], opts: { label?: string; confirmText?: string; initial?: string; message?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ title, kind: 'choose', options, ...opts, resolve }))
}

export interface PickItem {
  value: string
  label: string
  /** A short note after it, like "already on the marketplace". */
  note?: string
  /** Items with the same group are listed under it. */
  group?: string
  on: boolean
}

/** Tick which of these to go ahead with: the values ticked, or null when cancelled. */
export function pickDialog(title: string, picks: PickItem[], opts: { message?: string; confirmText?: (n: number) => string } = {}): Promise<string[] | null> {
  return new Promise((resolve) =>
    useDialog.getState().set({
      title,
      kind: 'pick',
      message: opts.message,
      picks,
      pickText: opts.confirmText,
      resolve: (v) => resolve(v === null ? null : (JSON.parse(v) as string[]))
    })
  )
}

/** The end-of-week test choice the plan dialog last had: off, or a difficulty. */
const PLAN_TEST_KEY = 'studywise.planTest'
const lastPlanTest = (): { on: boolean; level: WeekTestLevel } => {
  try {
    const v = JSON.parse(localStorage.getItem(PLAN_TEST_KEY) ?? '{}') as { on?: boolean; level?: string }
    return { on: !!v.on, level: isWeekTestLevel(v.level) ? v.level : 'medium' }
  } catch {
    return { on: false, level: 'medium' }
  }
}

/**
 * Ask before planning a week. Resolves to the instructions typed (maybe empty)
 * and whether to also write an end-of-week test (null, or its difficulty), to
 * plan now; or null to leave it for later.
 */
export function askPlan(
  title: string,
  opts: { message?: string; confirmText?: string; cancelText?: string; danger?: boolean; placeholder?: string; levels?: NoteLevel[]; minutes?: number } = {}
): Promise<{ instructions: string; test: WeekTestLevel | null; levels: NoteLevel[]; minutes?: number } | null> {
  return new Promise((resolve) =>
    useDialog.getState().set({
      title,
      kind: 'plan',
      confirmText: 'Plan topics',
      cancelText: 'Not now',
      multi: true,
      ...opts,
      levels: opts.levels ?? lastLevels(),
      minutes: opts.minutes ?? lastMinutes(),
      resolve: (v) => resolve(v === null ? null : (JSON.parse(v) as { instructions: string; test: WeekTestLevel | null; levels: NoteLevel[]; minutes?: number }))
    })
  )
}

/** Pick the difficulty of an end-of-week test, and optional instructions. Null when cancelled. */
export function askWeekTest(title: string, opts: { message?: string; confirmText?: string; initial?: WeekTestLevel } = {}): Promise<{ difficulty: WeekTestLevel; instructions: string } | null> {
  return new Promise((resolve) =>
    useDialog.getState().set({
      title,
      kind: 'weektest',
      confirmText: 'Write test',
      ...opts,
      initial: undefined,
      testLevel: opts.initial,
      resolve: (v) => resolve(v === null ? null : (JSON.parse(v) as { difficulty: WeekTestLevel; instructions: string }))
    })
  )
}

const LEVELS_KEY = 'studywise.writeLevels'
/** Quick revision's time per topic, as last typed (none: the usual, about 5 minutes). */
const MINUTES_KEY = 'studywise.quickMinutes'
const lastMinutes = (): number | undefined => clampMinutes(localStorage.getItem(MINUTES_KEY))
const lastLevels = (): NoteLevel[] => {
  try {
    const v = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? '[]') as string[]
    const ok = NOTE_LEVELS.filter((l) => v.includes(l))
    return ok.length ? ok : ['standard']
  } catch {
    return ['standard']
  }
}

/**
 * Pick the level(s) of detail to write topics at, and optional instructions.
 * Null when cancelled. With `multi`, several levels can be ticked (each is a
 * separate write, and every level is kept). With `coding`, a coding walkthrough
 * of the week is one more option alongside the levels (and can be the only one
 * ticked, which writes no notes).
 */
export function askWrite(
  title: string,
  opts: {
    message?: string
    confirmText?: string
    levels?: NoteLevel[]
    multi?: boolean
    written?: NoteLevel[]
    notes?: Partial<Record<NoteLevel, string>>
    minutes?: number
    coding?: { on: boolean; note?: string }
    placeholder?: string
    danger?: boolean
  } = {}
): Promise<{ levels: NoteLevel[]; instructions: string; coding: boolean; minutes?: number } | null> {
  return new Promise((resolve) =>
    useDialog.getState().set({
      title,
      kind: 'write',
      confirmText: 'Write',
      multi: true,
      ...opts,
      levels: opts.levels ?? lastLevels(),
      minutes: opts.minutes ?? lastMinutes(),
      resolve: (v) => resolve(v === null ? null : { coding: false, ...(JSON.parse(v) as { levels: NoteLevel[]; instructions: string; coding?: boolean; minutes?: number }) })
    })
  )
}

/**
 * Pick which levels of detail to download, from the ones a week (or several)
 * has. `available` is how many topics have each level. Resolves to the levels
 * picked (every one of them for "All depths"), or null when cancelled.
 */
export function askLevels(title: string, available: Partial<Record<NoteLevel, number>>, opts: { message?: string; confirmText?: string; topics?: number } = {}): Promise<NoteLevel[] | null> {
  const only = NOTE_LEVELS.filter((l) => (available[l] ?? 0) > 0)
  const notes = Object.fromEntries(only.map((l) => [l, opts.topics ? `${available[l]} of ${opts.topics} topic${opts.topics === 1 ? '' : 's'}` : `${available[l]} topic${available[l] === 1 ? '' : 's'}`]))
  return new Promise((resolve) =>
    useDialog.getState().set({
      title,
      kind: 'levels',
      confirmText: 'Download',
      ...opts,
      only,
      notes,
      levels: only,
      resolve: (v) => resolve(v === null ? null : (JSON.parse(v) as NoteLevel[]))
    })
  )
}

/** Easy, medium or hard, each with what it means. */
function TestLevelPicker({ value, onChange }: { value: WeekTestLevel; onChange: (v: WeekTestLevel) => void }) {
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label="Difficulty">
      {WEEK_TEST_LEVELS.map((l) => {
        const on = value === l
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(l)}
            className={cx(
              'flex items-start gap-3 rounded-xl border px-4 py-2.5 text-left transition-colors',
              on ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]'
            )}
          >
            <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <Check className="size-3.5" />}</span>
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{WEEK_TEST_INFO[l].label}</span>
              <span className="block text-[0.86rem] text-muted">{WEEK_TEST_INFO[l].about}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function LevelPicker({ value, onChange, multi, written, only, notes }: { value: NoteLevel[]; onChange: (v: NoteLevel[]) => void; multi: boolean; written: NoteLevel[]; only?: NoteLevel[]; notes?: Partial<Record<NoteLevel, string>> }) {
  return (
    <div className="flex flex-col gap-2" role={multi ? 'group' : 'radiogroup'} aria-label="Level of detail">
      {(only ?? NOTE_LEVELS).map((l) => {
        const on = value.includes(l)
        return (
          <button
            key={l}
            type="button"
            role={multi ? 'checkbox' : 'radio'}
            aria-checked={on}
            onClick={() => onChange(multi ? (on ? value.filter((x) => x !== l) : NOTE_LEVELS.filter((x) => x === l || value.includes(x))) : [l])}
            className={cx(
              'flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
              on ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]'
            )}
          >
            <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center border', multi ? 'rounded-md' : 'rounded-full', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>
              {on && <Check className="size-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{NOTE_LEVEL_INFO[l].label}</span>
              {l === 'standard' && <span className="ml-1.5 text-[0.8rem] text-muted">default</span>}
              {written.includes(l) && <span className="ml-1.5 text-[0.8rem] text-muted">· already written, this replaces it</span>}
              {notes?.[l] && <span className="ml-1.5 text-[0.8rem] text-muted">· {notes[l]}</span>}
              <span className="block text-[0.86rem] text-muted">{NOTE_LEVEL_INFO[l].about}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Quick revision's time: about how long each topic should take. Empty for the usual (about 5 minutes). */
function MinutesField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="-mt-1 flex flex-col gap-1.5 rounded-xl border border-line px-4 py-3">
      <span className="text-[0.84rem] font-medium text-ink/80">Quick revision: about how long should each topic take?</span>
      <span className="flex items-center gap-2">
        <Input
          type="number"
          inputMode="numeric"
          min={QUICK_MINUTES.min}
          max={QUICK_MINUTES.max}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={String(QUICK_MINUTES.default)}
          className="w-24"
          aria-label="Minutes per topic"
          data-quick-minutes
        />
        <span className="text-[0.9rem] text-muted">minutes per topic, notes and questions</span>
      </span>
      <span className="text-[0.8rem] text-muted">Claude fits each topic to this: the main ideas first, then more if there’s time. Leave it empty for the usual, about {QUICK_MINUTES.default} minutes.</span>
    </label>
  )
}

/** The coding walkthrough, as one more thing to write alongside the levels of detail (a week's, or one topic's). */
function CodingOption({ on, onChange, note }: { on: boolean; onChange: (v: boolean) => void; note?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={() => onChange(!on)}
      data-coding-option
      className={cx(
        'flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
        on ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]'
      )}
    >
      <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <Check className="size-3.5" />}</span>
      <span className="min-w-0 flex-1">
        <span className="font-semibold">Coding walkthrough</span>
        {note && <span className="ml-1.5 text-[0.8rem] text-muted">· {note}</span>}
        <span className="block text-[0.86rem] text-muted">
          Step by step through the code, like a W3Schools tutorial, and after each bit you write, fill in, fix or predict code yourself, with drills where you write small pieces from scratch. The language is read from the slides. One AI call each.
        </span>
      </span>
    </button>
  )
}

/** A checklist in groups, with All / None for each group. */
function PickList({ picks, picked, onChange }: { picks: PickItem[]; picked: Set<string>; onChange: (s: Set<string>) => void }) {
  const groups = [...new Set(picks.map((p) => p.group ?? ''))]
  const set = (values: string[], on: boolean) => {
    const next = new Set(picked)
    for (const v of values) {
      if (on) next.add(v)
      else next.delete(v)
    }
    onChange(next)
  }
  return (
    <div className="-mx-1 flex max-h-[50vh] flex-col gap-3 overflow-y-auto px-1">
      {groups.map((g) => {
        const items = picks.filter((p) => (p.group ?? '') === g)
        const all = items.every((p) => picked.has(p.value))
        return (
          <div key={g} className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.84rem] font-medium text-ink/80">{g || 'Weeks'}</span>
              <button type="button" className="text-[0.8rem] font-medium text-accent hover:underline" onClick={() => set(items.map((p) => p.value), !all)}>
                {all ? 'None' : 'All'}
              </button>
            </div>
            {items.map((p) => {
              const on = picked.has(p.value)
              return (
                <label key={p.value} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1 hover:bg-surface-2/60">
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => set([p.value], !on)} />
                  <span className={cx('grid size-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors', on ? 'border-accent bg-accent text-white' : 'border-line')}>{on && <Check className="size-3" />}</span>
                  <span className="min-w-0 flex-1 truncate text-[0.92rem]">{p.label}</span>
                  {p.note && <span className="shrink-0 text-[0.78rem] text-muted">{p.note}</span>}
                </label>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

export function DialogHost() {
  const ask = useDialog((s) => s.ask)
  const set = useDialog((s) => s.set)
  const [value, setValue] = useState('')
  const [levels, setLevels] = useState<NoteLevel[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  // Writing: also a coding walkthrough of the week(s).
  const [codingOn, setCodingOn] = useState(false)
  // Quick revision's time per topic, as typed.
  const [minutes, setMinutes] = useState('')
  // Planning: also write an end-of-week test, and how hard. "weektest" uses the difficulty too.
  const [testOn, setTestOn] = useState(false)
  const [testLevel, setTestLevel] = useState<WeekTestLevel>('medium')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ask) {
      setValue(ask.initial ?? ask.options?.[0]?.value ?? '')
      setLevels(ask.levels ?? ['standard'])
      setPicked(new Set((ask.picks ?? []).filter((p) => p.on).map((p) => p.value)))
      setCodingOn(!!ask.coding?.on)
      setMinutes(ask.minutes ? String(ask.minutes) : '')
      const t = lastPlanTest()
      setTestOn(t.on)
      setTestLevel(ask.testLevel ?? t.level)
      setTimeout(() => ref.current?.select(), 30)
    }
  }, [ask])
  if (!ask) return null
  const close = (v: string | null) => {
    set(null)
    ask.resolve(v)
  }
  // Only with quick revision ticked; remembered for next time (emptied: back to the usual).
  const quickMinutes = () => {
    if (!levels.includes('quick')) return undefined
    const m = clampMinutes(minutes)
    if (m) localStorage.setItem(MINUTES_KEY, String(m))
    else localStorage.removeItem(MINUTES_KEY)
    return m
  }
  const ok = () => {
    if (ask.kind === 'text' && !value.trim()) return
    if (ask.kind === 'write') {
      const coding = !!ask.coding && codingOn
      if (!levels.length && !coding) return
      if (ask.multi && levels.length) localStorage.setItem(LEVELS_KEY, JSON.stringify(levels))
      return close(JSON.stringify({ levels, instructions: value.trim(), coding, minutes: quickMinutes() }))
    }
    if (ask.kind === 'levels') return levels.length ? close(JSON.stringify(levels)) : undefined
    if (ask.kind === 'pick') return picked.size ? close(JSON.stringify((ask.picks ?? []).filter((p) => picked.has(p.value)).map((p) => p.value))) : undefined
    if (ask.kind === 'plan') {
      if (!levels.length) return
      localStorage.setItem(PLAN_TEST_KEY, JSON.stringify({ on: testOn, level: testLevel }))
      localStorage.setItem(LEVELS_KEY, JSON.stringify(levels))
      return close(JSON.stringify({ instructions: value.trim(), test: testOn ? testLevel : null, levels, minutes: quickMinutes() }))
    }
    if (ask.kind === 'weektest') {
      localStorage.setItem(PLAN_TEST_KEY, JSON.stringify({ ...lastPlanTest(), level: testLevel }))
      return close(JSON.stringify({ difficulty: testLevel, instructions: value.trim() }))
    }
    if (ask.kind === 'instructions') return close(value.trim())
    close(ask.kind === 'confirm' ? 'ok' : value.trim())
  }
  const many = ask.kind === 'write' && levels.length > 1
  const walk = ask.kind === 'write' && !!ask.coding && codingOn
  const nothing = (ask.kind === 'write' && !levels.length && !walk) || ((ask.kind === 'levels' || ask.kind === 'plan') && !levels.length)
  return (
    <Modal
      open
      onClose={() => close(null)}
      title={ask.title}
      footer={
        <>
          <Button variant="ghost" onClick={() => close(null)}>
            {ask.cancelText ?? 'Cancel'}
          </Button>
          {ask.altText && <Button onClick={() => close('alt')}>{ask.altText}</Button>}
          <Button variant={ask.danger ? 'danger' : 'primary'} onClick={ok} disabled={nothing || (ask.kind === 'pick' && !picked.size)}>
            {ask.kind === 'pick' && ask.pickText ? ask.pickText(picked.size) : (ask.confirmText ?? 'OK')}
            {many ? ` · ${levels.length} levels` : ''}
            {walk ? (levels.length ? ' + walkthrough' : ' walkthrough') : ''}
            {ask.kind === 'levels' && ask.only && (levels.length === ask.only.length ? ' all depths' : ` · ${levels.length} of ${ask.only.length} depths`)}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          ok()
        }}
        className="flex flex-col gap-3"
      >
        {ask.message && <p className="text-muted">{ask.message}</p>}
        {ask.kind === 'text' && <Input ref={ref} autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={ask.label} />}
        {ask.kind === 'choose' && (
          <Select autoFocus value={value} onChange={(e) => setValue(e.target.value)}>
            {ask.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        )}
        {ask.kind === 'write' && (
          <>
            <div className="text-[0.84rem] font-medium text-ink/80">{ask.coding ? 'What to write (pick one or more)' : ask.multi ? 'Level of detail (pick one or more)' : 'Level of detail'}</div>
            <LevelPicker value={levels} onChange={setLevels} multi={!!ask.multi} written={ask.written ?? []} notes={ask.notes} />
            {levels.includes('quick') && <MinutesField value={minutes} onChange={setMinutes} />}
            {ask.coding && <CodingOption on={codingOn} onChange={setCodingOn} note={ask.coding.note} />}
            {many && <p className="text-[0.84rem] text-muted">Each level is written separately (one AI call each) and all of them are kept. Pick which one to study on the week page.</p>}
          </>
        )}
        {ask.kind === 'levels' && ask.only && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.84rem] font-medium text-ink/80">Depths to download</span>
              <button
                type="button"
                className="text-[0.84rem] font-medium text-accent hover:underline"
                onClick={() => setLevels(levels.length === ask.only!.length ? [ask.only![0]] : ask.only!)}
              >
                {levels.length === ask.only.length ? 'Just one' : 'All depths'}
              </button>
            </div>
            <LevelPicker value={levels} onChange={setLevels} multi written={[]} only={ask.only} notes={ask.notes} />
            <p className="text-[0.84rem] text-muted">A topic that isn’t written at any depth you pick comes in at the depth it has. You can switch depths, or write another, on the week page later.</p>
          </>
        )}
        {ask.kind === 'plan' && (
          <>
            <div className="text-[0.84rem] font-medium text-ink/80">Level of coverage to write it at (pick one or more)</div>
            <LevelPicker value={levels} onChange={setLevels} multi written={[]} />
            {levels.includes('quick') && <MinutesField value={minutes} onChange={setMinutes} />}
            <p className="text-[0.84rem] text-muted">Planning doesn’t write anything yet: this is what Write starts with for this week, and you can change it then.{levels.length > 1 ? ' Each level is written separately and all of them are kept.' : ''}</p>
          </>
        )}
        {ask.kind === 'pick' && ask.picks && <PickList picks={ask.picks} picked={picked} onChange={setPicked} />}
        {ask.kind === 'weektest' && (
          <>
            <div className="text-[0.84rem] font-medium text-ink/80">Difficulty</div>
            <TestLevelPicker value={testLevel} onChange={setTestLevel} />
            <ExamModelPick kind="week" />
          </>
        )}
        {(ask.kind === 'plan' || ask.kind === 'write' || ask.kind === 'weektest' || ask.kind === 'instructions') && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[0.84rem] font-medium text-ink/80">Your instructions (optional)</span>
            <Textarea
              rows={3}
              autoFocus={ask.kind === 'plan'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  ok()
                }
              }}
              placeholder={
                ask.placeholder ??
                (ask.kind === 'plan' ? 'e.g. Skip the guest lecture. Give the recursion examples their own topic.' : ask.kind === 'weektest' ? 'e.g. More questions on recursion. Lots of code-reading questions.' : 'e.g. More code examples. Go really slowly on pointers.')
              }
            />
            <span className="text-[0.8rem] text-muted">These take priority over the usual {ask.kind === 'plan' ? 'planning' : ask.kind === 'weektest' ? 'test-writing' : 'writing'} rules.</span>
          </label>
        )}
        {ask.kind === 'plan' && (
          <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <Toggle checked={testOn} onChange={setTestOn} label="Also write an end-of-week test" />
            <p className="text-[0.84rem] text-muted">Multiple choice only, across the whole week, written once the topics are planned (one more AI call). Take it from the week page when you’ve studied the week.</p>
            {testOn && <TestLevelPicker value={testLevel} onChange={setTestLevel} />}
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
