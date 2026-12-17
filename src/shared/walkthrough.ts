import { z } from 'zod'

// Coding walkthroughs: for a coding course, each week can have a walkthrough
// of its code, a bit like a W3Schools chapter. It's a run of short steps: each
// explains one idea, shows a small example with what it prints, then asks you
// to have a go yourself. Every step comes with two exercises of different
// kinds and one is picked at random each time, so going through it again isn't
// the same. Each step also has a few from-scratch drills: small pieces of code
// written from memory into an empty editor ("print Hello in Haskell"). One of
// them can come up in the random pick, and "From scratch" mode asks you all of
// them instead. Fill-the-blanks and predict-the-output are marked by the app;
// code you write is checked for the key pieces straight away, and Claude can
// review it properly when you ask.

export const EXERCISE_KINDS = ['write', 'fill', 'fix', 'predict', 'scratch'] as const
export type ExerciseKind = (typeof EXERCISE_KINDS)[number]
export const isExerciseKind = (v: unknown): v is ExerciseKind => typeof v === 'string' && (EXERCISE_KINDS as readonly string[]).includes(v)

export const EXERCISE_INFO: Record<ExerciseKind, { label: string; about: string }> = {
  write: { label: 'Write it yourself', about: 'Write the code, from the start you’re given (or a blank editor).' },
  fill: { label: 'Fill in the blanks', about: 'Type what goes in each gap.' },
  fix: { label: 'Fix the bug', about: 'This code has a mistake in it. Find it and fix it.' },
  predict: { label: 'Predict the output', about: 'Read the code and type exactly what it prints.' },
  scratch: { label: 'From scratch', about: 'Write a small piece of code from memory, with nothing to start from. A line or a few lines is fine; it doesn’t have to be a whole program unless the task says so.' }
}

/** Kinds where you type code into an editor (checked for key pieces, and Claude can review). */
export type CodeExercise = Extract<Exercise, { kind: 'write' | 'fix' | 'scratch' }>
export const isCodeExercise = (e: Exercise): e is CodeExercise => e.kind === 'write' || e.kind === 'fix' || e.kind === 'scratch'
/** The code an exercise's editor starts with. */
export const starterOf = (e: Exercise): string => (e.kind === 'write' || e.kind === 'fix' ? e.starter : '')

/** Something a right answer has to contain (any one of `any`), or must not contain, and what it means in words. */
export const CodeCheck = z.object({ any: z.array(z.string()).default([]), why: z.string().default('') })
export type CodeCheck = z.infer<typeof CodeCheck>

// For running it (see ./codeMark): example data added to the walkthrough's, what's typed in while it runs, and for code you write, a
// program with {{code}} where your answer goes, which shows what it does ('' when the code already does by itself).
const exerciseBase = { task: z.string(), hint: z.string().default(''), setup: z.string().default('').optional(), stdin: z.string().default('').optional(), run: z.string().default('').optional(), db: z.string().default('').optional() }
// Kept loose on purpose: one bad exercise shouldn't throw away a whole walkthrough. cleanWalkthrough() drops the ones that can't be used.
export const AiExercise = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('write'), ...exerciseBase, starter: z.string().default(''), solution: z.string(), must: z.array(CodeCheck).default([]), must_not: z.array(CodeCheck).default([]) }),
  z.object({ kind: z.literal('fix'), ...exerciseBase, starter: z.string(), solution: z.string(), must: z.array(CodeCheck).default([]), must_not: z.array(CodeCheck).default([]) }),
  z.object({ kind: z.literal('fill'), ...exerciseBase, code: z.string(), blanks: z.array(z.object({ answer: z.string(), accept: z.array(z.string()).default([]) })).default([]) }),
  z.object({ kind: z.literal('predict'), ...exerciseBase, code: z.string(), output: z.string() }),
  z.object({ kind: z.literal('scratch'), ...exerciseBase, solution: z.string(), must: z.array(CodeCheck).default([]), must_not: z.array(CodeCheck).default([]) })
])
export type Exercise = z.infer<typeof AiExercise>

