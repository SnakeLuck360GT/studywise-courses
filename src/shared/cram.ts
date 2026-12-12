// Cram mode: the past-paper method. You do a whole paper under exam
// conditions (timed, from memory, nothing marked until you hand it in), then
// mark it and go over every mistake. Repeat, with each new paper leaning on
// what you got wrong. You say how much time you have: one sitting now, or a
// number of minutes each day until the exam.
//
// Papers are written by Claude from the course's notes, in the style of the
// course's example questions (typed, from files, or screenshots of real past
// papers), which are kept with the course and shared with the end-of-course
// test.

import { CODE_MARKS, type CourseTestKind, type CourseTestLevel, type CourseTestQuestion } from './course'
import type { SavedCourseTest } from './courseTests'
import type { Sure } from './mastery'
export { SURE_LEVELS as CRAM_SURE } from './mastery'

// ---------------------------------------------------------------------------
// Example questions, kept with the course

/** An example question source: pasted text, a text file, or a screenshot (kept as a data URL). */
export interface CourseExample {
  id: string
  course_id: string
  kind: 'text' | 'image'
  name: string
  /** The text, or the picture as a data: URL. */
  data: string
  position: number
  created_at: string
}

/**
 * Examples come in two groups: exam questions (for multiple choice and
 * essays), and coding questions (for the coding questions in tests and cram
 * papers). Coding ones are told apart by their id.
 */
export type ExampleGroup = 'exam' | 'code'
/** The pasted-in examples are one row per course (and group), with this id, so two devices share it. */
export const typedExampleId = (courseId: string, group: ExampleGroup = 'exam') => (group === 'code' ? `typed-code:${courseId}` : `typed:${courseId}`)
/** A new coding example's id. */
export const codeExampleId = (id: string) => `code:${id}`
export const exampleGroup = (e: Pick<CourseExample, 'id' | 'course_id'>): ExampleGroup => (e.id.startsWith('code:') || e.id === typedExampleId(e.course_id, 'code') ? 'code' : 'exam')
export const MAX_EXAMPLE_IMAGES = 20
/** Text examples, all together, at most. */
export const MAX_EXAMPLE_TEXT = 200_000
/** A screenshot as a data URL, at most (the app shrinks them well below this). */
export const MAX_EXAMPLE_IMAGE_CHARS = 4_000_000
/** Text files an example can come from: notes, and code files (for coding examples). */
export const EXAMPLE_TEXT_EXT = ['.md', '.markdown', '.txt', '.py', '.sql', '.java', '.c', '.cpp', '.js', '.ts']
export const EXAMPLE_IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp']

// ---------------------------------------------------------------------------
// Setup and papers

export type CramMode = 'now' | 'plan'

export interface CramSetup {
  /** The weeks the papers cover; empty for every week with topics. */
  weekIds: string[]
  /** One sitting now, or a plan of daily papers until the exam. */
  mode: CramMode
  /** This sitting, in minutes. */
  minutes: number
  /** Until the exam: how many days, and minutes a day. */
  days: number
  dailyMinutes: number
  /** The whole sitting is on the clock, like the real exam; off, about 70% is, and the rest is for going over it. */
  wholeClock: boolean
  kinds: CourseTestKind[]
  difficulty: CourseTestLevel
  instructions: string
}

export const CRAM_MINUTES = { min: 10, max: 180 } as const
export const CRAM_DAYS_MAX = 60

export const defaultCramSetup = (): CramSetup => ({
  weekIds: [],
  mode: 'now',
  minutes: 45,
  days: 7,
  dailyMinutes: 45,
  wholeClock: true,
  kinds: ['mcq', 'essay'],
  difficulty: 'examples',
  instructions: ''
})

/** What one question of a paper got you, kept so you can go over it later. */
export interface CramAnswer {
  got: number
  of: number
  /** What you put: the option you picked, or your essay ('' if you left it). */
  answer: string
  feedback: string
  /** How sure you were (missing: sure). */
  sure?: Sure
}

export interface CramResult {
  score: number
  total: number
  at: string
  /** How long you took. */
  seconds: number
  /** In the paper's question order. */
  answers: CramAnswer[]
}

