// How well you know each topic, from everything marked: cram papers,
// end-of-course and end-of-week tests, and coding tests. It's one map for the
// whole course, and cram papers are planned from it.
//
// Each topic starts unknown (a Beta(1, 1) prior: 50%, with nothing behind
// it). Every question marked on it adds to what's known, newer ones counting
// more (a 3-week half-life), and a right answer you weren't sure of counts for
// less: three quarters when you weren't sure, half when you guessed (the
// other half counts as a miss). A topic is "solid" only with a high score and
// enough behind it, so one lucky question never settles it.
//
// Questions you got right come back too, spaced out (the next paper, then 3
// days, a week, two weeks, a month), sooner near the exam, and straight away
// when you guessed. Each comes back as the same idea in new words.

export const SURE_LEVELS = ['sure', 'unsure', 'guess'] as const
export type Sure = (typeof SURE_LEVELS)[number]
export const SURE_INFO: Record<Sure, { label: string; key: string; about: string }> = {
  sure: { label: 'Sure', key: 'S', about: 'You knew it.' },
  unsure: { label: 'Not sure', key: 'N', about: 'You think so, but you’re not certain. A right answer counts for a bit less.' },
  guess: { label: 'Guessed', key: 'G', about: 'A guess. A right answer only counts half, and it comes back next paper.' }
}
export const isSure = (v: unknown): v is Sure => typeof v === 'string' && (SURE_LEVELS as readonly string[]).includes(v)

/** One question marked on a topic. */
export interface Evidence {
  topic: string
  got: number
  of: number
  /** When it was marked (ISO). */
  at: string
  sure?: Sure
}

export type TopicState = 'untested' | 'shaky' | 'learning' | 'solid'
export const TOPIC_STATE_INFO: Record<TopicState, { label: string; about: string }> = {
  untested: { label: 'Not tested', about: 'Nothing marked on it yet.' },
  shaky: { label: 'Shaky', about: 'Under half right: the next papers lean on it.' },
  learning: { label: 'Learning', about: 'Getting there, or not enough marked yet to be sure.' },
  solid: { label: 'Solid', about: 'Mostly right, more than once, recently. Still checked now and then.' }
}

export interface TopicMastery {
  topic: string
  state: TopicState
  /** How well you know it, 0–1 (0.5 with nothing marked). */
  mean: number
  /** How much is behind it: questions, the older ones counting less. */
  weight: number
  /** Questions marked on it, and when the last one was (null for none). */
  questions: number
  last: string | null
}

const DAY = 86_400_000
export const HALF_LIFE_DAYS = 21
/** How much a right answer counts, by how sure you were. */
const CREDIT: Record<Sure, number> = { sure: 1, unsure: 0.75, guess: 0.5 }
/** A topic not tested for this long is due for a check. */
export const STALE_DAYS = 14

/** A question linking topics names them joined with " + ". */
export const splitTopics = (t: string | undefined): string[] => (t ? t.split(' + ').map((x) => x.trim()).filter(Boolean) : [])
const ageDays = (at: string, now: Date) => Math.max(0, (now.getTime() - new Date(at).getTime()) / DAY)

/** How well you know each topic (in the order given), from everything marked. */
export function topicMastery(topics: readonly string[], evidence: readonly Evidence[], now = new Date()): TopicMastery[] {
  const by = new Map(topics.map((t) => [t.toLowerCase(), { a: 1, b: 1, w: 0, n: 0, last: null as string | null }]))
  for (const e of evidence) {
    if (!(e.of > 0) || !e.at || isNaN(new Date(e.at).getTime())) continue
    const ratio = Math.max(0, Math.min(1, e.got / e.of))
    const w = Math.pow(0.5, ageDays(e.at, now) / HALF_LIFE_DAYS)
    const right = ratio * CREDIT[e.sure ?? 'sure']
    for (const t of splitTopics(e.topic)) {
      const m = by.get(t.toLowerCase())
      if (!m) continue
      m.a += w * right
      m.b += w * (1 - right)
      m.w += w
      m.n++
      if (!m.last || e.at > m.last) m.last = e.at
    }
  }
  return topics.map((topic) => {
    const m = by.get(topic.toLowerCase())!
    const mean = m.a / (m.a + m.b)
    const state: TopicState = !m.n ? 'untested' : mean < 0.5 ? 'shaky' : mean >= 0.75 && m.w >= 1.5 ? 'solid' : 'learning'
    return { topic, state, mean, weight: m.w, questions: m.n, last: m.last }
  })
}

/** A course's topic map, as shown. */
export interface TopicMapData {
  topics: (TopicMastery & { week: string; stale: boolean })[]
  /** Questions from cram papers due to be asked again. */
  due: number
  /** Whether anything's been marked yet. */
  marked: boolean
}

/** Whether a topic hasn't been tested lately (or ever). */
export const isStale = (m: TopicMastery, now = new Date()) => !m.last || ageDays(m.last, now) >= STALE_DAYS

/**
 * How much a topic needs asking about: what you don't know yet, plus a bonus
 * while little is known about it (so new topics get checked), plus a little
 * when it hasn't come up lately. Never zero, so nothing is forgotten.
 */
