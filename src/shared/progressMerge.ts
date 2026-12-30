// Where you've got to, kept when two devices' copies of a row meet.
//
// Sync sends whole rows, and the row whose device was more up to date wins
// (see wins() in src/main/sync/engine.ts). But your place in a topic, a week's
// test or a coding walkthrough sits in rows that other things write too: a
// week's test in progress and its walkthrough live on the week, a topic's
// place on the topic. So a change to the row on one device (say the computer
// writing the week's test, or bringing a marketplace walkthrough in) could
// carry that device's older place over the one you'd just reached on the
// other device, and you'd find yourself back where you were.
//
// So when two versions of such a row meet, whichever wins, the progress in it
// is the later of the two, by its own time: a topic's lastStudied, a test go's
// saved_at (and every finished go either has), a walkthrough's saved time.
// Only when both are the same content: a topic written again, or a test with
// new questions, starts its progress again and that's kept.
//
// Pure functions over plain rows (columns as SQLite has them), so the sync
// engine on the computer and on the phone use the same rules.

type Row = Record<string, unknown>

const parse = <T>(v: unknown): T | null => {
  if (typeof v !== 'string' || !v) return null
  try {
    return JSON.parse(v) as T
  } catch {
    return null
  }
}

const later = (a: unknown, b: unknown): boolean => typeof a === 'string' && !!a && (typeof b !== 'string' || !b || a > b)

// ---------------------------------------------------------------------------
// A topic's place

interface TopicPlace {
  lastStudied?: string | null
}

/** The topic's progress from `other` when it's newer and the topic reads the same in both. */
function topicProgress(keep: Row, other: Row): Row {
  if (keep.content !== other.content || (keep.level ?? null) !== (other.level ?? null)) return {}
  const k = parse<TopicPlace>(keep.progress)
  const o = parse<TopicPlace>(other.progress)
  if (!o || !later(o.lastStudied, k?.lastStudied)) return {}
  return { progress: other.progress }
}

// ---------------------------------------------------------------------------
// Coding walkthroughs (a week's or a topic's): the place saved last

interface WalkLike {
  steps?: unknown[]
  written_at?: string
  progress?: { step?: number; done?: number[]; at?: string }
}

/** The walkthrough with the progress saved last (`other`'s, when that's later), or null to keep `keep`'s. */
function walkProgress(keepText: unknown, otherText: unknown): string | null {
  const k = parse<WalkLike>(keepText)
  const o = parse<WalkLike>(otherText)
  if (!k || !o || !Array.isArray(k.steps) || !Array.isArray(o.steps)) return null
  if (k.written_at !== o.written_at || JSON.stringify(k.steps) !== JSON.stringify(o.steps)) return null
  const n = k.steps.length
  const kp = k.progress ?? {}
  const op = o.progress ?? {}
  let next: { step: number; done: number[]; at?: string }
  if (kp.at || op.at) {
    // Saved with a time: the one saved last, whole (going through it again empties the steps done, and that's kept).
    if (!later(op.at, kp.at)) return null
    next = { step: op.step ?? 0, done: op.done ?? [], at: op.at }
  } else {
    // From before progress had a time: steps done on either, and the further place.
    const done = [...new Set([...(kp.done ?? []), ...(op.done ?? [])])].filter((i) => Number.isInteger(i) && i >= 0 && i < n).sort((a, b) => a - b)
    next = { step: Math.max(kp.step ?? 0, op.step ?? 0), done }
  }
  if (JSON.stringify(next) === JSON.stringify({ step: kp.step ?? 0, done: kp.done ?? [], ...(kp.at ? { at: kp.at } : {}) })) return null
  return JSON.stringify({ ...k, progress: next })
}

// ---------------------------------------------------------------------------
// Handouts: each question's latest go, and the worked examples and known sections ticked

interface HandoutLike {
  blocks?: unknown[]
  written_at?: string
  results?: Record<string, { at?: string }>
  ticks?: Record<string, { at?: string }>
  known?: Record<string, { at?: string }>
}

/** The handout with the later go at each question, and tick on each example or section, from either, or null when `keep`'s has them all. */
function handoutResults(keepText: unknown, otherText: unknown): string | null {
  const k = parse<HandoutLike>(keepText)
  const o = parse<HandoutLike>(otherText)
  if (!k || !o || k.written_at !== o.written_at || JSON.stringify(k.blocks) !== JSON.stringify(o.blocks)) return null
  const newer = (what: 'results' | 'ticks' | 'known') => Object.entries(o[what] ?? {}).filter(([i, r]) => later(r?.at, k[what]?.[i]?.at))
  const [results, ticks, known] = [newer('results'), newer('ticks'), newer('known')]
  if (!results.length && !ticks.length && !known.length) return null
  return JSON.stringify({ ...k, results: { ...k.results, ...Object.fromEntries(results) }, ...(ticks.length ? { ticks: { ...k.ticks, ...Object.fromEntries(ticks) } } : {}), ...(known.length ? { known: { ...k.known, ...Object.fromEntries(known) } } : {}) })
}