export const AiWalkStep = z.object({
  title: z.string(),
  /** The week's topic it belongs to, by title. */
  topic: z.string().default(''),
  /** What it teaches, in Markdown (with a Code | What it does table for the example). */
  explain: z.string(),
  /** The worked example. */
  code: z.string().default(''),
  /** The example database its example runs on, by name. */
  db: z.string().default('').optional(),
  /** What the example prints (empty when it prints nothing). */
  output: z.string().default(''),
  exercises: z.array(AiExercise).default([])
})
export type WalkStep = z.infer<typeof AiWalkStep>

/**
 * An example database: the code that makes it, then different sets of data for
 * it. You get one set at random, and an answer has to work on them all.
 */
export const ExampleDb = z.object({ name: z.string(), about: z.string().default(''), setup: z.string().default(''), variants: z.array(z.string()).default([]) })
export type ExampleDb = z.infer<typeof ExampleDb>

export const AiWalkthrough = z.object({
  language: z.string().default(''),
  title: z.string().default(''),
  intro: z.string().default(''),
  /** The example databases its code runs on (SQL, MongoDB and the like). Claude makes new ones for each walkthrough. */
  databases: z.array(ExampleDb).optional(),
  steps: z.array(AiWalkStep).min(1)
})
export type AiWalkthrough = z.infer<typeof AiWalkthrough>

/** Where you've got to: the step you're on, and the steps you've done (by index). */
export interface WalkProgress {
  step: number
  done: number[]
  /** When it was last saved, so syncing keeps the place from the device you used last (missing before 1.33). */
  at?: string
}

/** A week's coding walkthrough, as saved on the week. */
export interface Walkthrough extends AiWalkthrough {
  written_at: string
  progress: WalkProgress
}

export const emptyWalkProgress = (): WalkProgress => ({ step: 0, done: [] })

/** Claude's review of code you wrote. */
export const CodeReviewOut = z.object({
  pass: z.boolean(),
  /** What the code would print if you ran it ("" if it wouldn't compile or prints nothing). */
  output: z.string().default(''),
  issues: z.array(z.object({ line: z.number().int().nullable().default(null), problem: z.string(), fix: z.string().default('') })).default([]),
  feedback: z.string().default('')
})
export type CodeReviewOut = z.infer<typeof CodeReviewOut>

/** How many steps a walkthrough is asked for, and the most kept. */
export const WALK_STEPS = { min: 5, max: 10, keep: 14 }

/** A blank in a fill-the-blanks exercise: three or more underscores. */
export const BLANK_RE = /_{3,}/g
export const blankCount = (code: string): number => (code.match(BLANK_RE) ?? []).length

const trimLines = (s: string) => s.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')
const has = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0

/** An exercise that can be asked as it is, tidied; null when it can't. */
export function cleanExercise(e: Exercise): Exercise | null {
  if (!has(e.task)) return null
  const checks = (cs: CodeCheck[]) => cs.map((c) => ({ any: c.any.filter(has), why: c.why.trim() })).filter((c) => c.any.length)
  switch (e.kind) {
    case 'write':
      return has(e.solution) ? { ...e, starter: trimLines(e.starter), solution: trimLines(e.solution), must: checks(e.must), must_not: checks(e.must_not) } : null
    case 'fix': {
      if (!has(e.starter) || !has(e.solution)) return null
      // A "bug" that's the same as the fix has nothing to find.
      if (squash(e.starter) === squash(e.solution)) return null
      return { ...e, starter: trimLines(e.starter), solution: trimLines(e.solution), must: checks(e.must), must_not: checks(e.must_not) }
    }
    case 'fill': {
      const n = blankCount(e.code)
      const blanks = e.blanks.map((b) => ({ answer: b.answer.trim(), accept: b.accept.filter(has).map((a) => a.trim()) }))
      // Every gap needs an answer, and every answer a gap.
      if (!n || n !== blanks.length || blanks.some((b) => !b.answer)) return null
      return { ...e, code: trimLines(e.code), blanks }
    }
    case 'predict':
      return has(e.code) && typeof e.output === 'string' ? { ...e, code: trimLines(e.code), output: trimLines(e.output) } : null
    case 'scratch':
      return has(e.solution) ? { ...e, solution: trimLines(e.solution), must: checks(e.must), must_not: checks(e.must_not) } : null
    default:
      return null
  }
}

