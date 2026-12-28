// "Already know this?": a few of a topic's harder questions, from memory. Get
// enough right and the topic is ticked off without going through it. You get one
// go: if it isn't good enough, it's the real topic from there. The
// questions are ones the topic already has (its test's first), so there's
// nothing to write and no wait.

import { expectedText, questionText, type CourseQuestion, type TopicContent, type TopicProgress } from './course'
import { likeness } from './handout'

/** Usually this many questions, one more for a long topic. */
export const KNOW_QUESTIONS = 4
const LONG_TOPIC = 6
/** The share of them you need to get right. */
export const KNOW_PASS = 0.75

export interface KnowQuestion {
  q: CourseQuestion
  /** The section it's closest to, for saying what to go over if you miss it (-1: can't tell). */
  covers: number
}

/** How hard each kind is to get right without knowing it. */
const RANK: Record<CourseQuestion['type'], number> = { explain: 6, fill_blank: 5, order: 4, sort: 4, match: 3, mcq: 3, wrong_word: 2, true_false: 0 }

/** Whether to offer it: the topic isn't done, you haven't had your one go, and there are enough questions. */
export const offerKnowCheck = (t: { content: TopicContent | null; progress: TopicProgress }, offline = false): boolean => !t.progress.done && !t.progress.knowFailed && canKnowCheck(t.content, offline)

/** Whether a topic has enough questions to check you on (offline leaves out written answers). */
export const canKnowCheck = (c: TopicContent | null | undefined, offline = false): boolean => !!c && pool(c, offline).length >= 3

const pool = (c: TopicContent, offline: boolean) =>
  [...c.check.map((q) => ({ q, test: true, section: -1 })), ...c.sections.flatMap((s, i) => s.questions.map((q) => ({ q, test: false, section: i })))].filter(({ q }) => !(offline && q.type === 'explain'))

/**
 * The questions to ask: the topic test's before the ones asked while learning,
 * spread over its sections, the kinds you can't guess first, and at most one
 * written answer (it takes the longest, so it's asked last).
 */
export function pickKnowQuestions(c: TopicContent, { offline = false, rand = Math.random } = {}): KnowQuestion[] {
  const all = pool(c, offline)
  const like = likeness(
    all.map(({ q }) => `${questionText(q)}\n${expectedText(q)}\n${q.why}`),
    c.sections.map((s) => `${s.heading}\n${s.heading}\n${s.notes}`)
  )
  const left = all.map(({ q, test, section }, i) => {
    const top = Math.max(0, ...like[i])
    return { q, covers: section >= 0 ? section : top > 0 ? like[i].indexOf(top) : -1, base: (test ? 200 : 0) + (q.type === 'true_false' ? -100 : 0) + RANK[q.type] + rand() * 2 }
  })
  const want = c.sections.length >= LONG_TOPIC ? KNOW_QUESTIONS + 1 : KNOW_QUESTIONS
  const picked: KnowQuestion[] = []
  while (picked.length < want) {
    const covered = new Set(picked.map((p) => p.covers))
    const written = picked.some((p) => p.q.type === 'explain')
    const open = left.filter((x) => !(written && x.q.type === 'explain'))
    if (!open.length) break
    const score = (x: (typeof left)[number]) => x.base + (x.covers >= 0 && !covered.has(x.covers) ? 20 : 0)
    const best = open.reduce((a, b) => (score(b) > score(a) ? b : a))
    left.splice(left.indexOf(best), 1)
    picked.push({ q: best.q, covers: best.covers })
  }
  return picked.sort((a, b) => Number(a.q.type === 'explain') - Number(b.q.type === 'explain'))
}

/** How many of `of` you need, half marks counting as half. */
export const knowNeeded = (of: number): number => Math.ceil(of * KNOW_PASS)
export const knowPassed = (got: number, of: number): boolean => of > 0 && got >= knowNeeded(of)
