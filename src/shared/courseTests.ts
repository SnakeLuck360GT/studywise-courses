// End-of-course tests you keep: every test written for a course stays in its
// history (writing a new one no longer replaces the last), with every go you've
// had at it. A go in progress is saved as you answer, so you can leave and
// carry on later, on this device or another. While taking a test you can say
// you guessed a question; anything you got wrong or guessed goes into the
// course's log of questions to revise, by week and topic, and Claude can turn
// that log into a revision guide (notes on exactly what you got wrong).

import { codeAnswerText, codeRightAnswer } from './codeTest'
import { courseTestMarks, isMultiSelect, mcqAnswers, reorderMcq, type CourseAnswer, type CourseTestQuestion, type CourseTestSetup } from './course'
import type { Mark } from './questions'

/** What one question of a finished go got you. */
export interface CourseTestAnswer {
  /** The question, by its place in the test's questions. */
  i: number
  got: number
  of: number
  /** What you put: the option you picked, or your essay ('' if you skipped it). */
  answer: string
  /** For an essay: what the marker said, and the mark-scheme points you missed. */
  feedback: string
  /** You said you guessed it. */
  guessed: boolean
}

/** A finished go at a test. */
export interface CourseTestAttempt {
  id: string
  started_at: string
  /** When you finished. */
  at: string
  score: number
  total: number
  /** In the order you were asked them. */
  answers: CourseTestAnswer[]
}

/** Where a question of a go in progress is up to. */
export interface CourseTestSlot {
  answer: CourseAnswer | null
  mark: Mark | null
  hint: boolean
  guessed: boolean
}

/** A go that isn't finished, saved as you answer. */
export interface CourseTestProgress {
  started_at: string
  saved_at: string
  /** The questions in the order dealt: each one's place in the test, and for multiple choice the order its options were shown in. */
  order: { i: number; options?: number[] }[]
  /** Where you'd got to: -1 the start, order.length the score. */
  at: number
  /** By position in `order`. */
  slots: Record<number, CourseTestSlot>
}

/** A test kept with the course. */
export interface SavedCourseTest {
  id: string
  course_id: string
  /** "Test 3", or what you renamed it to. */
  name: string
  setup: CourseTestSetup
  questions: CourseTestQuestion[]
  written_at: string
  /** Oldest first. */
  attempts: CourseTestAttempt[]
  progress: CourseTestProgress | null
  updated_at: string
  /** Set for a week's end-of-week test, taken and kept the same way (its id is weekTestId(weekId)). */
  weekId?: string
}

/** A week's end-of-week test goes by this id wherever a test id is taken: taking it, going over it, the log. */
export const weekTestId = (weekId: string) => `week:${weekId}`
/** The week of an end-of-week test's id, or null for an end-of-course test. */
export const weekOfTestId = (testId: string): string | null => (testId.startsWith('week:') ? testId.slice(5) : null)

/** What the course page shows about each test, without its questions. */
export interface CourseTestInfo {
  id: string
  name: string
  written_at: string
  mcq: number
  essay: number
  marks: number
  goes: number
  last: { score: number; total: number; at: string } | null
  best: { score: number; total: number; at: string } | null
  /** A go in progress: how many answered, out of how many. */
  progress: { answered: number; of: number; saved_at: string } | null
  /** Questions you got wrong or guessed last time you were asked them. */
  to_revise: number
}

/** A revision guide Claude wrote from your log, kept as a note in the course's notes folder. */
export interface RevisionGuide {
  id: string
  note_id: string
  title: string
  made_at: string
  /** How many questions it was written from. */
  questions: number
  /** The test it was for, or null for every test. */
  test_id: string | null
}

/** Attempts kept per test (the oldest go first when there are more). */
export const TEST_ATTEMPTS_KEPT = 50
/** Revision guides listed per course (older ones stay in Notes). */
export const REVISION_GUIDES_KEPT = 30
/** Questions sent for one revision guide, at most. */
export const REVISION_GUIDE_MAX = 60