/** How many example databases a walkthrough keeps, and sets of data for each. */
const DATABASES_MAX = 8
const DB_VARIANTS_MAX = 3

/** How many from-scratch drills a step keeps. */
export const SCRATCH_MAX = 3

/** A step's from-scratch drills, by their index in its exercises. */
export const scratchIndexes = (exercises: Exercise[]): number[] => exercises.flatMap((e, i) => (e.kind === 'scratch' ? [i] : []))
/**
 * What the random pick chooses from: the step's other exercises and its first
 * from-scratch drill, so drills come up about as often as any other kind.
 */
export const mixedIndexes = (exercises: Exercise[]): number[] => {
  const first = exercises.findIndex((e) => e.kind === 'scratch')
  return exercises.flatMap((e, i) => (e.kind !== 'scratch' || i === first ? [i] : []))
}

/** Claude's walkthrough with what can't be used dropped: a step needs something to read and at least one exercise. */
export function cleanWalkthrough(w: AiWalkthrough): AiWalkthrough {
  const steps = w.steps
    .map((s) => {
      const seen = new Set<ExerciseKind>()
      const usable = s.exercises.map(cleanExercise).filter((e): e is Exercise => !!e)
      // At most one exercise of each other kind per step, so the random pick is always a different kind; then its drills.
      const exercises = [
        ...usable.filter((e) => e.kind !== 'scratch' && !seen.has(e.kind) && !!seen.add(e.kind)).slice(0, 2),
        ...usable.filter((e) => e.kind === 'scratch').slice(0, SCRATCH_MAX)
      ]
      return { ...s, title: s.title.trim(), topic: s.topic.trim(), explain: s.explain.trim(), code: trimLines(s.code), output: trimLines(s.output), exercises }
    })
    .filter((s) => s.title && s.explain && s.exercises.length)
    .slice(0, WALK_STEPS.keep)
  const databases = (w.databases ?? [])
    .map((d) => ({ name: d.name.trim(), about: d.about.trim(), setup: trimLines(d.setup), variants: d.variants.map(trimLines).filter(has).slice(0, DB_VARIANTS_MAX) }))
    .filter((d, i, all) => d.name && (d.setup || d.variants.length) && all.findIndex((x) => x.name === d.name) === i)
    .slice(0, DATABASES_MAX)
  return { language: w.language.trim(), title: w.title.trim(), intro: w.intro.trim(), ...(databases.length ? { databases } : {}), steps }
}

// ---------------------------------------------------------------------------
// Checking your answers (no AI)

