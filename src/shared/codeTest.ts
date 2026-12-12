import { z } from 'zod'
import type { RunResult } from './codeAddons'
import { addonFor, type CodeAddonId } from './codeAddons'
import { expectedRuns, markBlanks, markCode, markPredict, type Runner } from './codeMark'
import { AiExercise, ExampleDb, checkBlanks, checkCode, checkOutput, cleanExercise, isCodeExercise, starterOf, type Exercise, type QuickCheck, type Walkthrough } from './walkthrough'
import { CODE_MARKS, courseTestMarks, type CodeQuestionAnswer, type CourseTestCode } from './course'
import type { Mark } from './questions'

// Coding tests: questions taken from a course's coding walkthroughs (the
// exercises its steps already have), asked one after another against the clock
// with no help and no answers, then marked together. With the code add-on for
// the language on this device, answers are run and what they do is compared
// with the saved answer, as in a walkthrough; without it, they're checked
// without running. Your goes are kept with your synced settings.

export const CODE_TESTS_SETTING = 'tests.code'

/** The kinds a coding test can ask (all of a walkthrough's). */
export const CODE_TEST_KINDS = ['write', 'fix', 'fill', 'predict', 'scratch'] as const
export type CodeTestKind = (typeof CODE_TEST_KINDS)[number]
export const CODE_TEST_SIZES = [5, 10, 15, 20] as const
/** Minutes; 0 for no time limit. */
export const CODE_TEST_TIMES = [0, 10, 20, 30, 45, 60] as const
/** Goes kept per course. */
export const CODE_TESTS_KEPT = 30

/** A question a coding test can ask: an exercise from a step of a walkthrough. */
export interface CodeSource {
  /** Where it's from: `${weekId}:${topicId|''}:${step}:${index}`. */
  key: string
  weekId: string
  topicId: string | null
  /** The week's label, or the topic's title. */
  from: string
  step: number
  stepTitle: string
  index: number
  walk: Walkthrough
  exercise: Exercise
}

interface WeekLike {
  id: string
  label: string
  walkthrough: Walkthrough | null
  topics: { id: string; plan: { title: string }; content?: { title: string } | null; walkthrough: Walkthrough | null }[]
}

/** Every exercise in a course's walkthroughs (the weeks' and their topics'), in course order. */
export function codeSources(weeks: WeekLike[]): CodeSource[] {
  const out: CodeSource[] = []
  const add = (weekId: string, topicId: string | null, from: string, walk: Walkthrough | null) => {
    if (!walk?.steps.length) return
    walk.steps.forEach((s, step) =>
      s.exercises.forEach((exercise, index) => out.push({ key: `${weekId}:${topicId ?? ''}:${step}:${index}`, weekId, topicId, from, step, stepTitle: s.title, index, walk, exercise }))
    )
  }
  for (const w of weeks) {
    add(w.id, null, w.label, w.walkthrough)
    for (const t of w.topics) add(w.id, t.id, t.content?.title ?? t.plan.title, t.walkthrough)
  }
  return out
}

/** The add-ons a set of questions needs to be run. */
export const addonsFor = (sources: Pick<CodeSource, 'walk'>[]): CodeAddonId[] => [...new Set(sources.map((s) => addonFor(s.walk.language)).filter((x): x is CodeAddonId => !!x))]

/**
 * Picks the questions: of the kinds asked for, from the weeks picked, at most
 * one from each step until every step has had one (so a test covers the
 * course rather than one step five times), in course order.
 */