export function testInfo(t: SavedCourseTest): CourseTestInfo {
  const mcq = t.questions.filter((q) => q.type === 'mcq').length
  const ratio = (x: { score: number; total: number }) => x.score / Math.max(1, x.total)
  const best = t.attempts.reduce<CourseTestAttempt | null>((b, a) => (!b || ratio(a) >= ratio(b) ? a : b), null)
  const last = t.attempts.at(-1) ?? null
  const p = t.progress
  return {
    id: t.id,
    name: t.name,
    written_at: t.written_at,
    mcq,
    essay: t.questions.length - mcq,
    marks: t.questions.reduce((n, q) => n + courseTestMarks(q), 0),
    goes: t.attempts.length,
    last: last && { score: last.score, total: last.total, at: last.at },
    best: best && { score: best.score, total: best.total, at: best.at },
    // Started (an answer, or past the first question): there's a place to carry on from.
    progress: p && p.order.length && (p.at > 0 || Object.values(p.slots).some((s) => s.mark || s.answer)) ? { answered: Object.values(p.slots).filter((s) => s.mark).length, of: p.order.length, saved_at: p.saved_at } : null,
    to_revise: mistakeLog([t], []).filter((m) => m.status !== 'fixed').length
  }
}

// ---------------------------------------------------------------------------
// The log of questions to revise

export type MistakeStatus = 'wrong' | 'guessed' | 'fixed'

/** A question you've got wrong or guessed, with where it's from and how it's gone. */
export interface MistakeItem {
  /** `${testId}:${index}`: the same question across goes is one item. */
  key: string
  testId: string
  testName: string
  i: number
  question: CourseTestQuestion
  topic: string
  /** The week the topic is in ('' when it can't be told, e.g. a topic since renamed). */
  week: string
  weekId: string | null
  /** Goes you got it wrong (or dropped marks on an essay), and goes you said you guessed. */
  wrong: number
  guessed: number
  goes: number
  /** wrong: the last go was wrong; guessed: right last time but a guess; fixed: right last time without guessing. */
  status: MistakeStatus
  /** The latest go at it that was wrong or guessed: what you put. */
  lastMiss: CourseTestAnswer & { at: string }
  /** When it was last asked. */
  lastAt: string
}

export interface LogWeek {
  id: string
  label: string
  topics: string[]
}

/** A course's weeks (in week order) with their topic titles, for placing each question. */
export function logWeeks(weeks: { id: string; label: string; topics: { content?: { title: string } | null; plan: { title: string } }[] }[]): LogWeek[] {
  return weeks.map((w) => ({ id: w.id, label: w.label, topics: w.topics.map((t) => t.content?.title ?? t.plan.title) }))
}

/** The topic's week: by title (the first of "A + B" that matches). */
export function weekForTopic(topic: string, weeks: LogWeek[]): LogWeek | null {
  const titles = topic
    .split(' + ')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
  for (const t of titles) {
    const w = weeks.find((x) => x.topics.some((y) => y.trim().toLowerCase() === t))
    if (w) return w
  }
  return null
}

/** A question missed: fewer marks than it's worth (a skip counts). */
export const isMiss = (a: Pick<CourseTestAnswer, 'got' | 'of'>) => a.got < a.of

/**
 * Every question you've got wrong or guessed on any go at these tests, one
 * item per question, in course order (by week, then topic, then test).
 */
export function mistakeLog(tests: SavedCourseTest[], weeks: LogWeek[]): MistakeItem[] {
  const out: MistakeItem[] = []
  for (const t of tests) {
    const byQ = new Map<number, (CourseTestAnswer & { at: string })[]>()
    for (const a of t.attempts) for (const x of a.answers) if (t.questions[x.i]) byQ.set(x.i, [...(byQ.get(x.i) ?? []), { ...x, at: a.at }])
    for (const [i, goes] of byQ) {
      const misses = goes.filter((g) => isMiss(g) || g.guessed)
      if (!misses.length) continue
      const q = t.questions[i]
      const last = goes[goes.length - 1]
      const topic = q.topic?.trim() || 'Other'
      // A week's own test (or an old one kept when it was written again) is on that week, whatever its topics are called.
      const own = t.weekId ?? (t.setup?.oldWeekTest ? t.setup.weekIds?.[0] : undefined)
      const w = (own ? weeks.find((x) => x.id === own) : undefined) ?? weekForTopic(topic, weeks)
      out.push({
        key: `${t.id}:${i}`,
        testId: t.id,
        testName: t.name,
        i,
        question: q,
        topic,
        week: w?.label ?? '',
        weekId: w?.id ?? null,
        wrong: goes.filter(isMiss).length,
        guessed: goes.filter((g) => g.guessed).length,
        goes: goes.length,
        status: isMiss(last) ? 'wrong' : last.guessed ? 'guessed' : 'fixed',
        lastMiss: misses[misses.length - 1],
        lastAt: last.at
      })
    }
  }
  const weekPos = new Map(weeks.map((w, n) => [w.id, n]))
  const topicPos = (m: MistakeItem) => {
    const w = m.weekId ? weeks[weekPos.get(m.weekId)!] : null
    const n = w ? w.topics.findIndex((x) => x.trim().toLowerCase() === m.topic.split(' + ')[0].trim().toLowerCase()) : -1
    return n < 0 ? 999 : n
  }
  const testPos = new Map(tests.map((t, n) => [t.id, n]))
  return out.sort(
    (a, b) =>
      (a.weekId ? weekPos.get(a.weekId)! : 9999) - (b.weekId ? weekPos.get(b.weekId)! : 9999) ||
      topicPos(a) - topicPos(b) ||
      a.topic.localeCompare(b.topic) ||
      testPos.get(a.testId)! - testPos.get(b.testId)! ||
      a.i - b.i
  )
}