export interface CramPaper {
  id: string
  /** How long the sitting is, and how long of it is for answering (the rest is for going over mistakes). */
  minutes: number
  answerMinutes: number
  /** The plan's day it's for (YYYY-MM-DD), or null for a one-off. */
  day: string | null
  questions: CourseTestQuestion[]
  written_at: string
  /** Your latest go at it. */
  result: CramResult | null
  /** Your goes before that, oldest first (scores only, without the answers). */
  earlier?: CramResult[]
  /** Someone else's paper, added from the marketplace: never uploaded as yours. */
  shared?: { name: string; author: string | null }
  /** A quick diagnostic: one question on each topic, to map what you know. */
  diagnostic?: boolean
  /** Why these questions: what the paper leans on. */
  why?: string
  /** For each question, the earlier question it re-checks (its first asking, "paperId:index"), or null. */
  rechecks?: (string | null)[]
}

/** What a paper of yours is called on the marketplace. */
export const cramPaperName = (p: Pick<CramPaper, 'minutes' | 'written_at'>) =>
  `${p.minutes}-minute paper, ${new Date(p.written_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`

export interface CramPlanDay {
  date: string
  minutes: number
}

export interface CramPlan {
  made_at: string
  days: CramPlanDay[]
}

export interface Cram {
  setup: CramSetup
  plan: CramPlan | null
  /** Newest last. */
  papers: CramPaper[]
}

/** Earlier goes kept for each paper. */
export const CRAM_EARLIER_KEPT = 10

/** Papers kept, at most (the oldest go first). */
export const CRAM_PAPERS_KEPT = 30

// ---------------------------------------------------------------------------
// Sizing a paper

/** Roughly a mark a minute, as in most written exams. */
export const MARKS_PER_MINUTE = 1
/** Of a sitting, the share spent answering; the rest is for marking and going over mistakes. */
export const ANSWER_SHARE = 0.7
/** An essay is worth about this many marks. */
const ESSAY_MARKS = 8

export interface PaperShape {
  /** Minutes for answering (the timer). */
  answerMinutes: number
  /** Minutes left to go over it. */
  reviewMinutes: number
  mcq: number
  /** Each essay's marks. */
  essays: number[]
  /** Each coding question's marks. */
  code: number[]
  marks: number
}

export const clampMinutes = (m: number) => Math.max(CRAM_MINUTES.min, Math.min(CRAM_MINUTES.max, Math.round(Number(m) || 0)))

/**
 * How a sitting of so many minutes splits up: all of it answering at a mark a
 * minute (wholeClock, like the real exam), or about 70% answering and the rest
 * for going over it. With multiple choice and essays, about 40% of the marks
 * are multiple choice and the rest essays of around 8 marks; coding questions
 * (about 3 marks each) take a share like multiple choice's.
 */
export function paperShape(minutes: number, kinds: readonly CourseTestKind[], wholeClock = false): PaperShape {
  const total = clampMinutes(minutes)
  const answerMinutes = wholeClock ? total : Math.max(7, Math.round(total * ANSWER_SHARE))
  const marks = Math.max(4, Math.round(answerMinutes * MARKS_PER_MINUTE))
  const mcqOn = kinds.includes('mcq')
  const essayOn = kinds.includes('essay')
  const codeOn = kinds.includes('code')
  const w = { mcq: mcqOn ? 0.4 : 0, essay: essayOn ? 0.6 : 0, code: codeOn ? 0.4 : 0 }
  const sum = w.mcq + w.essay + w.code || 1
  let codeMarks = codeOn ? Math.round((marks * w.code) / sum) : 0
  let essayMarks = essayOn ? Math.round((marks * w.essay) / sum) : 0
  // Too few marks for a coding question or an essay: they go to multiple choice when there is any.
  if (codeOn && mcqOn && codeMarks < CODE_MARKS.min + 1) codeMarks = 0
  if (essayOn && mcqOn && essayMarks < 4) essayMarks = 0
  let mcqMarks = mcqOn ? marks - codeMarks - essayMarks : 0
  if (!mcqOn) {
    // What multiple choice would have had goes to the others.
    if (essayOn && codeOn) essayMarks = marks - codeMarks
    else if (essayOn) essayMarks = marks
    else codeMarks = marks
  }
  const split = (n: number, size: number, max: number, cap: number) => {
    const count = n ? Math.max(1, Math.min(max, Math.round(n / size))) : 0
    return Array.from({ length: count }, (_, i) => Math.min(cap, Math.floor(n / count) + (i < n % count ? 1 : 0)))
  }
  const essays = split(essayMarks, ESSAY_MARKS, 10, 25)
  const code = split(codeMarks, CODE_MARKS.usual, 20, CODE_MARKS.max)
  // What a cap left over goes to multiple choice.
  if (mcqOn) mcqMarks = marks - essays.reduce((a, b) => a + b, 0) - code.reduce((a, b) => a + b, 0)
  const mcq = Math.max(0, Math.min(60, mcqMarks))
  return { answerMinutes, reviewMinutes: total - answerMinutes, mcq, essays, code, marks: mcq + essays.reduce((a, b) => a + b, 0) + code.reduce((a, b) => a + b, 0) }
}