/** Code with every bit of whitespace taken out, for comparing pieces of code however they're spaced. */
export const squash = (s: string): string => s.replace(/\s+/g, '')
/** The same, ignoring capitals outside quotes where the language does (SQL: select and SELECT are the same). */
const squashFor = (language: string) =>
  /\bsql\b|mysql|sqlite|postgres|mariadb/i.test(language) ? (s: string) => squash(s.split(/('(?:[^']|'')*'|"[^"]*")/).map((x, i) => (i % 2 ? x : x.toLowerCase())).join('')) : squash

export interface QuickCheck {
  /** Right (or, for code you wrote, every key piece is there). */
  ok: boolean
  /** Close but not exact (output right apart from spacing). */
  close?: boolean
  /** One line to show. */
  message: string
  /** For fill-the-blanks: which gaps are right. */
  blanks?: boolean[]
  /** For code you wrote: what's there, and what's missing or shouldn't be there. */
  found?: string[]
  missing?: string[]
}

/** What a program prints, compared line by line (trailing spaces and blank lines at the end don't count). */
export function checkOutput(expected: string, got: string): QuickCheck {
  const lines = (s: string) => trimLines(s).split('\n').map((l) => l.replace(/\s+$/, ''))
  const a = lines(expected)
  const b = lines(got)
  if (a.length === b.length && a.every((l, i) => l === b[i])) return { ok: true, message: 'Exactly right.' }
  if (squash(expected) === squash(got)) return { ok: true, close: true, message: 'Right, apart from the spacing. Check the spaces and line breaks.' }
  if (squash(expected).toLowerCase() === squash(got).toLowerCase()) return { ok: false, close: true, message: 'Nearly: the capital letters aren’t quite right.' }
  return { ok: false, message: 'Not quite. Trace through the code again line by line.' }
}

/** Your answers to the blanks, each compared with its answer (and the alternatives) however it's spaced. */
export function checkBlanks(blanks: { answer: string; accept: string[] }[], answers: string[], language = ''): QuickCheck {
  const sq = squashFor(language)
  const right = blanks.map((b, i) => [b.answer, ...b.accept].some((x) => sq(x) === sq(answers[i] ?? '')))
  const n = right.filter(Boolean).length
  if (n === blanks.length) return { ok: true, message: blanks.length === 1 ? 'Right.' : `All ${blanks.length} right.`, blanks: right }
  return { ok: false, message: `${n} of ${blanks.length} right.`, blanks: right }
}

const label = (c: CodeCheck) => c.why || c.any.map((x) => `\`${x}\``).join(' or ')

/**
 * Code you wrote, checked for the key pieces a right answer has (and none it
 * shouldn't), however it's spaced. Rough on purpose: it can't run your code,
 * so it only says the key parts are there. Ask Claude for a proper review.
 */
export function checkCode(e: CodeExercise, code: string, language = ''): QuickCheck {
  const sq = squashFor(language)
  const c = sq(code)
  if (!c) return { ok: false, message: 'Write some code first.', found: [], missing: [] }
  if (e.kind === 'fix' && c === sq(e.starter)) return { ok: false, message: 'That’s the code as it was: find the bug and change it.', found: [], missing: [] }
  const hit = (k: CodeCheck) => k.any.some((x) => c.includes(sq(x)))
  const found = e.must.filter(hit).map(label)
  const missing = [...e.must.filter((k) => !hit(k)).map(label), ...e.must_not.filter(hit).map((k) => `Shouldn’t have: ${label(k)}`)]
  // Nothing to check against (Claude gave no key pieces): the same as the answer counts.
  if (!e.must.length && !e.must_not.length) {
    const same = c === sq(e.solution)
    return { ok: same, message: same ? 'Matches the answer.' : 'Can’t check this one quickly. Ask Claude to review it.', found, missing }
  }
  if (!missing.length) return { ok: true, message: 'Looks right: the key parts are all there. Ask Claude for a full review if you want to be sure.', found, missing }
  return { ok: false, message: `${missing.length === 1 ? 'One thing' : `${missing.length} things`} to look at.`, found, missing }
}

/** Pick which of a step's exercises to show this time (at random). */
export const pickExercise = (n: number, rand = Math.random): number => (n > 1 ? Math.floor(rand() * n) : 0)

/** The language name CodeMirror knows it by ("C++" → "cpp"), for highlighting. */
export function editorLanguage(lang: string): string {
  const l = lang.trim().toLowerCase()
  const map: Record<string, string> = { 'c++': 'C++', cpp: 'C++', c: 'C', 'c#': 'C#', csharp: 'C#', js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript', py: 'Python', python: 'Python', java: 'Java', kotlin: 'Kotlin', go: 'Go', golang: 'Go', rust: 'Rust', sql: 'SQL', php: 'PHP', ruby: 'Ruby', swift: 'Swift', haskell: 'Haskell', r: 'R', matlab: 'Octave', bash: 'Shell', shell: 'Shell', html: 'HTML', css: 'CSS', scala: 'Scala', verilog: 'Verilog', vhdl: 'VHDL', lua: 'Lua', perl: 'Perl', dart: 'Dart' }
  return map[l] ?? lang.trim()
}