/** The log grouped by week, then topic, in the order it's in. */
export function groupMistakes(items: MistakeItem[]): { week: string; weekId: string | null; topics: { topic: string; items: MistakeItem[] }[] }[] {
  const weeks: { week: string; weekId: string | null; topics: { topic: string; items: MistakeItem[] }[] }[] = []
  for (const m of items) {
    let w = weeks.find((x) => x.weekId === m.weekId && x.week === m.week)
    if (!w) weeks.push((w = { week: m.week, weekId: m.weekId, topics: [] }))
    let t = w.topics.find((x) => x.topic === m.topic)
    if (!t) w.topics.push((t = { topic: m.topic, items: [] }))
    t.items.push(m)
  }
  return weeks
}

/** The right answer, in words: the right option, or an essay's mark scheme. */
export function rightAnswer(q: CourseTestQuestion): string {
  if (q.type === 'mcq') return mcqAnswers(q).map((k) => q.options[k] ?? '').join('; ')
  if (q.type === 'explain') return q.points.map((p) => `- ${p}`).join('\n')
  if (q.type === 'code') return codeRightAnswer(q)
  return ''
}

/** "Multiple choice", "Select all that apply", "Essay, 6 marks", "Coding, 3 marks" */
export const questionKindText = (q: CourseTestQuestion): string =>
  q.type === 'mcq' ? (isMultiSelect(q) ? 'Select all that apply' : 'Multiple choice') : `${q.type === 'code' ? 'Coding' : 'Essay'}, ${courseTestMarks(q)} marks`

/**
 * The log as the revision-guide prompt reads it: grouped by week and topic,
 * each question with what you put, the right answer and why, and whether you
 * got it wrong or guessed.
 */
export function mistakesForPrompt(items: MistakeItem[]): string {
  let n = 0
  return groupMistakes(items)
    .map((w) => {
      const topics = w.topics
        .map((t) => {
          const qs = t.items
            .map((m) => {
              n++
              const q = m.question
              const how =
                m.status === 'guessed' || (!isMiss(m.lastMiss) && m.lastMiss.guessed)
                  ? 'GUESSED (right, but I wasn’t sure)'
                  : m.lastMiss.answer.trim()
                    ? q.type !== 'mcq'
                      ? `WRONG (${m.lastMiss.got}/${m.lastMiss.of} marks)`
                      : 'WRONG'
                    : 'LEFT BLANK'
              const times = m.wrong + m.guessed > 1 ? ` · missed or guessed ${m.wrong + m.guessed} times in ${m.goes} goes` : ''
              const lines = [`Q${n}. [${questionKindText(q)}] ${how}${times}`, `Question: ${q.q}`]
              if (q.type === 'mcq') {
                lines.push(`Options: ${q.options.map((o, k) => `(${String.fromCharCode(65 + k)}) ${o}`).join('  ')}`)
                if (m.lastMiss.answer) lines.push(`I picked: ${m.lastMiss.answer}`)
                lines.push(`Right answer${isMultiSelect(q) ? 's' : ''}: ${rightAnswer(q)}`)
                if (q.why) lines.push(`Why: ${q.why}`)
              } else if (q.type === 'explain') {
                lines.push(`My answer: ${m.lastMiss.answer.trim() ? m.lastMiss.answer.trim().slice(0, 2500) : '(left blank)'}`)
                if (m.lastMiss.feedback.trim()) lines.push(`Marker's feedback: ${m.lastMiss.feedback.trim().slice(0, 1200)}`)
                lines.push(`Mark scheme:\n${rightAnswer(q)}`)
              } else if (q.type === 'code') {
                const e = q.exercise
                if (e.kind === 'fix' || e.kind === 'fill' || e.kind === 'predict') lines.push(`Code (${q.language}):\n${e.kind === 'fix' ? e.starter : e.code}`)
                lines.push(`My answer: ${m.lastMiss.answer.trim() ? m.lastMiss.answer.trim().slice(0, 2500) : '(left blank)'}`)
                lines.push(`Right answer:\n${rightAnswer(q)}`)
              }
              return lines.join('\n')
            })
            .join('\n\n')
          return `### Topic: ${t.topic}\n\n${qs}`
        })
        .join('\n\n')
      return `## ${w.week || 'Week not known'}\n\n${topics}`
    })
    .join('\n\n')
}

