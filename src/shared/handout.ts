// Handouts: a topic as a printable class handout. Aims on the front, short
// notes, boxed key facts and examples worked through like a teacher would at the
// board, then practice and exam questions with room to write, and the answers
// at the back. Claude writes one per topic.
//
// You do it on paper or on an iPad with the lesson open on the computer, a step
// at a time: read a bit, have a go, send a photo or PDF of your working (see
// @shared/drops), get it marked with pointers, and try again until it's right.
// The PDF comes blank, filled in, or with your marks.

import { z } from 'zod'
import { WORKSHEET_MARKS_MAX, type WorksheetQuestion } from './worksheet'

/** Settings key: topics whose handout you deleted, so the marketplace's isn't put back by itself. */
export const HANDOUTS_DELETED_SETTING = 'handouts.deleted'

export const HANDOUT_KINDS = ['practice', 'exploration', 'exam'] as const
export type HandoutKind = (typeof HANDOUT_KINDS)[number]
export const HANDOUT_KIND_LABEL: Record<HandoutKind, string> = { practice: 'Practice', exploration: 'Exploration', exam: 'Exam question' }

export interface HandoutPart {
  q: string
  /** Every line of working, up to the answer. */
  working: string
  answer: string
  /** The mark scheme: a mark each. */
  points: string[]
}
export interface HandoutQuestion {
  type: 'question'
  kind: HandoutKind
  /** What all the parts share ('' when there's nothing to say first). */
  stem: string
  hint?: string
  parts: HandoutPart[]
}
/** One line of a worked example: what the teacher says, then what they write. */
export interface ExampleStep {
  say: string
  working: string
}
/** A question already solved, a step at a time. Nothing to hand in. */
export interface HandoutExample {
  type: 'example'
  /** What it solves. */
  stem: string
  steps: ExampleStep[]
  answer: string
  hint?: string
}
export type HandoutBlock = { type: 'heading'; text: string } | { type: 'notes'; md: string; hint?: string } | { type: 'box'; title: string; md: string } | HandoutExample | HandoutQuestion

/** Your latest go at one question. */
export interface HandoutResult {
  /** The mark points you got, counted through all its parts. */
  got: number[]
  read: string
  feedback: string
  at: string
  /** How many goes you've had. */
  goes: number
  /** You marked this go yourself; `read` is what you typed. */
  self?: boolean
  /** The goes before this one, oldest first (the last few): getting it wrong still counts towards what to practise. */
  earlier?: { got: number[]; at: string }[]
}

export interface Handout {
  title: string
  aims: string[]
  blocks: HandoutBlock[]
  written_at: string
  /** By the question's place in `blocks`. Yours: never shared. */
  results: Record<string, HandoutResult>
  /** Worked examples you've ticked, by place. Yours: never shared. */
  ticks?: Record<string, ExampleTick>
  /** Sections you've ticked as already known, by their heading's place. Yours: never shared. */
  known?: Record<string, KnownTick>
}
/** A section ticked as already known. */
export interface KnownTick extends ExampleTick {
  /** Ticking it finished the topic, or the week: undone with it. */
  finished?: boolean
  week?: boolean
}
/** A worked example ticked (or unticked again, kept so the later of two devices wins). */
export interface ExampleTick {
  on: boolean
  at: string
  /** The topic's place before and after ticking it, so a slip can be undone. */
  from?: number
  to?: number
}

export const questionPoints = (q: Pick<HandoutQuestion, 'parts'>): string[] => q.parts.flatMap((p) => p.points)

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
/** a, b, c… ('' when there's only one part). */
export const partLetter = (q: Pick<HandoutQuestion, 'parts'>, i: number) => (q.parts.length > 1 ? LETTERS[i] : '')