// ---------------------------------------------------------------------------
// Tests: every finished go from either, and the later go in progress

interface Go {
  id: string
  at: string
}
interface InProgress {
  saved_at?: string
}

/** Goes from both, each once, oldest first, at most `keepLast`. */
function allGoes<T extends Go>(a: T[] | undefined, b: T[] | undefined, keepLast: number): T[] {
  const byId = new Map<string, T>()
  for (const g of [...(a ?? []), ...(b ?? [])]) if (g && typeof g.id === 'string' && !byId.has(g.id)) byId.set(g.id, g)
  return [...byId.values()].sort((x, y) => String(x.at).localeCompare(String(y.at))).slice(-keepLast)
}

/**
 * The go in progress: the later saved of the two, unless a go finished after
 * it was saved (finishing it on one device clears it there).
 */
function goInProgress<P extends InProgress>(a: P | null | undefined, b: P | null | undefined, goes: Go[]): P | null {
  const pick = !a ? (b ?? null) : !b ? a : later(b.saved_at, a.saved_at) ? b : a
  if (!pick) return null
  const finished = goes.some((g) => typeof pick.saved_at === 'string' && String(g.at) >= pick.saved_at)
  return finished ? null : pick
}

/** Kept goes per test (matches TEST_ATTEMPTS_KEPT and the coding tests' limit, with room to spare). */
const GOES_KEPT = 50

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** A week's test (weeks.test): goes and the go in progress from both, when it's the same test. */
function weekTest(keepText: unknown, otherText: unknown): string | null {
  type Score = { score: number; total: number; at: string }
  type T = { questions?: unknown; written_at?: string; attempts?: (Go & Score)[]; progress?: InProgress | null; last?: Score | null; best?: Score | null }
  const k = parse<T>(keepText)
  const o = parse<T>(otherText)
  if (!k || !o || k.written_at !== o.written_at || !sameJson(k.questions, o.questions)) return null
  const attempts = allGoes(k.attempts, o.attempts, GOES_KEPT)
  const progress = goInProgress(k.progress, o.progress, attempts)
  if (sameJson(attempts, k.attempts ?? []) && sameJson(progress, k.progress ?? null)) return null
  const scored = attempts.filter((a) => a.total > 0)
  const ratio = (a: Score) => a.score / a.total
  const last = scored.at(-1)
  const best = scored.reduce<Score | null>((b, a) => (!b || ratio(a) >= ratio(b) ? a : b), null)
  return JSON.stringify({
    ...k,
    attempts,
    progress,
    last: last ? { score: last.score, total: last.total, at: last.at } : (k.last ?? null),
    best: best ? { score: best.score, total: best.total, at: best.at } : (k.best ?? null)
  })
}

/** A kept test's row (course_tests, code_tests): goes and the go in progress from both, when it's the same test. */
function testRow(keep: Row, other: Row): Row {
  if (keep.questions !== other.questions) return {}
  const attempts = allGoes(parse<Go[]>(keep.attempts) ?? [], parse<Go[]>(other.attempts) ?? [], GOES_KEPT)
  const progress = goInProgress(parse<InProgress>(keep.progress), parse<InProgress>(other.progress), attempts)
  const out: Row = {}
  if (!sameJson(attempts, parse<Go[]>(keep.attempts) ?? [])) out.attempts = JSON.stringify(attempts)
  if (!sameJson(progress, parse<InProgress>(keep.progress))) out.progress = progress ? JSON.stringify(progress) : null
  return out
}

// ---------------------------------------------------------------------------

/** Tables whose rows carry progress worth merging. */
export const PROGRESS_TABLES = new Set(['topics', 'weeks', 'course_tests', 'code_tests'])

/**
 * The columns of `keep` to change so it has the progress `other` has and it
 * lacks (empty: nothing to take). `keep` is the version that stays (the
 * winner of the sync), `other` the one that lost.
 */
export function progressFrom(table: string, keep: Row, other: Row): Row {
  const out: Row = {}
  if (table === 'topics') {
    Object.assign(out, topicProgress(keep, other))
    const walk = walkProgress(keep.walkthrough, other.walkthrough)
    if (walk) out.walkthrough = walk
    // Nothing at all there is a device that was on a version without handouts, not a deletion (that's '').
    const handout = keep.handout == null && other.handout ? String(other.handout) : handoutResults(keep.handout, other.handout)
    if (handout) out.handout = handout
  } else if (table === 'weeks') {
    const test = weekTest(keep.test, other.test)
    if (test) out.test = test
    const walk = walkProgress(keep.walkthrough, other.walkthrough)
    if (walk) out.walkthrough = walk
  } else if (table === 'course_tests' || table === 'code_tests') Object.assign(out, testRow(keep, other))
  return out
}
