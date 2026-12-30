// Handouts (see @shared/handout): Claude writes one for a topic from its notes
// and files, kept on the topic. Your working comes in from a phone, an iPad or
// this computer (services/handins) and is marked a question at a time, or the
// whole thing at once. The tutor helps with any question of a handout or a
// worksheet.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb, now } from '../db'
import { getSetting, setSetting } from '../db/repo'
import { runAI } from '../ai'
import type { JobContext } from '../jobs'
import { ONE_CALL_CHARS, ensureWeekDeck, fileBlock, getCourse, getTopic, priorityInstructions, saveProgress, setWeekTrack } from './course'
import { testExamplesForAI } from './examples'
import { listTracker } from './liveProgress'
import { topicSource } from './walkthrough'
import { getWorksheet, markPages, schemeText } from './worksheets'
import { HANDOUTS_DELETED_SETTING, cleanHandout, exampleAsked, earlierGoes, handoutFinished, handoutReach, markable, questionPoints, type AiHandout, type ExampleTick, type Handout, type HandoutResult, type KnownTick } from '@shared/handout'
import type { Topic } from '@shared/course'
import type { WorksheetQuestion } from '@shared/worksheet'

export const topicTitle = (t: Topic) => t.content?.title ?? t.plan.title
/** Deleted is '', not NULL: that's a device that never had it, and takes it from the others (see progressMerge). */
const setHandout = (topicId: string, h: Handout | null) => getDb().prepare('UPDATE topics SET handout = ? WHERE id = ?').run(h ? JSON.stringify(h) : '', topicId)

/** Topics whose handout is being written now, so it isn't written twice at once. */
const writing = new Set<string>()

/** Write (or write again) a topic's handout. Replaces the one it had, and your marks on it. */
export async function writeHandout(topicId: string, ctx: JobContext, instructions = ''): Promise<{ topicId: string; title: string; questions: number }> {
  if (writing.has(topicId)) throw new Error('That handout is being written already.')
  writing.add(topicId)
  const work = mkdtempSync(join(tmpdir(), 'sw-handout-'))
  try {
    return await write(getTopic(topicId), ctx, instructions, work)
  } finally {
    writing.delete(topicId)
    rmSync(work, { recursive: true, force: true })
  }
}

async function write(t: Topic, ctx: JobContext, instructions: string, work: string): Promise<{ topicId: string; title: string; questions: number }> {
  const c = getCourse(t.course_id)
  const week = c.weeks.find((w) => w.id === t.week_id)
  const title = topicTitle(t)
  ctx.meta({ topicId: t.id, weekId: t.week_id, courseId: c.id })
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing the handout for ${title}…`)
  live({ stage: 'Reading the topic…', percent: 0.02 })
  const { source, attach, names } = await topicSource(t, work)
  // The written notes first (they say what matters), then as much of the files as fits.
  const notes = t.content && names.length ? fileBlock(`${title} (notes)`, t.content.sections.map((s) => `## ${s.heading}\n${s.notes}`).join('\n\n')).slice(0, ONE_CALL_CHARS) : ''
  const text = [notes, source.slice(0, Math.max(0, ONE_CALL_CHARS - notes.length))].filter(Boolean).join('\n\n')
  if (!text && !attach.length) throw new Error('Write this topic, or add files to its week, first.')
  const sections = t.content ? t.content.sections.map((s) => s.heading) : (t.plan.sections ?? [])
  const examples = testExamplesForAI(c.id, undefined, false)
  const questions = Math.max(4, Math.min(8, sections.length + 2))
  live({ stage: 'Sending it to Claude…', percent: 0.08, log: names.length ? names.map((n) => `Attached ${n}`) : ['Using the written notes'] })
  const r = await runAI<AiHandout>({
    task: 'course_handout',
    vars: {
      module: c.module || c.name,
      level: c.level,
      week: week?.label ?? c.name,
      topic: title,
      covers: sections.join('; ') || t.plan.goal || title,
      size: `a worked example for each method, about ${questions} questions in all (practice, and 1 to 3 exam questions at the end), 6 to 10 printed pages with the room to write`,
      examples: examples.text || '(None: write them exam-style.)',
      files: names.length ? names.join(', ') : 'none (the notes are included below)',
      source_text: text,
      instructions: priorityInstructions(instructions)
    },
    files: attach.length || examples.files.length ? [...attach, ...examples.files] : undefined,
    deckId: ensureWeekDeck(t.week_id),
    signal: ctx.signal,
    onEvent: listTracker(live, 0.08, 0.97, { key: 'stem', after: 'blocks', expected: questions, noun: 'question' })
  }).finally(examples.done)
  const h = cleanHandout(r.data, title, now())
  if (!h) throw new Error('Claude didn’t write any usable questions. Try again.')
  setHandout(t.id, h)
  setSetting(HANDOUTS_DELETED_SETTING, getSetting<string[]>(HANDOUTS_DELETED_SETTING, []).filter((x) => x !== t.id))
  // Links opened for the one it replaces carry its questions (and its PDF).
  getDb().prepare("DELETE FROM drops WHERE kind = 'handout' AND target = ?").run(t.id)
  return { topicId: t.id, title, questions: h.blocks.filter((b) => b.type === 'question').length }
}