/** Every question's and worked example's name, by its place: "Practice 1.1", numbered within its section. */
export function questionLabels(blocks: readonly HandoutBlock[]): Map<number, string> {
  const out = new Map<number, string>()
  let section = 0
  let seen: Partial<Record<HandoutKind | 'example', number>> = {}
  blocks.forEach((b, i) => {
    if (b.type === 'heading') {
      section++
      seen = {}
    } else if (b.type === 'question' || b.type === 'example') {
      const kind = b.type === 'example' ? 'example' : b.kind
      const n = (seen[kind] = (seen[kind] ?? 0) + 1)
      out.set(i, `${kind === 'example' ? 'Worked Example' : HANDOUT_KIND_LABEL[kind]} ${Math.max(1, section)}.${n}`)
    }
  })
  return out
}
/** Each heading's number, by its place. */
export const headingNumbers = (blocks: readonly HandoutBlock[]): Map<number, number> => new Map(blocks.flatMap((b, i) => (b.type === 'heading' ? [i] : [])).map((i, n) => [i, n + 1]))

/** A step of the lesson: what to read, then the question to try (null when it ends on reading). */
export interface HandoutStep {
  section: string
  read: number[]
  question: number | null
}
export function handoutSteps(blocks: readonly HandoutBlock[]): HandoutStep[] {
  const steps: HandoutStep[] = []
  let section = ''
  let read: number[] = []
  blocks.forEach((b, i) => {
    if (b.type === 'question') {
      steps.push({ section, read, question: i })
      read = []
      return
    }
    if (b.type === 'heading') section = b.text
    read.push(i)
  })
  if (read.length) steps.push({ section, read, question: null })
  return steps
}

export const isRight = (q: HandoutQuestion, r: HandoutResult | undefined) => !!r && r.got.length >= questionPoints(q).length
/** Exam questions are extension: there to try, but nothing waits for them. (Unless they're all a handout has.) */
export const isExtra = (blocks: readonly HandoutBlock[], b: HandoutBlock | undefined): boolean => b?.type === 'question' && b.kind === 'exam' && blocks.some((x) => x.type === 'question' && x.kind !== 'exam')
/** The heading a block's under, by place (its own place for a heading). -1 before the first. */
export const sectionHeading = (blocks: readonly HandoutBlock[], block: number): number => blocks.findLastIndex((b, i) => i <= block && b.type === 'heading')
/** It's in a section you've ticked as already known. */
export const isKnown = (h: Pick<Handout, 'blocks' | 'known'>, block: number): boolean => !!h.known?.[sectionHeading(h.blocks, block)]?.on
/** Parts whose answer takes words or working, so there's something for the AI marker to judge. The rest are right or wrong at a glance. */
export function isWordy(p: Pick<HandoutPart, 'answer' | 'points'>): boolean {
  const words = p.answer.replace(/\$\$?[^$]*\$\$?/g, ' ').match(/\p{L}{2,}/gu) ?? []
  return p.points.length > 1 || words.length >= 6
}
/** The questions that count towards finishing it: not ones left out because you know their section, unless you tried them anyway. */
const coreQuestions = (h: Pick<Handout, 'blocks' | 'results' | 'known'>) => h.blocks.flatMap((b, i) => (b.type === 'question' && !isExtra(h.blocks, b) && (h.results?.[i] || !isKnown(h, i)) ? [{ b, i, r: h.results?.[i] as HandoutResult | undefined }] : []))
/** Questions right so far, and how many there are, without the exam ones (`extra`: how many of those) or untried ones in sections you know. */
export function handoutProgress(h: Pick<Handout, 'blocks' | 'results' | 'known'>): { right: number; tried: number; total: number; extra: number } {
  const qs = coreQuestions(h)
  return { right: qs.filter(({ b, r }) => isRight(b, r)).length, tried: qs.filter((x) => x.r).length, total: qs.length, extra: h.blocks.filter((b) => isExtra(h.blocks, b)).length }
}

/** Under this much of the marks, a finished handout warns you: the topic's worth another look; under the lower one, that you don't know it yet. */
export const HANDOUT_GOOD = 0.7
export const HANDOUT_WEAK = 0.5
/**
 * Every question but the exam ones tried and handed in: the topic counts as gone
 * through, whatever you got. `level` says how well it went, so a weak one can say so. Null until then.
 * Sections you've ticked as known don't wait for their questions (no `percent` when that's all of them).
 */