export function topicNeed(m: TopicMastery, now = new Date()): number {
  const unknown = 1 - m.mean
  const uncertainty = 0.6 / (1 + m.weight)
  const lately = isStale(m, now) ? 0.25 : 0
  return 0.1 + unknown + uncertainty + lately
}

// ---------------------------------------------------------------------------
// Spaced re-checks of questions you got right

/** Days before a right answer is asked again, by how many times in a row you've got it (sure). */
export const RECHECK_DAYS = [0, 3, 7, 14, 30] as const

/** A cram question marked: its key (paperId:index), the question it re-checks if any, and how it went. */
export interface AskedQuestion {
  key: string
  /** The question this one re-checks (its first asking), or null. */
  recheck: string | null
  topic: string
  kind: 'mcq' | 'essay' | 'code'
  q: string
  at: string
  got: number
  of: number
  sure?: Sure
}

export interface DueCheck {
  /** The first time it was asked: re-checks of it point here. */
  root: string
  topic: string
  kind: 'mcq' | 'essay' | 'code'
  /** The latest wording. */
  q: string
  why: 'guessed' | 'missed' | 'spaced'
  /** Days overdue (0 when due today). */
  overdue: number
}

/**
 * Questions due to be asked again: wrong last time, right but guessed or not
 * sure, or right and sure but its gap is up. A run of right answers spaces it
 * out; near the exam, gaps are at most half the days left.
 */
export function dueChecks(asked: readonly AskedQuestion[], o: { now?: Date; daysToExam?: number | null } = {}): DueCheck[] {
  const now = o.now ?? new Date()
  const chains = new Map<string, AskedQuestion[]>()
  for (const a of asked) {
    const root = a.recheck ?? a.key
    chains.set(root, [...(chains.get(root) ?? []), a])
  }
  const cap = o.daysToExam != null ? Math.max(1, Math.floor(o.daysToExam / 2)) : Infinity
  const out: DueCheck[] = []
  for (const [root, list] of chains) {
    const chain = [...list].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))
    const last = chain.at(-1)!
    const right = (a: AskedQuestion) => a.of > 0 && a.got >= a.of
    const base = { root, topic: last.topic, kind: last.kind, q: last.q }
    const age = ageDays(last.at, now)
    if (!right(last)) {
      out.push({ ...base, why: 'missed', overdue: Math.floor(age) })
      continue
    }
    if (last.sure && last.sure !== 'sure') {
      out.push({ ...base, why: 'guessed', overdue: Math.floor(age) })
      continue
    }
    let streak = 0
    for (let i = chain.length - 1; i >= 0 && right(chain[i]) && (chain[i].sure ?? 'sure') === 'sure'; i--) streak++
    const gap = Math.min(cap, RECHECK_DAYS[Math.min(RECHECK_DAYS.length - 1, streak - 1)])
    if (age >= gap) out.push({ ...base, why: 'spaced', overdue: Math.floor(age - gap) })
  }
  // Guesses first, then misses, then the most overdue.
  const rank = { guessed: 0, missed: 1, spaced: 2 }
  return out.sort((a, b) => rank[a.why] - rank[b.why] || b.overdue - a.overdue)
}

// ---------------------------------------------------------------------------
// Planning a paper

export interface PaperLine {
  kind: 'mcq' | 'essay' | 'code'
  topic: string
  focus: string
  marks: number
  /** The question it re-checks (its root key), if it's a re-check. */
  recheck?: string
  /** Why it's there. */
  for: 'weak' | 'recheck' | 'coverage' | 'diagnostic'
}

/** Share `n` slots between topics by weight (largest remainder), in the order the topics are given. */
export function shareSlots(n: number, weights: Map<string, number>): string[] {
  const topics = [...weights.keys()]
  if (n <= 0 || !topics.length) return []
  const sum = topics.reduce((a, t) => a + (weights.get(t) ?? 0), 0) || 1
  const exact = topics.map((t, i) => ({ t, i, x: (n * (weights.get(t) ?? 0)) / sum }))
  const got = new Map(exact.map((e) => [e.t, Math.floor(e.x)]))
  let left = n - [...got.values()].reduce((a, b) => a + b, 0)
  for (const e of [...exact].sort((a, b) => b.x - Math.floor(b.x) - (a.x - Math.floor(a.x)) || a.i - b.i)) {
    if (left <= 0) break
    got.set(e.t, (got.get(e.t) ?? 0) + 1)
    left--
  }
  return topics.flatMap((t) => Array.from({ length: got.get(t) ?? 0 }, () => t))
}

const pct = (m: TopicMastery) => Math.round(m.mean * 100)
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

function weakFocus(m: TopicMastery | undefined): string {
  if (!m || m.state === 'untested') return 'Something exam-worthy from this topic'
  if (m.state === 'shaky') return `Weak spot (about ${pct(m)}% so far): test what I've been getting wrong, asked a new way`
  if (m.state === 'learning') return `Still learning (about ${pct(m)}%): a core idea, from a new angle`
  return 'An exam-worthy point from this topic, from a new angle'
}

