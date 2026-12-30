// Worksheets: written questions (maths working, short written answers) you do
// on paper. Claude writes one from the course's topics, copying your past-paper
// examples; you do it by hand, then hand in photos or a PDF, from the computer,
// the phone app or the website (the worksheet's QR code or link opens it there).
// The computer marks it against the mark scheme, line by line.
//
// Three synced tables: worksheets, worksheet_submissions (each go you hand in,
// with its marks) and worksheet_pages (its photos and PDFs, as data URLs, a row
// each). Pages can arrive after the go they're for, so a go says how many it has
// and is only marked once they're all here.

import { z } from 'zod'
import type { CourseTestLevel } from './course'
import { COURSE_TEST_LEVELS } from './course'

export const WORKSHEET_STYLES = ['maths', 'written', 'mix'] as const
export type WorksheetStyle = (typeof WORKSHEET_STYLES)[number]
export const WORKSHEET_STYLE_INFO: Record<WorksheetStyle, { label: string; prompt: string }> = {
  maths: { label: 'Working out', prompt: 'Questions done with written working, whichever the topic calls for: calculations, derivations, proofs (induction, bounds, resolution), solving recurrences, and running an algorithm by hand (draw the tree or heap after each step, fill in the table, list the order nodes are visited, show the values and what gets pruned). Most of the marks are for method.' },
  written: { label: 'Written answers', prompt: 'Short and medium written questions: define, explain, describe, compare, evaluate. No calculations unless the topic needs them.' },
  mix: { label: 'A mix', prompt: 'A mix: working-out questions (calculations, proofs, running an algorithm by hand) where the topic has them, and short written questions where it doesn’t.' }
}
export const WORKSHEET_COUNT = { min: 1, max: 20, usual: 6 } as const
/** A whole week's worksheet: a question on every topic (at least 4), each short enough to get through them all. */
export const weekWorksheetSetup = (weekId: string, topics: number): WorksheetSetup =>
  cleanWorksheetSetup({
    weekIds: [weekId],
    count: Math.max(4, topics),
    style: 'mix',
    instructions: 'This covers a whole week in one sitting, so keep each question short: about 3 to 6 marks, on the most examinable part of its topic.'
  })
export const WORKSHEET_MARKS_MAX = 20

export interface WorksheetSetup {
  /** The weeks it covers; empty for every week with topics. */
  weekIds: string[]
  count: number
  style: WorksheetStyle
  difficulty: CourseTestLevel
  instructions: string
  /** It came from someone else (the marketplace, or a week they shared), so it isn't yours to put up. */
  shared?: boolean
}

export function cleanWorksheetSetup(s: Partial<WorksheetSetup>): WorksheetSetup {
  return {
    weekIds: Array.isArray(s.weekIds) ? s.weekIds.filter((x) => typeof x === 'string') : [],
    count: Math.max(WORKSHEET_COUNT.min, Math.min(WORKSHEET_COUNT.max, Math.round(Number(s.count) || WORKSHEET_COUNT.usual))),
    style: WORKSHEET_STYLES.includes(s.style as WorksheetStyle) ? s.style! : 'maths',
    difficulty: COURSE_TEST_LEVELS.includes(s.difficulty as CourseTestLevel) ? s.difficulty! : 'examples',
    instructions: (s.instructions ?? '').slice(0, 4000),
    ...(s.shared === true ? { shared: true } : {})
  }
}

/**
 * The topic of each question: the ones you need most first, less so once a
 * worksheet has asked about them. Topics you need about as much as each other
 * are spread over the course, so a short worksheet isn't all Week 1. With
 * enough questions to go round, every topic gets one first.
 * `needs` is in course order, and so is what comes back.
 */