export function handoutFinished(h: Pick<Handout, 'blocks' | 'results' | 'known'>): { percent: number | null; level: 'good' | 'shaky' | 'weak' } | null {
  const qs = coreQuestions(h)
  if (!qs.length && h.blocks.some((b, i) => b.type === 'question' && !isExtra(h.blocks, b) && isKnown(h, i))) return { percent: null, level: 'good' }
  const total = qs.reduce((n, q) => n + questionPoints(q.b).length, 0)
  if (!total || !qs.every((q) => q.r)) return null
  const share = qs.reduce((n, q) => n + q.r!.got.length, 0) / total
  // Rounded down, so it never says 70% under a warning for less.
  return { percent: Math.floor(share * 100 + 1e-9), level: share >= HANDOUT_GOOD ? 'good' : share >= HANDOUT_WEAK ? 'shaky' : 'weak' }
}

// ---------------------------------------------------------------------------
// Which of the topic's sections each worked example covers, so doing it ticks
// them off, and you can swap between the handout and learning it in the app

/** One worked example (a practice question, in a handout without any) and the sections it covers: `from` up to, not including, `to`. */
export interface HandoutUnit {
  block: number
  from: number
  to: number
}

const STOP = new Set('the and for with that this from are was you your its what how why when which where does into then than have has not can one two each all use using it is in of to a an on at by as be or do we so if'.split(' '))
function wordsOf(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const w of text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []) {
    if (w.length < 2 || STOP.has(w)) continue
    const stem = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w
    out.set(stem, (out.get(stem) ?? 0) + 1)
  }
  return out
}
/** How alike each of `a` is to each of `b`, 0 to 1: shared words, the rare ones counting most. */
export function likeness(a: string[], b: string[]): number[][] {
  const [x, y] = [a.map(wordsOf), b.map(wordsOf)]
  const all = [...x, ...y]
  const seen = new Map<string, number>()
  for (const d of all) for (const w of d.keys()) seen.set(w, (seen.get(w) ?? 0) + 1)
  const weigh = (d: Map<string, number>) => {
    const v = new Map([...d].map(([w, n]) => [w, (1 + Math.log(n)) * Math.log((all.length + 1) / seen.get(w)!)]))
    const size = Math.sqrt([...v.values()].reduce((n, z) => n + z * z, 0)) || 1
    return new Map([...v].map(([w, z]) => [w, z / size]))
  }
  const [p, q] = [x.map(weigh), y.map(weigh)]
  return p.map((d) => q.map((e) => [...d].reduce((n, [w, z]) => n + z * (e.get(w) ?? 0), 0)))
}
/** Share `many` things out over `few` in order, every one of the few getting at least one, the best fit overall: which of the few each goes to. */
function shareOut(score: (many: number, few: number) => number, many: number, few: number): number[] {
  const best = Array.from({ length: many }, () => new Array<number>(few).fill(-Infinity))
  const moved = Array.from({ length: many }, () => new Array<boolean>(few).fill(false))
  for (let i = 0; i < many; i++)
    for (let j = 0; j < Math.min(few, i + 1); j++) {
      const stay = i ? best[i - 1][j] : -Infinity
      const move = i && j ? best[i - 1][j - 1] : i ? -Infinity : j ? -Infinity : 0
      moved[i][j] = move > stay
      best[i][j] = Math.max(stay, move) + score(i, j)
    }
  const out = new Array<number>(many)
  for (let i = many - 1, j = few - 1; i >= 0; i--) {
    out[i] = j
    if (moved[i][j] && j) j--
  }
  return out
}

