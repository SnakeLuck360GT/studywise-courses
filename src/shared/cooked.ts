// "How cooked am I": for an exam that's coming up, how many topics a day it
// takes to get the mark you want (70% unless you change it).
//
// Each topic counts for the mark you'd likely get on it now: from the topic
// map when you've been tested on it (see ./mastery), otherwise a guess from
// whether you've learnt it. Going over a topic properly is taken to bring it to
// CRAMMED. So the fewest topics that bring the average up to your target are
// the ones with the most to gain, and that's the plan: those topics, shared
// over the days left before the last few, which are kept for revising (see
// REVISE_DAYS): this is only the learning. It's a rough guide, not a prediction.
//
// The plan is worked out as things stood at the start of the day, so finishing
// a topic ticks one off today instead of moving the goalposts.

export const TARGETS = [40, 50, 60, 70, 80, 90] as const
export const DEFAULT_TARGET = 70
/** Each course's target mark, by course (synced). */
export const TARGET_SETTING = 'cram.targets'
export const cleanTarget = (v: unknown): number => ((TARGETS as readonly unknown[]).includes(v) ? (v as number) : DEFAULT_TARGET)

/** The mark you'd likely get on a topic: never looked at, learnt but not tested, and gone over properly. */
export const BLANK = 0.2
export const LEARNT = 0.6
export const CRAMMED = 0.9

/** One topic, as it stood at the start of today and as it is now. */
export interface CookedTopic {
  id: string
  title: string
  week: string
  /** Learnt (its lesson finished). */
  learnt: boolean
  learntBefore: boolean
  /** How well the topic map says you know it, 0–1; null when nothing on it has been marked. */
  known: number | null
  knownBefore: number | null
  /** It has questions of its own to take as a test. */
  canTest: boolean
}

/** Days kept before each exam to revise it: learning has to be done by then. */
export const REVISE_DAYS = 4

export type CookedLevel = 'not' | 'kinda' | 'very'
export const COOKED_INFO: Record<CookedLevel, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  not: { label: 'Not cooked', tone: 'good' },
  kinda: { label: 'Kinda cooked', tone: 'warn' },
  very: { label: 'Very cooked', tone: 'bad' }
}

export interface CookedPick {
  id: string
  title: string
  week: string
  /** Learn it (never done), or practise it (done, but shaky or untested). */
  todo: 'learn' | 'practise'
  canTest: boolean
  /** Done since the start of today. */
  done: boolean
}

export interface Cooked {
  courseId: string
  name: string
  examDate: string
  /** Whole days until the exam (0: it's today). */
  days: number
  /** Days left to learn in, before the ones kept to revise; 0 once those have started. */
  learnDays: number
  target: number
  /** 0–100: how full the meter is. */
  score: number
  level: CookedLevel
  /** The mark you'd likely get today, as a rough percentage. */
  now: number
  topics: number
  /** Topics still to go over to reach the target. */
  left: number
  /** Topics to do today (and each day after), and how many of today's are done. */
  perDay: number
  doneToday: number
  today: CookedPick[]
  /** Even every topic gone over wouldn't quite reach the target. */
  outOfReach: boolean
}

const expected = (learnt: boolean, known: number | null) => (known !== null ? known : learnt ? LEARNT : BLANK)

/** How cooked so many topics a day is, 0–100: 1 a day is about 25, 2 about 45, 4 about 70, 8 about 90. */
export const cookedScore = (perDay: number) => (perDay <= 0 ? 0 : Math.round(100 * (1 - Math.exp(-perDay / 3.4))))
/** Up to about one topic a day is fine; past about three it's a lot. */
export const cookedLevel = (score: number): CookedLevel => (score < 30 ? 'not' : score < 62 ? 'kinda' : 'very')

export function cooked(input: { courseId: string; name: string; examDate: string; days: number; target?: number; topics: readonly CookedTopic[] }): Cooked {
  const { topics } = input
  const target = cleanTarget(input.target)
  const n = topics.length
  const need = (target / 100) * n
  const before = topics.map((t) => expected(t.learntBefore, t.knownBefore))
  const now = topics.map((t) => expected(t.learnt, t.known))
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

  // This morning's plan: the topics with the most to gain, until the average reaches the target.
  const order = topics.map((_, i) => i).filter((i) => before[i] < CRAMMED).sort((a, b) => before[a] - before[b] || a - b)
  const plan: number[] = []
  let total = sum(before)
  for (const i of order) {
    if (total >= need - 1e-9) break
    plan.push(i)
    total += CRAMMED - before[i]
  }
  const outOfReach = total < need - 1e-9
  const learnDays = Math.max(0, input.days - REVISE_DAYS)
  // Into the revision days with topics still to learn: they're shared over what's left (the exam's own day only if it's all there is).
  const days = learnDays || Math.max(1, input.days)
  // Done today: learnt since this morning, or tested and clearly better.
  const isDone = (i: number) => (topics[i].learnt && !topics[i].learntBefore) || now[i] >= Math.min(CRAMMED, Math.max(LEARNT, before[i] + 0.1))
  const done = plan.filter(isDone)
  const perDay = Math.ceil(plan.length / days)
  const left = plan.length - done.length
  // Today's list: what's done, then the next ones, in course order.
  const next = plan.filter((i) => !isDone(i)).slice(0, Math.max(0, perDay - done.length))
  const pick = (i: number): CookedPick => ({ id: topics[i].id, title: topics[i].title, week: topics[i].week, todo: topics[i].learntBefore || topics[i].knownBefore !== null ? 'practise' : 'learn', canTest: topics[i].canTest, done: isDone(i) })
  // Doing today's topics cools you down straight away.
  // Topics still to learn in the revision days count as if they were all due now.
  const score = cookedScore(left / Math.max(1, learnDays))
  return {
    courseId: input.courseId,
    name: input.name,
    examDate: input.examDate,
    days: input.days,
    learnDays,
    target,
    score,
    level: cookedLevel(score),
    now: n ? Math.round((sum(now) / n) * 100) : 0,
    topics: n,
    left,
    perDay,
    doneToday: done.length,
    today: [...done.slice(0, perDay), ...next].sort((a, b) => a - b).map(pick),
    outOfReach
  }
}