/** A diagnostic: one multiple choice question a topic (at most 20), at a mark a minute, all on the clock. */
export function diagnosticShape(topics: number): PaperShape {
  const mcq = Math.max(1, Math.min(20, topics))
  const answerMinutes = Math.max(CRAM_MINUTES.min, mcq)
  return { answerMinutes, reviewMinutes: 0, mcq, essays: [], code: [], marks: mcq }
}

/** "12 multiple choice, 2 coding (6 marks) and 2 essays (16 marks) · 34 marks" */
export function shapeText(s: PaperShape): string {
  const essayMarks = s.essays.reduce((a, b) => a + b, 0)
  const codeMarks = s.code.reduce((a, b) => a + b, 0)
  const several = [s.mcq, s.essays.length, s.code.length].filter(Boolean).length > 1
  const parts = [
    s.mcq ? `${s.mcq} multiple choice` : '',
    s.code.length ? `${s.code.length} coding${several ? ` (${codeMarks} marks)` : ''}` : '',
    s.essays.length ? `${s.essays.length} essay${s.essays.length === 1 ? '' : 's'}${several ? ` (${essayMarks} marks)` : ''}` : ''
  ].filter(Boolean)
  const words = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  return `${words} · ${s.marks} marks`
}

// ---------------------------------------------------------------------------
// Where you're weak

export interface TopicScore {
  topic: string
  got: number
  of: number
}

/** Something marked by topic: a cram paper you've handed in, or your latest go at a test (testResults). */
export interface Scored {
  questions: readonly { topic?: string }[]
  result: { answers: readonly { got: number; of: number }[] } | null
}

/**
 * Your latest go at each test (end-of-course or end-of-week), in the shape
 * topicScores reads, so cram papers and tests say together which topics
 * you're weak on.
 */
export function testResults(tests: readonly SavedCourseTest[]): Scored[] {
  return tests.flatMap((t) => {
    const last = t.attempts.at(-1)
    if (!last?.answers.length) return []
    const answers = last.answers.filter((a) => t.questions[a.i])
    return [{ questions: answers.map((a) => t.questions[a.i]), result: { answers: answers.map((a) => ({ got: a.got, of: a.of })) } }]
  })
}

/** Marks on each topic over every paper you've handed in (and test goes, from testResults), weakest first. */
export function topicScores(papers: readonly Scored[]): TopicScore[] {
  const m = new Map<string, TopicScore>()
  for (const p of papers) {
    if (!p.result) continue
    p.questions.forEach((q, i) => {
      const a = p.result!.answers[i]
      if (!a) return
      for (const topic of splitTopics(q.topic)) {
        const t = m.get(topic) ?? { topic, got: 0, of: 0 }
        t.got += a.got
        t.of += a.of
        m.set(topic, t)
      }
    })
  }
  return [...m.values()].sort((a, b) => a.got / Math.max(1, a.of) - b.got / Math.max(1, b.of) || b.of - a.of)
}