export function worksheetTopics(count: number, needs: Map<string, number>, asked: readonly string[] = []): string[] {
  const topics = [...needs.keys()]
  if (!topics.length) return []
  const times = topics.map((t) => asked.filter((a) => a === t).length)
  const picks: number[] = count >= topics.length ? topics.map((_, i) => i) : []
  for (const i of picks) times[i]++
  while (picks.length < count) {
    const used = topics.flatMap((_, i) => (times[i] ? [i] : []))
    const gap = (i: number) => Math.min(...used.map((u) => Math.abs(u - i)), topics.length)
    const worth = (i: number) => Math.round((10 * (needs.get(topics[i]) ?? 0)) / (1 + times[i]))
    const best = topics.map((_, i) => i).reduce((a, b) => (worth(b) > worth(a) || (worth(b) === worth(a) && gap(b) > gap(a)) ? b : a))
    picks.push(best)
    times[best]++
  }
  return picks.sort((a, b) => a - b).map((i) => topics[i])
}

/** Questions written in one AI call, at most. */
export const WORKSHEET_PART = 5
/** A worksheet's plan cut into parts of about the same size, in order. */
export function worksheetParts(plan: readonly string[]): string[][] {
  const n = Math.ceil(plan.length / WORKSHEET_PART)
  return Array.from({ length: n }, (_, i) => plan.slice(Math.round((i * plan.length) / n), Math.round(((i + 1) * plan.length) / n)))
}

export interface WorksheetQuestion {
  topic: string
  q: string
  /** A full worked answer. */
  answer: string
  /** The mark scheme: a mark each. */
  points: string[]
}

export interface Worksheet {
  id: string
  course_id: string
  name: string
  setup: WorksheetSetup
  questions: WorksheetQuestion[]
  written_at: string
  updated_at: string
}

/** Questions from someone else's copy, checked and trimmed to what a question has; null when they aren't a worksheet's. */
export function sharedWorksheetQuestions(list: unknown): WorksheetQuestion[] | null {
  if (!Array.isArray(list) || !list.length || list.length > 100) return null
  const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
  const ok = list.every((q: Partial<WorksheetQuestion> | null) => !!q && text(q.q) && typeof q.answer === 'string' && Array.isArray(q.points) && q.points.length > 0 && q.points.length <= WORKSHEET_MARKS_MAX && q.points.every(text))
  return ok ? (list as WorksheetQuestion[]).map((q) => ({ topic: typeof q.topic === 'string' ? q.topic : '', q: q.q, answer: q.answer, points: [...q.points] })) : null
}

export const worksheetMarks = (w: Pick<Worksheet, 'questions'>) => w.questions.reduce((n, q) => n + q.points.length, 0)

/** How one question went: which mark points you got (their places in the scheme). */
export interface WorksheetMark {
  got: number[]
  /** What the marker read in your answer, so you can see if it misread you ('' when there was nothing). */
  read: string
  feedback: string
}

export interface WorksheetResult {
  score: number
  total: number
  /** In the worksheet's question order. */
  marks: WorksheetMark[]
  /** The review as a whole. */
  overall: string
  at: string
}

export interface WorksheetSubmission {
  id: string
  worksheet_id: string
  /** Anything you wanted the marker to know. */
  note: string
  /** How many pages were handed in, and how many have arrived on this device. */
  pages: number
  here: number
  result: WorksheetResult | null
  error: string | null
  created_at: string
}

export interface WorksheetPage {
  id: string
  name: string
  /** A picture or a PDF, as a data URL. */
  data: string
}

/** A course's worksheet in a list: its latest marks, and whether one's waiting to be marked. */
export interface WorksheetSummary {
  id: string
  course_id: string
  name: string
  /** The weeks it covers; empty for every week. */
  weekIds: string[]
  questions: number
  marks: number
  written_at: string
  goes: number
  last: { score: number; total: number; at: string } | null
  waiting: boolean
}

export interface WorksheetFull extends Worksheet {
  course_name: string
  /** Newest first. */
  submissions: WorksheetSubmission[]
}