export function deleteHandout(topicId: string): void {
  setHandout(topicId, null)
  setSetting(HANDOUTS_DELETED_SETTING, [...new Set([...getSetting<string[]>(HANDOUTS_DELETED_SETTING, []), topicId])].slice(-2000))
}

/**
 * What you've done on the handout counts as if you'd gone through it in the app,
 * so you can swap between the two: each worked example done ticks off the
 * topic's sections it covers, and with every question but the exam ones tried,
 * the topic (what you got wrong is for the topic map and cram papers, see
 * ./mastery). A week whose topics are then all done is ticked as learnt.
 */
function learnFromHandout(topicId: string, h: Handout): void {
  const t = getTopic(topicId)
  if (t.status !== 'ready' || (t.progress.done && !t.progress.marked)) return
  if (!handoutFinished(h)) {
    if (t.progress.done || !t.content) return
    const section = handoutReach(h, t.content.sections, t.progress.section)
    if (section > t.progress.section) saveProgress(topicId, { ...t.progress, section, step: null })
    return
  }
  saveProgress(topicId, { ...t.progress, done: true, marked: false, knowFailed: false, section: t.content?.sections.length ?? t.progress.section, step: null })
  const w = getCourse(t.course_id).weeks.find((x) => x.id === t.week_id)
  if (w && !w.learnt && w.topics.every((x) => x.progress.done)) setWeekTrack(w.id, { learnt: true })
}

const NONE = 'This topic has no handout any more.'
function handoutOf(topicId: string): { t: Topic; h: Handout } {
  const t = getTopic(topicId)
  if (!t.handout) throw new Error(NONE)
  return { t, h: { ...t.handout, results: t.handout.results ?? {} } }
}

/**
 * Which mark points of a question you got, by your own marking (no Claude needed).
 * `go`: a new go you've marked yourself, with what you typed; without it, the
 * marks on the last go are corrected.
 */
export function setHandoutMark(topicId: string, block: number, got: number[], go?: { read: string }): Handout {
  const { h } = handoutOf(topicId)
  const q = h.blocks[block]
  const was = h.results[block]
  if (q?.type !== 'question') throw new Error('That question isn’t in the handout any more.')
  const n = questionPoints(q).length
  const base: Omit<HandoutResult, 'got' | 'at'> = go ? { read: go.read.trim(), feedback: '', goes: (was?.goes ?? 0) + 1, self: true, ...earlierGoes(was) } : (was ?? { read: '', feedback: '', goes: 0 })
  const next = { ...h, results: { ...h.results, [block]: { ...base, got: [...new Set(got.filter((x) => x < n))].sort((a, b) => a - b), at: now() } } }
  setHandout(topicId, next)
  learnFromHandout(topicId, next)
  return next
}

/** Tick a worked example (or take it back): the topic's sections it covers are ticked off with it. */
export function tickHandoutExample(topicId: string, block: number, on: boolean): Handout {
  const { t, h } = handoutOf(topicId)
  if (h.blocks[block]?.type !== 'example') throw new Error('That example isn’t in the handout any more.')
  const was = h.ticks?.[block]
  const save = (tick: ExampleTick) => {
    const next: Handout = { ...h, ticks: { ...h.ticks, [block]: tick } }
    setHandout(topicId, next)
    return next
  }
  const from = t.progress.section
  const at = now()
  const next = save({ on, at })
  if (on) {
    learnFromHandout(topicId, next)
    const to = getTopic(topicId).progress.section
    return to > from ? save({ on, at, from, to }) : next
  }
  // Ticked by mistake: back to where you were, unless you've gone on since.
  if (was?.on && was.from !== undefined && was.to === from && !t.progress.done) saveProgress(topicId, { ...t.progress, section: was.from, step: null })
  return next
}

/**
 * Tick a section as already known (or take it back): its worked examples count
 * as done and its questions aren't waited for, so what they cover is ticked off
 * in the topic. It says nothing about your marks: only questions you try do.
 */
export function setHandoutKnown(topicId: string, block: number, on: boolean): Handout {
  const { t, h } = handoutOf(topicId)
  if (h.blocks[block]?.type !== 'heading') throw new Error('That section isn’t in the handout any more.')
  const was = h.known?.[block]
  if (!!was?.on === on) return h
  const save = (tick: KnownTick) => {
    const next: Handout = { ...h, known: { ...h.known, [block]: tick } }
    setHandout(topicId, next)
    return next
  }
  const learnt = () => !!getCourse(t.course_id).weeks.find((w) => w.id === t.week_id)?.learnt
  const at = now()
  const next = save({ on, at })
  if (on) {
    const week = learnt()
    learnFromHandout(topicId, next)
    const p = getTopic(topicId).progress
    const finished = p.done && !t.progress.done
    if (!finished && p.section <= t.progress.section) return next
    return save({ on, at, from: t.progress.section, to: p.section, ...(finished ? { finished } : {}), ...(learnt() && !week ? { week: true } : {}) })
  }
  // Ticked by mistake: back to where you were, unless you've gone on since, then on again as far as the rest of what you've done goes.
  if (was?.from !== undefined && was.to === t.progress.section && t.progress.done === !!was.finished) {
    saveProgress(topicId, { ...t.progress, done: false, section: was.from, step: null })
    if (was.week) setWeekTrack(t.week_id, { learnt: false })
    learnFromHandout(topicId, next)
  }
  return next
}