/** The handout's worked examples matched to the topic's sections: both go through it in the same order, so by order and by the words they share. */
export function handoutUnits(blocks: readonly HandoutBlock[], sections: readonly { heading: string; notes: string }[]): HandoutUnit[] {
  const examples = blocks.some((b) => b.type === 'example')
  const units: { block: number; text: string }[] = []
  let text = ''
  let heading = ''
  blocks.forEach((b, i) => {
    if (b.type === 'heading') heading = b.text
    else if (b.type === 'notes') text += `\n${b.md}`
    else if (b.type === 'box') text += `\n${b.title}\n${b.title}\n${b.md}`
    else if (b.type === 'example' || (!examples && !isExtra(blocks, b))) {
      units.push({ block: i, text: `${heading}\n${heading}\n${text}\n${b.stem}` })
      text = ''
    }
  })
  if (!units.length || !sections.length) return []
  // Notes after the last one belong to it.
  units[units.length - 1].text += text
  const texts = units.map((u) => u.text)
  const alike = likeness(texts, sections.map((s) => `${s.heading}\n${s.heading}\n${s.heading}\n${s.notes}`))
  // What a section's called says most about which example it goes with.
  const named = likeness(texts, sections.map((s) => s.heading))
  const [m, n] = [units.length, sections.length]
  // Leaning towards the same way through both, for sections that match nothing much.
  const fit = (u: number, s: number) => alike[u][s] + named[u][s] - 0.15 * Math.abs((u + 0.5) / m - (s + 0.5) / n)
  if (n >= m) {
    const unitOf = shareOut((s, u) => fit(u, s), n, m)
    return units.map((u, k) => ({ block: u.block, from: unitOf.indexOf(k), to: unitOf.lastIndexOf(k) + 1 }))
  }
  // More examples than sections: a section is covered by the last of its examples.
  const sectionOf = shareOut(fit, m, n)
  return units.map((u, k) => ({ block: u.block, from: sectionOf[k], to: sectionOf[k] + (sectionOf[k + 1] === sectionOf[k] ? 0 : 1) }))
}

/** A worked example's done: ticked, in a section you know, or you've tried the question after it (which is how one done on paper gets ticked). */
export function exampleDone(h: Pick<Handout, 'blocks' | 'results' | 'ticks' | 'known'>, block: number): boolean {
  if (h.ticks?.[block]?.on || h.results?.[block] || isKnown(h, block)) return true
  const next = h.blocks.findIndex((b, i) => i > block && b.type === 'question')
  return next >= 0 && !isExtra(h.blocks, h.blocks[next]) && !!h.results?.[next]
}
/** You've been through its sections already, whichever way you learnt them. */
export const unitCovered = (u: HandoutUnit, section: number) => (u.to > u.from ? u.to <= section : u.from < section)
/**
 * How far through the topic's sections you are, counting the handout: on from
 * `section` over each example done, stopping at the first that isn't. The last
 * section waits for the questions (see handoutFinished).
 */
export function handoutReach(h: Pick<Handout, 'blocks' | 'results' | 'ticks' | 'known'>, sections: readonly { heading: string; notes: string }[], section: number): number {
  let at = section
  for (const u of handoutUnits(h.blocks, sections)) {
    if (unitCovered(u, at)) continue
    if (!exampleDone(h, u.block)) break
    at = Math.max(at, u.to)
  }
  return Math.max(section, Math.min(at, sections.length - 1))
}

/** Earlier goes kept at each question. */
const EARLIER_KEPT = 5
/** What a new go at a question keeps of the ones before it: getting it right later doesn't hide that you got it wrong. */
export function earlierGoes(was: HandoutResult | undefined): Pick<HandoutResult, 'earlier'> {
  return was ? { earlier: [...(was.earlier ?? []), { got: was.got, at: was.at }].slice(-EARLIER_KEPT) } : {}
}

/** Every go at every question, for how well you know the topic. */
export function handoutGoes(h: Pick<Handout, 'blocks' | 'results'>): { got: number; of: number; at: string }[] {
  return Object.entries(h.results ?? {}).flatMap(([i, r]) => {
    const q = h.blocks[Number(i)]
    if (q?.type !== 'question') return []
    return [...(r.earlier ?? []), r].map((g) => ({ got: g.got.length, of: questionPoints(q).length, at: g.at }))
  })
}

/** The mark points you've missed, latest first: `since` when you got it on a later go. */
export function handoutMisses(h: Pick<Handout, 'blocks' | 'results'>): { q: string; point: string; at: string; since: boolean }[] {
  return Object.entries(h.results ?? {})
    .flatMap(([i, r]) => {
      const q = h.blocks[Number(i)]
      if (q?.type !== 'question') return []
      const goes = [...(r.earlier ?? []), r]
      return questionPoints(q).flatMap((point, n) => {
        const miss = goes.findLast((g) => !g.got.includes(n))
        return miss ? [{ q: [q.stem, ...q.parts.map((p) => p.q)].filter(Boolean).join(' '), point, at: miss.at, since: r.got.includes(n) }] : []
      })
    })
    .sort((a, b) => Number(a.since) - Number(b.since) || b.at.localeCompare(a.at))
}