/**
 * The questions for a paper: about half on weak spots, a quarter re-checking
 * questions that are due (guesses, misses, and right answers whose gap is up),
 * and a quarter on topics not tested lately; whatever a part can't fill goes
 * to weak spots. A diagnostic is one multiple choice question on each topic
 * (the least known first). Comes with a line saying why.
 */
export function planPaper(o: {
  mcq: number
  code: number[]
  essays: number[]
  mastery: readonly TopicMastery[]
  due: readonly DueCheck[]
  diagnostic?: boolean
  now?: Date
}): { lines: PaperLine[]; why: string } {
  const now = o.now ?? new Date()
  const topics = o.mastery.map((m) => m.topic)
  const byTopic = new Map(o.mastery.map((m) => [m.topic.toLowerCase(), m]))
  const order = new Map(topics.map((t, i) => [t.toLowerCase(), i]))
  const inOrder = (a: PaperLine, b: PaperLine) => (order.get(a.topic.toLowerCase()) ?? 999) - (order.get(b.topic.toLowerCase()) ?? 999)
  if (!topics.length) return { lines: [], why: '' }

  if (o.diagnostic) {
    const pick = [...o.mastery]
      .map((m, i) => ({ m, i }))
      .sort((a, b) => a.m.weight - b.m.weight || a.i - b.i)
      .slice(0, Math.max(1, o.mcq))
      .sort((a, b) => a.i - b.i)
    const lines: PaperLine[] = pick.map(({ m }) => ({ kind: 'mcq', topic: m.topic, marks: 1, for: 'diagnostic', focus: 'Diagnostic: one core idea every student of this topic should know, to see whether I know it' }))
    const left = topics.length - lines.length
    return { lines, why: `A quick diagnostic: one question on each of ${lines.length} topic${lines.length === 1 ? '' : 's'}${left > 0 ? ` (the ${left} others next time)` : ''}, to map what you know.` }
  }

  const need = new Map(o.mastery.map((m) => [m.topic, topicNeed(m, now)]))
  const plan = (kind: 'mcq' | 'code', n: number, marks: (i: number) => number): PaperLine[] => {
    if (n <= 0) return []
    const due = o.due.filter((d) => (kind === 'code' ? d.kind === 'code' : d.kind === 'mcq'))
    const recheckN = Math.min(due.length, Math.round(n * 0.25))
    const stale = o.mastery.filter((m) => isStale(m, now)).sort((a, b) => (a.last ?? '').localeCompare(b.last ?? ''))
    const coverN = kind === 'mcq' ? Math.min(stale.length, Math.round(n * 0.25)) : 0
    const weakN = n - recheckN - coverN
    const lines: PaperLine[] = [
      ...due.slice(0, recheckN).map((d) => ({
        kind,
        topic: d.topic,
        marks: 0,
        recheck: d.root,
        for: 'recheck' as const,
        focus: `Re-check (${d.why === 'guessed' ? 'I guessed it last time' : d.why === 'missed' ? 'I got it wrong last time' : 'I got it right before'}): test the same idea as "${clip(d.q, 160)}", in new words and from a different angle`
      })),
      ...stale.slice(0, coverN).map((m) => ({ kind, topic: m.topic, marks: 0, for: 'coverage' as const, focus: m.last ? 'Not tested lately: a core idea from this topic' : 'Not tested yet: a core idea from this topic' })),
      ...shareSlots(weakN, need).map((t) => ({ kind, topic: t, marks: 0, for: 'weak' as const, focus: weakFocus(byTopic.get(t.toLowerCase())) }))
    ]
    return lines.sort(inOrder).map((l, i) => ({ ...l, marks: marks(i) }))
  }
  const essayOrder = [...need.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)
  const lines = [
    ...plan('mcq', o.mcq, () => 1),
    ...plan('code', o.code.length, (i) => o.code[i]),
    ...o.essays.map((marks, i): PaperLine => {
      const t = essayOrder[i % essayOrder.length]
      return { kind: 'essay', topic: t, marks, for: 'weak', focus: weakFocus(byTopic.get(t.toLowerCase())) }
    })
  ]
  const count = (f: PaperLine['for']) => lines.filter((l) => l.for === f)
  const names = (ls: PaperLine[]) => {
    const ts = [...new Set(ls.map((l) => l.topic))]
    return ts.length > 3 ? `${ts.slice(0, 3).join(', ')} and ${ts.length - 3} more` : ts.join(', ')
  }
  const weak = count('weak')
  const re = count('recheck')
  const cover = count('coverage')
  const why = [
    weak.length ? `${weak.length} on what you need most (${names(weak)})` : '',
    re.length ? `${re.length} re-check${re.length === 1 ? '' : 's'} of questions from earlier papers (guesses, misses, and right answers due again)` : '',
    cover.length ? `${cover.length} on topics not tested lately (${names(cover)})` : ''
  ].filter(Boolean)
  return { lines, why: why.length ? `${why.join('; ')}.` : '' }
}