/** Start again: your marks and ticks on it go, the handout stays. */
export function resetHandout(topicId: string): Handout {
  const { h } = handoutOf(topicId)
  const next = { ...h, results: {}, ticks: {}, known: {} }
  setHandout(topicId, next)
  return next
}

/** Mark pages against one question (block), or every question that has an answer on them. */
export async function markHandout(topicId: string, block: number | null, input: { pages: { data: string }[]; note: string }, ctx: JobContext): Promise<{ score: number; total: number }> {
  const { t, h } = handoutOf(topicId)
  const items = markable(h, block)
  if (!items.length) throw new Error('That question isn’t in the handout any more.')
  const before = items
    .flatMap(({ block: b }, i) => {
      const r = h.results[b]
      return r ? [`Question ${i + 1}: ${r.read || '(nothing written)'}\nMarks got: ${r.got.map((n) => n + 1).join(', ') || 'none'}\nWhat you told me: ${r.feedback}`] : []
    })
    .join('\n\n')
  const result = await markPages('course_handout_mark', getCourse(t.course_id), items.map((x) => x.q), { ...input, before }, ctx)
  // As it is now: another question may have been marked meanwhile.
  const now1 = handoutOf(topicId).h
  if (now1.written_at !== h.written_at) throw new Error('The handout was written again while this was being marked.')
  const results: Record<string, HandoutResult> = { ...now1.results }
  let score = 0
  let total = 0
  items.forEach(({ block: b, q }, i) => {
    const m = result.marks[i]
    // Handing in the whole thing: ones left blank keep the marks they had.
    if (block === null && !m.got.length && !m.read.trim()) return
    results[b] = { ...m, at: result.at, goes: (now1.results[b]?.goes ?? 0) + 1, ...earlierGoes(now1.results[b]) }
    score += m.got.length
    total += q.points.length
  })
  if (!total) throw new Error('Claude couldn’t find any answers on those pages.')
  setHandout(topicId, { ...now1, results })
  learnFromHandout(topicId, { ...now1, results })
  return { score, total }
}

/** Quick asks (anything else is your own question). */
const HELP_ASKS: Record<string, string> = {
  hint: 'Give me a pointer: what should I look at or think about next?',
  start: 'I don’t know how to start. Help me work out what the question wants and where to begin.',
  explain: 'Explain the idea behind this question another way, with a different small example.',
  wrong: 'Look at what I handed in. Where does it first go wrong, and what should I be asking myself there?',
  answer: 'Walk me through the full answer, step by step, so I understand why each step happens.'
}

/** Ask the tutor about a question. A conversation: `history` is what's been said so far (kept by the page, not saved). */
export async function questionHelp(
  of: { kind: 'handout' | 'worksheet'; id: string; index: number },
  ask: string,
  history: { role: 'me' | 'tutor'; content: string }[],
  onDelta: (t: string) => void
): Promise<{ text: string }> {
  let q: WorksheetQuestion
  let courseId: string
  let topic: string
  let last: { got: number[]; read: string; feedback: string } | undefined
  if (of.kind === 'handout') {
    const { t, h } = handoutOf(of.id)
    const found = markable(h, of.index)[0]?.q ?? exampleAsked(h, of.index)
    if (!found) throw new Error('That question isn’t in the handout any more.')
    q = found
    courseId = t.course_id
    topic = topicTitle(t)
    last = h.results[of.index]
  } else {
    const w = getWorksheet(of.id)
    q = w.questions[of.index]
    if (!q) throw new Error('That question isn’t in the worksheet any more.')
    courseId = w.course_id
    topic = q.topic
    last = w.submissions.find((s) => s.result)?.result?.marks[of.index]
  }
  const c = getCourse(courseId)
  const missed = last ? q.points.filter((_, i) => !last.got.includes(i)) : []
  const r = await runAI<string>({
    task: 'course_question_help',
    vars: {
      module: c.module || c.name,
      level: c.level,
      topic: topic || '(not given)',
      question: q.q,
      answer: schemeText([q]),
      attempt: last ? `${last.read || '(nothing written)'}\n\nThe marker said: ${last.feedback}\nMarks missed: ${missed.join('; ') || 'none, it’s all right'}` : '(Nothing yet.)',
      history: history.map((m) => `${m.role === 'me' ? 'Me' : 'You'}: ${m.content}`).join('\n\n') || '(nothing yet)',
      request: HELP_ASKS[ask] ?? `Me: ${ask.slice(0, 4000)}`
    },
    deckId: c.weeks[0] ? ensureWeekDeck(c.weeks[0].id) : null,
    onDelta
  })
  return { text: r.text }
}

