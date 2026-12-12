import type { RunResult } from './codeAddons'
import { addonFor, type CodeAddonId } from './codeAddons'
import { expectedRuns, markBlanks, markCode, markPredict, type Runner } from './codeMark'
import { checkBlanks, checkCode, checkOutput, cleanExercise, isCodeExercise, starterOf, type ExampleDb, type Exercise, type QuickCheck, type Walkthrough } from './walkthrough'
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