/** A score worked out from the points got: never more than the scheme has. */
export function worksheetResult(questions: readonly WorksheetQuestion[], marks: readonly Partial<WorksheetMark>[], overall: string, at: string): WorksheetResult {
  const clean = questions.map((q, i): WorksheetMark => {
    const m = marks[i]
    const got = [...new Set((m?.got ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n < q.points.length))].sort((a, b) => a - b)
    return { got, read: (m?.read ?? '').slice(0, 8000), feedback: (m?.feedback ?? '').slice(0, 4000) }
  })
  return { score: clean.reduce((n, m) => n + m.got.length, 0), total: questions.reduce((n, q) => n + q.points.length, 0), marks: clean, overall: overall.slice(0, 4000), at }
}

// ---------------------------------------------------------------------------
// Handing in

export const MAX_PAGES = 20
/** A PDF, at most (bytes); pictures are shrunk well below this. */
export const MAX_PDF_BYTES = 12 * 1024 * 1024
/** One page as a data URL, and all of a go's together, at most: they sync in one request. */
export const MAX_PAGE_CHARS = Math.ceil(MAX_PDF_BYTES / 3) * 4 + 100
export const MAX_SUBMISSION_CHARS = 30_000_000
/** A page's type and base64, or null when it isn't a picture or a PDF. (Only the start is matched: a regex over a whole PDF can run out of stack.) */
export function parsePage(data: string): { mime: string; base64: string } | null {
  const head = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,(?=[A-Za-z0-9+/])/.exec(data.slice(0, 80))
  return head ? { mime: head[1], base64: data.slice(head[0].length) } : null
}
/** Answers typed in the app, handed in as a page of text. */
const TYPED = 'data:text/plain;base64,'
export const MAX_TYPED_CHARS = 20_000
export function typedPage(text: string): { name: string; data: string } {
  const bytes = new TextEncoder().encode(text.slice(0, MAX_TYPED_CHARS))
  let raw = ''
  for (const b of bytes) raw += String.fromCharCode(b)
  return { name: 'Typed answer', data: TYPED + btoa(raw) }
}
/** A typed page's base64, or null when it isn't one. */
export const parseTyped = (data: string): string | null => (data.startsWith(TYPED) && data.length > TYPED.length ? data.slice(TYPED.length) : null)
export const isPdfPage = (p: Pick<WorksheetPage, 'data'>) => p.data.startsWith('data:application/pdf')

// ---------------------------------------------------------------------------
// Opening one on another device

/** The website, which every account can open its worksheets on. */
export const SITE_URL = 'https://studywise.davidxie.dev'
const ID = /^[A-Za-z0-9-]{8,64}$/
/** What the QR code holds: the worksheet on the website. You still have to be signed in to see it. */
export const worksheetLink = (id: string) => `${SITE_URL}/?worksheet=${encodeURIComponent(id)}`
/** The same worksheet in the phone app. */
export const worksheetAppLink = (id: string) => `studywise://worksheet/${encodeURIComponent(id)}`
/** The worksheet a link opens, or null. */
export function worksheetFromLink(link: string): string | null {
  let id: string | null = null
  try {
    const u = new URL(link)
    if (u.protocol === 'studywise:') id = /^studywise:\/*worksheet\/([^/?#]+)/i.exec(link)?.[1] ?? null
    else id = u.searchParams.get('worksheet')
    id = id && decodeURIComponent(id)
  } catch {
    return null
  }
  return id && ID.test(id) ? id : null
}

// ---------------------------------------------------------------------------
// What Claude sends back

export const AiWorksheet = z.object({
  title: z.string().default(''),
  questions: z
    .array(
      z.object({
        topic: z.string().default(''),
        q: z.string(),
        answer: z.string(),
        /** The mark scheme: one point per mark. */
        points: z.array(z.string())
      })
    )
    .min(1)
})
export type AiWorksheet = z.infer<typeof AiWorksheet>

export const AiWorksheetMark = z.object({
  marks: z.array(
    z.object({
      /** The question's number on the worksheet, from 1. */
      n: z.number().int(),
      read: z.string().default(''),
      /** The numbers of the mark points earned, from 1. */
      got: z.array(z.number().int()).default([]),
      feedback: z.string().default('')
    })
  ),
  overall: z.string().default('')
})
export type AiWorksheetMark = z.infer<typeof AiWorksheetMark>
