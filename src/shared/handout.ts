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
/** Questions right so far, and how many there are. */
export function handoutProgress(h: Pick<Handout, 'blocks' | 'results'>): { right: number; tried: number; total: number } {
  const qs = h.blocks.flatMap((b, i) => (b.type === 'question' ? [{ b, r: h.results[i] }] : []))
  return { right: qs.filter(({ b, r }) => isRight(b, r)).length, tried: qs.filter((x) => x.r).length, total: qs.length }
}

/** Under this much of the marks, a finished handout warns you: the topic's worth another look; under the lower one, that you don't know it yet. */
export const HANDOUT_GOOD = 0.7
export const HANDOUT_WEAK = 0.5
/**
 * Every question tried and handed in: the topic counts as gone through, whatever
 * you got. `level` says how well it went, so a weak one can say so. Null until then.
 */
export function handoutFinished(h: Pick<Handout, 'blocks' | 'results'>): { percent: number; level: 'good' | 'shaky' | 'weak' } | null {
  const qs = h.blocks.flatMap((b, i) => (b.type === 'question' ? [{ of: questionPoints(b).length, r: h.results[i] }] : []))
  const total = qs.reduce((n, q) => n + q.of, 0)
  if (!total || !qs.every((q) => q.r)) return null
  const share = qs.reduce((n, q) => n + q.r.got.length, 0) / total
  // Rounded down, so it never says 70% under a warning for less.
  return { percent: Math.floor(share * 100 + 1e-9), level: share >= HANDOUT_GOOD ? 'good' : share >= HANDOUT_WEAK ? 'shaky' : 'weak' }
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