/** Your latest go at each handout question, as topicScores reads them. */
export function handoutScores(topics: readonly { title: string; handout: Handout | null | undefined }[]): { questions: { topic: string }[]; result: { answers: { got: number; of: number }[] } }[] {
  return topics.flatMap(({ title, handout: h }) => {
    if (!h) return []
    const answers = Object.entries(h.results ?? {}).flatMap(([i, r]) => {
      const q = h.blocks[Number(i)]
      return q?.type === 'question' ? [{ got: r.got.length, of: questionPoints(q).length }] : []
    })
    return answers.length ? [{ questions: answers.map(() => ({ topic: title })), result: { answers } }] : []
  })
}

/** The questions as the marker takes them: one each, its parts' mark points in order. `only`: just that one. */
export function markable(h: Pick<Handout, 'blocks'>, only: number | null = null): { block: number; q: WorksheetQuestion }[] {
  const labels = questionLabels(h.blocks)
  return h.blocks.flatMap((b, i) => {
    if (b.type !== 'question' || (only !== null && i !== only)) return []
    const each = (f: (p: HandoutPart) => string) => b.parts.map((p, k) => `${partLetter(b, k) ? `(${partLetter(b, k)}) ` : ''}${f(p)}`).join('\n\n')
    const points = b.parts.flatMap((p, k) => p.points.map((x) => (partLetter(b, k) ? `(${partLetter(b, k)}) ${x}` : x)))
    return [{ block: i, q: { topic: '', q: [labels.get(i), b.stem, each((p) => p.q)].filter(Boolean).join('\n\n'), answer: each((p) => [p.working, p.answer && `Answer: ${p.answer}`].filter(Boolean).join('\n\n')), points } }]
  })
}

/** A worked example as the tutor takes it, to be asked about. Null when that isn't one. */
export function exampleAsked(h: Pick<Handout, 'blocks'>, i: number): WorksheetQuestion | null {
  const b = h.blocks[i]
  if (b?.type !== 'example') return null
  return { topic: '', q: `${questionLabels(h.blocks).get(i)} (already worked through on the page; I'm asking about it)\n\n${b.stem}`, answer: [...b.steps.map((s, n) => `Step ${n + 1}. ${[s.say, s.working].filter(Boolean).join('\n\n')}`), b.answer && `Answer: ${b.answer}`].filter(Boolean).join('\n\n'), points: [] }
}