/** A question linking topics names them joined with " + ". */
const splitTopics = (t: string | undefined) => (t ? t.split(' + ').map((x) => x.trim()).filter(Boolean) : ['Other'])

/**
 * How much each topic should come up in the next paper: weak topics most,
 * topics not tested yet next, topics you've nailed least (but never zero, so
 * nothing is forgotten).
 */
export function topicWeights(topics: readonly string[], papers: readonly Scored[]): Map<string, number> {
  const scores = new Map(topicScores(papers).map((s) => [s.topic.toLowerCase(), s]))
  return new Map(
    topics.map((t) => {
      const s = scores.get(t.toLowerCase())
      if (!s || !s.of) return [t, 1.5]
      return [t, 0.5 + 2 * (1 - s.got / s.of)]
    })
  )
}

/**
 * Share `n` questions out between topics by weight (largest remainder), most
 * important first; ties go to topics earlier in the course.
 */
export function shareOut(n: number, weights: Map<string, number>): string[] {
  const topics = [...weights.keys()]
  if (!n || !topics.length) return []
  const sum = topics.reduce((a, t) => a + (weights.get(t) ?? 0), 0) || 1
  const exact = topics.map((t, i) => ({ t, i, x: (n * (weights.get(t) ?? 0)) / sum }))
  const got = new Map(exact.map((e) => [e.t, Math.floor(e.x)]))
  let left = n - [...got.values()].reduce((a, b) => a + b, 0)
  for (const e of [...exact].sort((a, b) => b.x - Math.floor(b.x) - (a.x - Math.floor(a.x)) || a.i - b.i)) {
    if (left <= 0) break
    got.set(e.t, (got.get(e.t) ?? 0) + 1)
    left--
  }
  // In course order, so the paper runs through the course.
  return topics.flatMap((t) => Array.from({ length: got.get(t) ?? 0 }, () => t))
}

/** The topics for a paper's essays: the heaviest-weighted first, never the same one twice while there are others. */
export function essayTopics(n: number, weights: Map<string, number>): string[] {
  const order = [...weights.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)
  if (!order.length) return []
  return Array.from({ length: n }, (_, i) => order[i % order.length])
}

// ---------------------------------------------------------------------------
// The plan until the exam

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const today = (now = new Date()) => isoDay(now)

/** Whole days from today until the exam (0 when it's today or gone, null with no date). */
export function daysUntil(examDate: string | null | undefined, now = new Date()): number | null {
  if (!examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return null
  const [y, m, d] = examDate.split('-').map(Number)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.max(0, Math.round((new Date(y, m - 1, d).getTime() - start.getTime()) / 86_400_000))
}

/** A paper a day, starting today, for `days` days. */
export function makePlan(days: number, minutes: number, now = new Date()): CramPlan {
  const n = Math.max(1, Math.min(CRAM_DAYS_MAX, Math.round(days) || 1))
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return {
    made_at: now.toISOString(),
    days: Array.from({ length: n }, (_, i) => ({ date: isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)), minutes: clampMinutes(minutes) }))
  }
}

/** A setup with everything in range. */
export function cleanCramSetup(s: Partial<CramSetup>): CramSetup {
  const d = defaultCramSetup()
  const kinds = (['mcq', 'essay', 'code'] as const).filter((k) => (s.kinds ?? d.kinds).includes(k))
  return {
    weekIds: Array.isArray(s.weekIds) ? s.weekIds.filter((x) => typeof x === 'string') : d.weekIds,
    mode: s.mode === 'plan' ? 'plan' : 'now',
    minutes: clampMinutes(s.minutes ?? d.minutes),
    days: Math.max(1, Math.min(CRAM_DAYS_MAX, Math.round(Number(s.days) || d.days))),
    dailyMinutes: clampMinutes(s.dailyMinutes ?? d.dailyMinutes),
    wholeClock: typeof s.wholeClock === 'boolean' ? s.wholeClock : d.wholeClock,
    kinds: kinds.length ? kinds : d.kinds,
    difficulty: s.difficulty ?? d.difficulty,
    instructions: (s.instructions ?? '').slice(0, 4000)
  }
}