// ---------------------------------------------------------------------------
// Taking a test

/** A question as dealt: multiple choice with its options in the order shown. */
export function dealtQuestion(q: CourseTestQuestion, options?: number[]): CourseTestQuestion {
  if (q.type !== 'mcq' || !options || options.length !== q.options.length) return q
  return reorderMcq(q, options)
}

/** A fresh deal: multiple choice first in a new order with the options shuffled, then the essays in order. */
export function dealOrder(questions: CourseTestQuestion[], rand: () => number = Math.random): CourseTestProgress['order'] {
  const shuffle = <T>(xs: T[]): T[] => {
    const a = [...xs]
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  const mcqs = shuffle(questions.flatMap((q, i) => (q.type === 'mcq' ? [{ i, options: shuffle(q.options.map((_, k) => k)) }] : [])))
  // Then the coding questions, then the essays, each in their order.
  return [...mcqs, ...questions.flatMap((q, i) => (q.type === 'code' ? [{ i }] : [])), ...questions.flatMap((q, i) => (q.type === 'explain' ? [{ i }] : []))]
}

/** Marks a question got: 1 for a right multiple choice, the marks awarded for an essay. */
export function marksGot(q: CourseTestQuestion, m: Mark | null | undefined): number {
  if (!m) return 0
  if (q.type === 'explain') return Math.max(0, Math.min(courseTestMarks(q), m.detail?.marks?.got ?? Math.round((m.score / 10) * courseTestMarks(q))))
  return m.verdict === 'correct' ? courseTestMarks(q) : 0
}

/** What you put, in words. */
function answerText(q: CourseTestQuestion, a: CourseAnswer | null): string {
  if (!a) return ''
  if (q.type === 'mcq' && a.type === 'multiple_choice') return q.options[a.index] ?? ''
  if (q.type === 'mcq' && a.type === 'multi_select') return [...a.indices].sort((x, y) => x - y).map((k) => q.options[k] ?? '').join('; ')
  if (a.type === 'free_answer') return a.text
  if (q.type === 'code' && a.type === 'code') return codeAnswerText(q, a)
  return ''
}

/** A finished go, from the go in progress: what each question got you, in the order asked. */
export function attemptFrom(test: Pick<SavedCourseTest, 'questions'>, p: CourseTestProgress, id: string, at: string): CourseTestAttempt {
  const answers = p.order.flatMap((o, pos): CourseTestAnswer[] => {
    const orig = test.questions[o.i]
    if (!orig) return []
    const q = dealtQuestion(orig, o.options)
    const s = p.slots[pos]
    const fb = s?.mark?.detail
    const feedback =
      q.type === 'explain' && fb
        ? [fb.short_feedback ?? '', fb.points_missing?.length ? `Missed: ${fb.points_missing.join('; ')}` : ''].filter(Boolean).join('\n')
        : q.type === 'code' && fb?.short_feedback
          ? fb.short_feedback
          : ''
    return [{ i: o.i, got: marksGot(q, s?.mark), of: courseTestMarks(q), answer: answerText(q, s?.answer ?? null), feedback, guessed: !!s?.guessed }]
  })
  return { id, started_at: p.started_at, at, score: answers.reduce((n, a) => n + a.got, 0), total: answers.reduce((n, a) => n + a.of, 0), answers }
}

/** How many of a week's end-of-week test questions are still to revise: wrong, or guessed, the last time you were asked them. */
export function weekTestToRevise(weekId: string, t: { questions: CourseTestQuestion[]; attempts?: CourseTestAttempt[] } | null | undefined): number {
  if (!t?.attempts?.length) return 0
  const asTest = { id: weekTestId(weekId), name: '', questions: t.questions, attempts: t.attempts, weekId } as unknown as SavedCourseTest
  return mistakeLog([asTest], []).filter((m) => m.status !== 'fixed').length
}