/** How many characters of handwriting fit across the page, and how tall a line of it is. */
const HAND_CHARS = 42
const HAND_LINE_CM = 1.05
/** Room to write a part's working by hand, which takes more than print: every line of it at handwriting size, long ones wrapped, and a bit over for crossing out. A table to fill in is its own room. */
export const gapCm = (p: Pick<HandoutPart, 'working' | 'answer' | 'points'>) => {
  // Maths commands are longer typed than written: \frac{1}{2} is about three characters by hand.
  const written = (l: string) => l.replace(/\\[a-zA-Z]+/g, 'x').replace(/[${}\\*]/g, '').trim().length
  const text = p.working.replace(/```svg[\s\S]*?```/g, 'drawing\n'.repeat(6))
  const lines = [...text.split('\n').filter((l) => l.trim() && !/^\s*([<|]|```)/.test(l)), p.answer].reduce((n, l) => n + Math.ceil(written(l) / HAND_CHARS), 0)
  return Math.round(Math.max(4, Math.min(20, 1.2 + Math.max(lines, p.points.length * 2) * HAND_LINE_CM)) * 10) / 10
}

// ---------------------------------------------------------------------------
// What Claude sends back

export const AiHandout = z.object({
  title: z.string().default(''),
  aims: z.array(z.string()).default([]),
  blocks: z
    .array(
      z.object({
        type: z.enum(['heading', 'notes', 'box', 'example', 'question']),
        /** heading: its words. box: its title. */
        title: z.string().default(''),
        /** notes and box: Markdown. */
        md: z.string().default(''),
        hint: z.string().default(''),
        kind: z.enum(HANDOUT_KINDS).optional(),
        stem: z.string().default(''),
        /** example: what's said and written at each step, and where it ends up. */
        steps: z.array(z.object({ say: z.string().default(''), working: z.string().default('') })).default([]),
        answer: z.string().default(''),
        parts: z.array(z.object({ q: z.string(), working: z.string().default(''), answer: z.string().default(''), points: z.array(z.string()).default([]) })).default([])
      })
    )
    .min(1)
})
export type AiHandout = z.infer<typeof AiHandout>

/** Claude's handout, tidied: empty blocks and questions that can't be marked go. Null when nothing in it can be done. */
export function cleanHandout(a: AiHandout, title: string, at: string): Handout | null {
  const blocks = a.blocks.flatMap((b): HandoutBlock[] => {
    const hint = b.hint.trim() ? { hint: b.hint.trim() } : {}
    if (b.type === 'heading') return b.title.trim() ? [{ type: 'heading', text: b.title.trim().replace(/^\d+[.)]\s*/, '') }] : []
    if (b.type === 'notes') return b.md.trim() ? [{ type: 'notes', md: b.md.trim(), ...hint }] : []
    if (b.type === 'box') return b.md.trim() ? [{ type: 'box', title: b.title.trim(), md: b.md.trim() }] : []
    if (b.type === 'example') {
      const steps = b.steps.map((x) => ({ say: x.say.trim().replace(/^(step\s*)?\d+[.):]\s+/i, ''), working: x.working.trim() })).filter((x) => x.say || x.working)
      return b.stem.trim() && steps.length ? [{ type: 'example', stem: b.stem.trim(), steps, answer: b.answer.trim(), ...hint }] : []
    }
    let left = WORKSHEET_MARKS_MAX
    const parts = b.parts.flatMap((p): HandoutPart[] => {
      if (!p.q.trim() || !(p.answer.trim() || p.working.trim())) return []
      const points = p.points.map((x) => x.trim()).filter(Boolean)
      const kept = (points.length ? points : [`Accuracy: ${p.answer.trim() || 'the right answer'}`]).slice(0, left)
      if (!kept.length) return []
      left -= kept.length
      return [{ q: p.q.trim().replace(/^\(?[a-h]\)\s+/, '').replace(/\[(\d+) (marks?)\]/g, '[$1\u00a0$2]'), working: p.working.trim(), answer: p.answer.trim(), points: kept }]
    })
    return parts.length ? [{ type: 'question', kind: b.kind ?? 'practice', stem: b.stem.trim(), ...hint, parts: parts.slice(0, LETTERS.length) }] : []
  })
  if (!blocks.some((b) => b.type === 'question')) return null
  return { title: a.title.trim() || title, aims: a.aims.map((x) => x.trim()).filter(Boolean).slice(0, 8), blocks, written_at: at, results: {} }
}

/** A handout from someone else's copy (JSON text), without their marks; null when it isn't one. */
export function sharedHandout(text: unknown): string | null {
  if (typeof text !== 'string' || !text) return null
  try {
    const h = JSON.parse(text) as Handout
    const str = (v: unknown): v is string => typeof v === 'string'
    const hint = (v: unknown) => v === undefined || str(v)
    const ok = str(h.title) && Array.isArray(h.aims) && h.aims.every(str) && Array.isArray(h.blocks) && h.blocks.every((b) =>
      b.type === 'heading' ? str(b.text)
      : b.type === 'notes' ? str(b.md) && hint(b.hint)
      : b.type === 'box' ? str(b.title) && str(b.md)
      : b.type === 'example' ? str(b.stem) && str(b.answer) && hint(b.hint) && Array.isArray(b.steps) && b.steps.every((x) => str(x.say) && str(x.working))
      : b.type === 'question' && HANDOUT_KINDS.includes(b.kind) && str(b.stem) && hint(b.hint) && Array.isArray(b.parts) && b.parts.length > 0 && b.parts.every((p) => str(p.q) && str(p.working) && str(p.answer) && Array.isArray(p.points) && p.points.every(str)))
    return ok && h.blocks.some((b) => b.type === 'question') ? JSON.stringify({ title: h.title, aims: h.aims, blocks: h.blocks, written_at: str(h.written_at) ? h.written_at : '', results: {} }) : null
  } catch {
    return null
  }
}