export function pickCodeQuestions(sources: CodeSource[], o: { weekIds: string[]; kinds: CodeTestKind[]; count: number }, rand: () => number = Math.random): CodeSource[] {
  const pool = sources.filter((s) => (!o.weekIds.length || o.weekIds.includes(s.weekId)) && o.kinds.includes(s.exercise.kind))
  const shuffled = pool.map((s) => ({ s, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.s)
  const picked: CodeSource[] = []
  const steps = new Set<string>()
  const stepOf = (s: CodeSource) => `${s.weekId}:${s.topicId ?? ''}:${s.step}`
  for (const s of shuffled) {
    if (picked.length >= o.count) break
    if (steps.has(stepOf(s))) continue
    steps.add(stepOf(s))
    picked.push(s)
  }
  for (const s of shuffled) {
    if (picked.length >= o.count) break
    if (!picked.includes(s)) picked.push(s)
  }
  const order = new Map(sources.map((s, i) => [s.key, i]))
  return picked.sort((a, b) => order.get(a.key)! - order.get(b.key)!)
}

/** What you put for a question. */
export interface CodeAnswer {
  code: string
  blanks: string[]
  output: string
}
export const blankAnswer = (e: Exercise): CodeAnswer => ({ code: starterOf(e), blanks: e.kind === 'fill' ? e.blanks.map(() => '') : [], output: '' })
/** Nothing put yet (the code as it started counts as nothing). */
export function unanswered(e: Exercise, a: CodeAnswer): boolean {
  if (isCodeExercise(e)) return !a.code.trim() || a.code === starterOf(e)
  if (e.kind === 'fill') return a.blanks.every((b) => !b.trim())
  return !a.output.trim()
}

export interface CodeMarked {
  check: QuickCheck
  /** Whether it was run (or only checked for its key parts). */
  ran: boolean
  got?: RunResult | null
  want?: RunResult | null
}

/**
 * Marks one answer the way a walkthrough does: run and compared when it can be
 * (`run` is null without the add-on), otherwise checked without running.
 */
export async function markCodeAnswer(src: Pick<CodeSource, 'walk' | 'exercise'>, a: CodeAnswer, run: Runner | null, variant = 0): Promise<CodeMarked> {
  const { walk: w, exercise: e } = src
  const lang = w.language
  if (unanswered(e, a)) return { check: { ok: false, message: 'Not answered.' }, ran: false }
  const quick = e.kind === 'predict' ? checkOutput(e.output, a.output) : e.kind === 'fill' ? checkBlanks(e.blanks, a.blanks, lang) : checkCode(e, a.code, lang)
  if (!run || !addonFor(lang) || (quick.ok && !isCodeExercise(e))) return { check: quick, ran: false }
  try {
    if (isCodeExercise(e)) {
      const wants = await expectedRuns(w, e, run)
      if (!wants) return { check: quick, ran: false }
      const m = await markCode(w, e, a.code, wants, run, variant)
      return { check: m.check, ran: true, got: m.got, want: m.check.ok ? null : m.want }
    }
    if (e.kind === 'predict') {
      const m = await markPredict(w, e, a.output, run)
      return m?.check.ok ? { check: { ...m.check, message: 'Right: that’s what it prints when it runs.' }, ran: true, got: m.got } : { check: quick, ran: false }
    }
    const m = await markBlanks(w, e, a.blanks, run, variant)
    return m?.check.ok ? { check: m.check, ran: true } : { check: quick, ran: false }
  } catch {
    return { check: quick, ran: false }
  }
}

/** A finished coding test, as kept (no answers, to keep it small). */
export interface CodeTestGo {
  id: string
  at: string
  score: number
  total: number
  seconds: number
  /** Minutes allowed (0: no limit). */
  minutes: number
  /** Whether answers were run (the add-on was there) for any of it. */
  ran: boolean
  /** What each question was, and whether you got it. */
  questions: { key: string; kind: CodeTestKind; from: string; step: string; ok: boolean }[]
}

/** Your goes, by course, newest last, cleaned of anything that isn't one. */
export function cleanCodeTests(v: unknown): Record<string, CodeTestGo[]> {
  const out: Record<string, CodeTestGo[]> = {}
  if (!v || typeof v !== 'object') return out
  for (const [course, list] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const goes = list.filter((g): g is CodeTestGo => !!g && typeof g === 'object' && typeof g.id === 'string' && typeof g.score === 'number' && typeof g.total === 'number' && Array.isArray(g.questions))
    if (goes.length) out[course] = goes.slice(-CODE_TESTS_KEPT)
  }
  return out
}

/** The best and latest go at a course's coding tests. */
export function codeTestSummary(goes: CodeTestGo[] | undefined): { goes: number; last: CodeTestGo | null; best: CodeTestGo | null } {
  const list = goes ?? []
  const ratio = (g: CodeTestGo) => g.score / Math.max(1, g.total)
  return { goes: list.length, last: list.at(-1) ?? null, best: list.reduce<CodeTestGo | null>((b, g) => (!b || ratio(g) >= ratio(b) ? g : b), null) }
}

// ---------------------------------------------------------------------------
// Coding questions in end-of-course tests and cram papers (see CourseTestCode)

/** What a coding question runs on, in the shape the marking reads. */
export const questionWalk = (q: Pick<CourseTestCode, 'language' | 'databases'>): Walkthrough => ({
  language: q.language,
  title: '',
  intro: '',
  ...(q.databases?.length ? { databases: q.databases } : {}),
  steps: [],
  written_at: '',
  progress: { step: 0, done: [] }
})

/** A coding question Claude wrote, tidied (null when it can't be asked). Only the database it uses is kept with it. */
export function codeQuestionFrom(
  ai: { language: string; exercise: Exercise; marks: number; topic: string },
  databases: ExampleDb[] | undefined,
  fallbackLanguage = ''
): CourseTestCode | null {
  const e = cleanExercise(ai.exercise)
  const language = ai.language.trim() || fallbackLanguage
  if (!e || !language) return null
  const db = databases?.length ? (databases.find((d) => d.name === e.db?.trim()) ?? databases[0]) : null
  const topic = ai.topic.trim()
  return {
    type: 'code',
    q: e.task,
    language,
    exercise: e,
    ...(db ? { databases: [db] } : {}),
    marks: Math.max(CODE_MARKS.min, Math.min(CODE_MARKS.max, Math.round(ai.marks) || CODE_MARKS.usual)),
    ...(e.hint ? { hint: e.hint } : {}),
    ...(topic ? { topic } : {})
  }
}

export const emptyCodeQuestionAnswer = (q: CourseTestCode): CodeQuestionAnswer => ({ type: 'code', ...blankAnswer(q.exercise) })

/** What you put for a coding question, in words (your code, your blanks, or your output). */
export function codeAnswerText(q: CourseTestCode, a: Pick<CodeQuestionAnswer, 'code' | 'blanks' | 'output'> | null | undefined): string {
  if (!a || unanswered(q.exercise, a)) return ''
  const e = q.exercise
  if (e.kind === 'fill') return a.blanks.map((b, i) => `${i + 1}. ${b.trim() || '(blank)'}`).join('\n')
  if (e.kind === 'predict') return a.output
  return a.code
}

/** The right answer to a coding question, in words. */
export function codeRightAnswer(q: CourseTestCode): string {
  const e = q.exercise
  if (e.kind === 'fill') return e.blanks.map((b, i) => `${i + 1}. ${b.answer}`).join('\n')
  if (e.kind === 'predict') return e.output
  return e.solution
}

/** Marks a coding question: all its marks when it's right, none when it isn't. */
export async function markCodeQuestion(q: CourseTestCode, a: CodeQuestionAnswer, run: Runner | null): Promise<{ mark: Mark; marked: CodeMarked }> {
  const marked = await markCodeAnswer({ walk: questionWalk(q), exercise: q.exercise }, a, run)
  const ok = marked.check.ok
  const of = courseTestMarks(q)
  const detail = [marked.check.message, marked.ran ? '' : run ? '' : 'Checked without running (the code add-on isn’t installed here).'].filter(Boolean).join(' ')
  return {
    mark: { score: ok ? 10 : 0, verdict: ok ? 'correct' : 'incorrect', detail: { short_feedback: detail, marks: { got: ok ? of : 0, total: of } }, by: 'code' } as Mark,
    marked
  }
}

/** Whether a code question's language can be run on this device, given the add-ons installed. */
export const canRunLanguage = (language: string, installed: (id: CodeAddonId) => boolean): boolean => {
  const a = addonFor(language)
  return !!a && installed(a)
}

// ---------------------------------------------------------------------------
// Coding tests Claude writes: you pick the weeks, the kinds of question, how
// many, the time and how hard, and Claude writes a fresh test from those weeks'
// notes and files (in the style of the course's coding walkthroughs, and of
// the coding example questions kept with the course when you ask), to sit in
// exam conditions: no hints, no help, no answers until it's marked. Each test
// is kept (code_tests, which syncs) with every go at it and a go in progress,
// so you can carry on after leaving, sit it again, or look back at old goes.

export const CODE_TEST_LEVELS = ['easy', 'medium', 'hard'] as const
export type CodeTestLevel = (typeof CODE_TEST_LEVELS)[number]
export const isCodeTestLevel = (v: unknown): v is CodeTestLevel => typeof v === 'string' && (CODE_TEST_LEVELS as readonly string[]).includes(v)

/** What each difficulty means: `about` for you, `rules` for Claude. */
export const CODE_TEST_LEVEL_INFO: Record<CodeTestLevel, { label: string; about: string; rules: string }> = {
  easy: {
    label: 'Easy',
    about: 'One idea per question, with code to start from. Checks you know the basics.',
    rules: `EASY. Each question tests ONE idea from the notes, exactly as the notes teach it, in a familiar setting.
- write: give a starter with the signature or skeleton filled in; the answer is 1–6 lines. fix: an obvious, classic slip (off-by-one, = vs ==, a wrong operator) in short code (under 12 lines).
- fill: 1–2 blanks, each a keyword or operator the notes stress. predict: straight-line code or one simple loop, 1–3 lines of output, no tricks.
- scratch: a single statement or line of syntax.
- SQL: one table, a WHERE or ORDER BY or one aggregate. Python: one construct at a time (a loop, a condition, a list, a function).`
  },
  medium: {
    label: 'Medium',
    about: 'Exam-style: putting two ideas together, in a setting you haven’t seen.',
    rules: `MEDIUM (exam standard). Each question combines two ideas from the notes, in a new setting the notes don't show.
- write: usually a starter with just the signature (or a blank editor for short programs); the answer is 5–15 lines and has to deal with one edge case (empty input, zero, a tie, a NULL). fix: a realistic logic bug in 10–20 lines, not spotted from a glance.
- fill: 2–3 blanks, including at least one expression, not only keywords. predict: a loop or function call with a twist (integer division, scope, mutation of a list, a loop bound), 2–5 lines of output.
- scratch: two or three lines putting two bits of syntax together.
- SQL: joins of two tables, GROUP BY with HAVING, or a subquery. Python: functions over lists or dictionaries, string handling, nested loops.`
  },
  hard: {
    label: 'Hard',
    about: 'Harder than the exam: several steps, tricky cases and less to start from.',
    rules: `HARD (the hardest questions in a real exam, or a bit beyond). Each question needs several steps of reasoning and ties together three or more ideas from the notes.
- write: a blank editor or only a signature; the answer is 10–30 lines, with several edge cases that a wrong answer gets wrong (the marking runs it on all the example data). fix: a subtle bug (an edge case, aliasing, a wrong join, an off-by-one that only shows on some data) in 15–30 lines, with no clue in the names or comments.
- fill: 3–4 blanks, mostly whole expressions or conditions. predict: nested loops, recursion, mutation through references, or short-circuiting, traced carefully; 3–6 lines of output.
- scratch: a small but complete piece (a function, a query) from memory.
- SQL: three tables, LEFT JOINs with rows that have no match, NULLs, correlated subqueries, GROUP BY with HAVING and ORDER BY together. Python: recursion, dictionaries of lists, sorting with keys, comprehensions, classes where the notes teach them.`
  }
}

export interface CodeTestSetup {
  /** The weeks it's written from. */
  weekIds: string[]
  kinds: CodeTestKind[]
  count: number
  /** Minutes; 0 for no time limit. */
  minutes: number
  difficulty: CodeTestLevel
  /** Copy the style of the coding example questions kept with the course (text, screenshots and files). */
  examples: boolean
  /** Anything else for Claude. */
  instructions: string
}
export const defaultCodeTestSetup = (): CodeTestSetup => ({ weekIds: [], kinds: ['write', 'fix', 'fill', 'predict'], count: 10, minutes: 20, difficulty: 'medium', examples: false, instructions: '' })

/** A setup with anything odd put right (unknown kinds, sizes and times dropped). */
export function cleanCodeTestSetup(s: Partial<CodeTestSetup> | null | undefined): CodeTestSetup {
  const d = defaultCodeTestSetup()
  if (!s || typeof s !== 'object') return d
  const kinds = Array.isArray(s.kinds) ? [...new Set(s.kinds.filter((k): k is CodeTestKind => (CODE_TEST_KINDS as readonly string[]).includes(k)))] : []
  return {
    weekIds: Array.isArray(s.weekIds) ? [...new Set(s.weekIds.filter((x): x is string => typeof x === 'string'))] : [],
    kinds: kinds.length ? kinds : d.kinds,
    count: Math.max(1, Math.min(CODE_TEST_SIZES.at(-1)!, Math.round(Number(s.count)) || d.count)),
    minutes: (CODE_TEST_TIMES as readonly number[]).includes(Number(s.minutes)) ? Number(s.minutes) : d.minutes,
    difficulty: isCodeTestLevel(s.difficulty) ? s.difficulty : d.difficulty,
    examples: !!s.examples,
    instructions: typeof s.instructions === 'string' ? s.instructions.slice(0, 4000) : ''
  }
}

/** How many of each kind to ask for: the count shared out as evenly as it goes, in the order the kinds are listed. */
export function kindCounts(kinds: readonly CodeTestKind[], count: number): Partial<Record<CodeTestKind, number>> {
  const out: Partial<Record<CodeTestKind, number>> = {}
  if (!kinds.length) return out
  const n = Math.max(0, Math.round(count))
  kinds.forEach((k, i) => {
    const c = Math.floor(n / kinds.length) + (i < n % kinds.length ? 1 : 0)
    if (c) out[k] = c
  })
  return out
}

/** A question in a coding test Claude wrote: a coding question, and the week it's on. */
export interface CodeTestQuestion extends CourseTestCode {
  weekId: string
  /** The week's label when it was written. */
  week: string
}

/** How one answer was marked. */
export interface CodeTestResult {
  ok: boolean
  message: string
  /** Run and compared (true), or only checked for its key parts. */
  ran: boolean
}

/** A finished go at a test, with what you put and how each was marked. */
export interface CodeTestAttempt {
  id: string
  started_at: string
  at: string
  score: number
  total: number
  seconds: number
  ran: boolean
  answers: CodeAnswer[]
  results: CodeTestResult[]
}

/** A go in progress: kept as you go, so leaving (or the app closing) doesn't lose it. The clock stops while you're away. */
export interface CodeTestProgress {
  answers: CodeAnswer[]
  /** Which set of example data each question runs on. */
  variants: number[]
  /** The question you're on. */
  at: number
  started_at: string
  /** Seconds used so far. */
  used: number
  saved_at: string
}

export interface SavedCodeTest {
  id: string
  course_id: string
  name: string
  setup: CodeTestSetup
  questions: CodeTestQuestion[]
  attempts: CodeTestAttempt[]
  progress: CodeTestProgress | null
  written_at: string
  updated_at: string
}

/** Claude's coding test: its questions (each an exercise like a walkthrough's), and the example databases they run on. */
export const AiCodeTest = z.object({
  title: z.string().default(''),
  /** The example databases the questions use (SQL, MongoDB and the like). */
  databases: z.array(ExampleDb).optional(),
  questions: z
    .array(
      z.object({
        /** The week it's on, by its label exactly as given. */
        week: z.string().default(''),
        /** The topic it's on, by title. */
        topic: z.string().default(''),
        /** The language it's in. */
        language: z.string().default(''),
        marks: z.number().int().default(3),
        exercise: AiExercise
      })
    )
    .min(1)
})
export type AiCodeTest = z.infer<typeof AiCodeTest>

/**
 * Claude's test tidied into questions that can be asked: ones that can't be
 * used, or aren't of a kind that was asked for, are dropped; each keeps only
 * the database it uses, and is tied to the week it names (or the first week
 * picked). At most `count`.
 */
export function codeTestQuestionsFrom(ai: AiCodeTest, o: { weeks: { id: string; label: string }[]; kinds: readonly CodeTestKind[]; count: number; language?: string }): CodeTestQuestion[] {
  const out: CodeTestQuestion[] = []
  const norm = (s: string) => s.trim().toLowerCase()
  for (const x of ai.questions) {
    if (out.length >= o.count) break
    if (!o.kinds.includes(x.exercise.kind)) continue
    const q = codeQuestionFrom({ language: x.language, exercise: x.exercise, marks: x.marks, topic: x.topic }, ai.databases, o.language ?? '')
    if (!q) continue
    const said = norm(x.week)
    const w = (said ? (o.weeks.find((w) => norm(w.label) === said) ?? o.weeks.find((w) => said.includes(norm(w.label)) || norm(w.label).includes(said))) : undefined) ?? o.weeks[0]
    out.push({ ...q, weekId: w?.id ?? '', week: w?.label ?? x.week.trim() })
  }
  return out
}

/** A go's score as a percentage. */
export const attemptPct = (a: Pick<CodeTestAttempt, 'score' | 'total'>): number => Math.round((a.score / Math.max(1, a.total)) * 100)

/** A kept test's goes: how many, the latest and the best. */
export function savedCodeTestSummary(t: Pick<SavedCodeTest, 'attempts'>): { goes: number; last: CodeTestAttempt | null; best: CodeTestAttempt | null } {
  const list = t.attempts
  const ratio = (g: CodeTestAttempt) => g.score / Math.max(1, g.total)
  return { goes: list.length, last: list.at(-1) ?? null, best: list.reduce<CodeTestAttempt | null>((b, g) => (!b || ratio(g) >= ratio(b) ? g : b), null) }
}

/** How many goes a test keeps (the oldest go first). */
export const CODE_TEST_ATTEMPTS_KEPT = 50

/** The marking helpers read a question as a source: what it runs on, and its exercise. */
export const sourceOf = (q: CodeTestQuestion): Pick<CodeSource, 'walk' | 'exercise'> => ({ walk: questionWalk(q), exercise: q.exercise })
