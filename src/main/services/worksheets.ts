// Worksheets you do on paper (see @shared/worksheet): Claude writes one from
// the course's topics, leaning on the ones you need most; you hand in photos or
// a PDF on any device; the computer marks them against the mark scheme. Runs on
// the phone too, apart from the writing and marking (the photos sync as rows).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb, uid, now } from '../db'
import { runAI } from '../ai'
import { pickedModel } from '../ai/models'
import type { JobContext } from '../jobs'
import { COURSE_TEST_LEVEL_INFO, type CourseFull } from '@shared/course'
import { topicMastery, topicNeed, type Evidence } from '@shared/mastery'
import { testSourceChars } from '@shared/testSource'
import {
  MAX_PAGES,
  MAX_PAGE_CHARS,
  MAX_SUBMISSION_CHARS,
  WORKSHEET_MARKS_MAX,
  WORKSHEET_STYLE_INFO,
  cleanWorksheetSetup,
  parsePage,
  parseTyped,
  worksheetMarks,
  worksheetParts,
  worksheetResult,
  worksheetTopics,
  type AiWorksheet,
  type AiWorksheetMark,
  type Worksheet,
  type WorksheetFull,
  type WorksheetPage,
  type WorksheetQuestion,
  type WorksheetResult,
  type WorksheetSetup,
  type WorksheetSubmission,
  type WorksheetSummary
} from '@shared/worksheet'
import { courseTestSource, courseTestTopics, ensureWeekDeck, getCourse, priorityInstructions } from './course'
import { testExamplesForAI } from './examples'
import { listTracker, simpleTracker } from './liveProgress'
import { courseEvidence, courseTopicTitles } from './mastery'

interface Row {
  id: string
  course_id: string
  name: string
  setup: string
  questions: string
  device: string
  written_at: string
  updated_at: string
}
interface SubmissionRow {
  id: string
  worksheet_id: string
  note: string
  pages: number
  here: number
  result: string | null
  error: string | null
  created_at: string
}

const parse = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback
  try {
    return (JSON.parse(s) as T) ?? fallback
  } catch {
    return fallback
  }
}

const toWorksheet = (r: Row): Worksheet => ({
  id: r.id,
  course_id: r.course_id,
  name: r.name,
  setup: cleanWorksheetSetup(parse<Partial<WorksheetSetup>>(r.setup, {})),
  questions: parse<WorksheetQuestion[]>(r.questions, []),
  written_at: r.written_at,
  updated_at: r.updated_at
})

const SUBMISSIONS = `SELECT s.*, (SELECT COUNT(*) FROM worksheet_pages p WHERE p.submission_id = s.id) AS here FROM worksheet_submissions s`
const toSubmission = (r: SubmissionRow): WorksheetSubmission => ({ ...r, result: parse<WorksheetResult | null>(r.result, null) })

const submissionsOf = (worksheetId: string) => (getDb().prepare(`${SUBMISSIONS} WHERE s.worksheet_id = ? ORDER BY s.created_at DESC`).all(worksheetId) as SubmissionRow[]).map(toSubmission)

function sheetRow(id: string): Row {
  const r = getDb().prepare('SELECT * FROM worksheets WHERE id = ?').get(id) as Row | undefined
  if (!r) throw new Error('That worksheet isn’t here.')
  return r
}
function submission(id: string): WorksheetSubmission {
  const r = getDb().prepare(`${SUBMISSIONS} WHERE s.id = ?`).get(id) as SubmissionRow | undefined
  if (!r) throw new Error('That go isn’t there any more.')
  return toSubmission(r)
}

/** A course's worksheets, newest first. */
export function listWorksheets(courseId: string): WorksheetSummary[] {
  return (getDb().prepare('SELECT * FROM worksheets WHERE course_id = ? ORDER BY written_at DESC').all(courseId) as Row[]).map((r) => {
    const w = toWorksheet(r)
    const subs = submissionsOf(w.id)
    const last = subs.find((s) => s.result)?.result ?? null
    return {
      id: w.id,
      course_id: w.course_id,
      name: w.name,
      weekIds: w.setup.weekIds,
      questions: w.questions.length,
      marks: worksheetMarks(w),
      written_at: w.written_at,
      goes: subs.length,
      last: last && { score: last.score, total: last.total, at: last.at },
      waiting: subs.some((s) => !s.result && !s.error)
    }
  })
}

/** The course's worksheets written by you (not ones that came from someone else), oldest first. */
export function ownWorksheets(courseId: string): Worksheet[] {
  return (getDb().prepare('SELECT * FROM worksheets WHERE course_id = ? ORDER BY written_at, id').all(courseId) as Row[]).map(toWorksheet).filter((w) => w.questions.length && !w.setup.shared)
}

/** Each of the course's worksheets' questions, as kept (JSON). */
export const worksheetQuestions = (courseId: string): string[] => (getDb().prepare('SELECT questions FROM worksheets WHERE course_id = ?').all(courseId) as { questions: string }[]).map((r) => r.questions)

export function insertWorksheet(w: { id?: string; courseId: string; name: string; setup: WorksheetSetup; questions: WorksheetQuestion[]; device: string; written_at: string }): string {
  const id = w.id ?? uid()
  getDb()
    .prepare('INSERT INTO worksheets (id, course_id, name, setup, questions, device, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, w.courseId, w.name.trim().slice(0, 200) || 'Worksheet', JSON.stringify(w.setup), JSON.stringify(w.questions), w.device, w.written_at, now())
  return id
}

export function getWorksheet(id: string): WorksheetFull {
  const w = toWorksheet(sheetRow(id))
  const c = getDb().prepare('SELECT name FROM courses WHERE id = ?').get(w.course_id) as { name: string } | undefined
  return { ...w, course_name: c?.name ?? 'Course', submissions: submissionsOf(id) }
}

export function renameWorksheet(id: string, name: string): WorksheetFull {
  getDb().prepare('UPDATE worksheets SET name = ?, updated_at = ? WHERE id = ?').run(name.trim().slice(0, 200) || 'Worksheet', now(), id)
  return getWorksheet(id)
}

/** Its goes and their photos go too. */
export function deleteWorksheet(id: string): void {
  getDb().prepare('DELETE FROM worksheets WHERE id = ?').run(id)
}

export function deleteSubmission(id: string): void {
  getDb().prepare('DELETE FROM worksheet_submissions WHERE id = ?').run(id)
}

/** A go's photos and PDFs, in order. */
export function submissionPages(submissionId: string): WorksheetPage[] {
  return getDb().prepare('SELECT id, name, data FROM worksheet_pages WHERE submission_id = ? ORDER BY position').all(submissionId) as WorksheetPage[]
}

/** Throws when these can't be handed in. */
export function checkPages(pages: { name: string; data: string }[]): void {
  if (!pages.length) throw new Error('Add a photo or a PDF of your answers first.')
  if (pages.length > MAX_PAGES) throw new Error(`At most ${MAX_PAGES} pages. Put them in one PDF instead.`)
  for (const p of pages) {
    if (!parsePage(p.data) && !parseTyped(p.data)) throw new Error(`${p.name || 'That file'} isn’t a photo or a PDF.`)
    if (p.data.length > MAX_PAGE_CHARS) throw new Error(`${p.name || 'That file'} is too big (12 MB at most).`)
  }
}

/** A marked go. Its photos aren't kept, so it has no pages. */
export function addMarkedGo(worksheetId: string, go: { note: string; result: WorksheetResult; created_at: string }): string {
  sheetRow(worksheetId)
  const id = uid()
  getDb().prepare('INSERT INTO worksheet_submissions (id, worksheet_id, note, pages, result, error, created_at) VALUES (?, ?, ?, 0, ?, NULL, ?)').run(id, worksheetId, go.note, JSON.stringify(go.result), go.created_at)
  return id
}

/** Hand in a go with its photos and PDFs kept on it (how devices on older versions hand in: this computer marks what they send). */
export function handIn(worksheetId: string, input: { pages: { name: string; data: string }[]; note?: string }): WorksheetSubmission {
  sheetRow(worksheetId)
  const { pages } = input
  checkPages(pages)
  if (pages.reduce((n, p) => n + p.data.length, 0) > MAX_SUBMISSION_CHARS) throw new Error('That’s too much to hand in at once. Use fewer or smaller files.')
  const d = getDb()
  const id = uid()
  d.transaction(() => {
    d.prepare('INSERT INTO worksheet_submissions (id, worksheet_id, note, pages, result, error, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?)').run(id, worksheetId, (input.note ?? '').trim().slice(0, 2000), pages.length, now())
    const ins = d.prepare('INSERT INTO worksheet_pages (id, submission_id, position, name, data) VALUES (?, ?, ?, ?, ?)')
    pages.forEach((p, i) => ins.run(uid(), id, i, p.name.trim().slice(0, 200), p.data))
  })()
  return submission(id)
}

/** Correct the marker: which mark points of a question you really got. */
export function setWorksheetMark(submissionId: string, question: number, got: number[]): WorksheetSubmission {
  const s = submission(submissionId)
  if (!s.result) throw new Error('That go hasn’t been marked yet.')
  const w = toWorksheet(sheetRow(s.worksheet_id))
  if (!w.questions[question]) throw new Error('No such question.')
  const marks = s.result.marks.map((m, i) => (i === question ? { ...m, got } : m))
  const result = worksheetResult(w.questions, marks, s.result.overall, s.result.at)
  getDb().prepare('UPDATE worksheet_submissions SET result = ? WHERE id = ?').run(JSON.stringify(result), submissionId)
  return submission(submissionId)
}

/**
 * Goes ready for this computer to mark: every page has arrived, nothing's gone
 * wrong with them, and the worksheet was written here (so with two computers
 * syncing, only one marks it). One that came from the marketplace was written on
 * none of your computers: the first to find a go waiting takes it from then on.
 */
export function waitingSubmissions(device: string): string[] {
  getDb()
    .prepare(
      `UPDATE worksheets SET device = ?, updated_at = ? WHERE device = '' AND id IN
         (SELECT s.worksheet_id FROM worksheet_submissions s WHERE s.result IS NULL AND s.error IS NULL AND s.pages <= (SELECT COUNT(*) FROM worksheet_pages p WHERE p.submission_id = s.id))`
    )
    .run(device, now())
  return (
    getDb()
      .prepare(
        `SELECT s.id FROM worksheet_submissions s JOIN worksheets w ON w.id = s.worksheet_id
         WHERE s.result IS NULL AND s.error IS NULL AND w.device = ? AND s.pages <= (SELECT COUNT(*) FROM worksheet_pages p WHERE p.submission_id = s.id)
         ORDER BY s.created_at`
      )
      .all(device) as { id: string }[]
  ).map((r) => r.id)
}

/** What marked worksheets say about each topic (for the topic map). */
export function worksheetEvidence(courseId: string): Evidence[] {
  const rows = getDb()
    .prepare('SELECT w.questions, s.result FROM worksheet_submissions s JOIN worksheets w ON w.id = s.worksheet_id WHERE w.course_id = ? AND s.result IS NOT NULL')
    .all(courseId) as { questions: string; result: string }[]
  return rows.flatMap((r) => {
    const qs = parse<WorksheetQuestion[]>(r.questions, [])
    const result = parse<WorksheetResult | null>(r.result, null)
    if (!result) return []
    // One left blank says nothing about the topic: you may have handed in only some of the worksheet.
    const left = (m: WorksheetResult['marks'][number]) => !m.got.length && !m.read.trim()
    return qs.flatMap((q, i): Evidence[] => (q.topic && q.points.length && result.marks[i] && !left(result.marks[i]) ? [{ topic: q.topic, got: result.marks[i].got.length, of: q.points.length, at: result.at }] : []))
  })
}

// ---------------------------------------------------------------------------
// Claude

/** Write a worksheet: a question a line of the plan, the topics you need most coming up most. */
export async function writeWorksheet(courseId: string, input: Partial<WorksheetSetup>, ctx: JobContext, device: string, model?: string): Promise<{ worksheetId: string; questions: number }> {
  const c = getCourse(courseId)
  ctx.meta({ courseId })
  const cleaned = cleanWorksheetSetup(input)
  const setup = { ...cleaned, weekIds: cleaned.weekIds.filter((id) => c.weeks.some((w) => w.id === id)) }
  if (cleaned.weekIds.length && !setup.weekIds.length) throw new Error('That week isn’t in the course any more.')
  // One week's worksheet: its page shows it being written.
  if (setup.weekIds.length === 1) ctx.meta({ courseId, weekId: setup.weekIds[0] })
  const weeks = courseTestTopics(courseId, setup)
  if (!weeks.length) throw new Error('Plan some weeks first: worksheets are made from their topics.')
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing a worksheet for ${c.name}…`)
  live({ stage: 'Working out what to ask…', percent: 0.03 })
  const at = new Date()
  const titles = courseTopicTitles(c, setup.weekIds)
  const asked = (getDb().prepare('SELECT questions FROM worksheets WHERE course_id = ? ORDER BY written_at DESC LIMIT 6').all(courseId) as { questions: string }[]).flatMap((r) => parse<WorksheetQuestion[]>(r.questions, []))
  const picked = worksheetTopics(setup.count, new Map(topicMastery(titles, courseEvidence(courseId, c), at).map((m) => [m.topic, topicNeed(m, at)])), asked.map((q) => q.topic))
  const examples = testExamplesForAI(courseId, undefined, false)
  const level = setup.difficulty === 'examples' && !examples.text ? 'medium' : setup.difficulty
  const deckId = ensureWeekDeck(weeks[0].week.id)
  const known = new Map(titles.map((t) => [t.toLowerCase(), t]))
  // A long one is written in parts, at the same time: worked answers take a while, and all of them in one call can run out of time.
  const parts = worksheetParts(picked)
  live({ stage: 'Sending it to Claude…', percent: 0.08, log: [`${picked.length} questions`] })
  // One part failing stops the others: half a worksheet isn't kept, so they'd be written for nothing.
  const stop = new AbortController()
  const signal = AbortSignal.any([ctx.signal, stop.signal])
  const done = parts.map(() => 0)
  const write = async (plan: string[], part: number) => {
    const progress: typeof live = ({ percent, ...patch }) => {
      if (typeof percent === 'number') done[part] = percent
      live({ ...patch, percent: done.reduce((n, p) => n + p, 0) / parts.length })
    }
    const r = await runAI<AiWorksheet>({
      task: 'course_worksheet',
      vars: {
        module: c.module || c.name,
        level: c.level,
        count: String(plan.length),
        plan: plan.map((t, i) => `${i + 1}. ${t}`).join('\n'),
        style: WORKSHEET_STYLE_INFO[setup.style].prompt,
        difficulty: `${COURSE_TEST_LEVEL_INFO[level].label}. ${COURSE_TEST_LEVEL_INFO[level].about}`,
        examples: examples.text || '(None: write them exam-style.)',
        asked: asked.slice(0, 40).map((q) => `- ${q.q.replace(/\s+/g, ' ').slice(0, 160)}`).join('\n') || '(None yet.)',
        source_text: await courseTestSource(weeks, courseId, { asked: plan, chars: testSourceChars(plan.length) }),
        instructions: priorityInstructions(setup.instructions)
      },
      files: examples.files.length ? examples.files : undefined,
      deckId,
      model: pickedModel('course_worksheet', deckId, model),
      signal,
      onEvent: listTracker(progress, 0.08, 0.97, { key: 'q', expected: plan.length, noun: 'question' })
    })
    const all = r.data.questions
    const questions = all.flatMap((q, i): WorksheetQuestion[] => {
      const points = q.points.map((p) => p.trim()).filter(Boolean).slice(0, WORKSHEET_MARKS_MAX)
      if (!q.q.trim() || !points.length) return []
      // The course's own title for the topic, so its marks count on the topic map.
      const topic = known.get(q.topic.trim().toLowerCase()) ?? (all.length === plan.length ? plan[i] : q.topic.trim())
      return [{ topic, q: q.q.trim(), answer: q.answer.trim(), points }]
    })
    return { title: r.data.title.trim(), questions }
  }
  const jobs = parts.map((p, i) => write(p, i).catch((e) => (stop.abort(), Promise.reject(e))))
  const written = await Promise.all(jobs).finally(async () => {
    await Promise.allSettled(jobs)
    examples.done()
  })
  const questions = written.flatMap((w) => w.questions)
  // Each part names itself after its own topics, so one in parts is named for what it covers.
  const title = written.length === 1 ? written[0].title : setup.weekIds.length === 1 ? `${weeks[0].week.label} worksheet` : ''
  if (!questions.length) throw new Error('Claude didn’t write any usable questions. Try again.')
  const id = insertWorksheet({ courseId, name: title, setup, questions, device, written_at: now() })
  ctx.meta({ courseId, worksheetId: id })
  return { worksheetId: id, questions: questions.length }
}

/** The worksheet with its answers and numbered mark points, for the marker. */
export const schemeText = (qs: WorksheetQuestion[]) =>
  qs.map((q, i) => `== QUESTION ${i + 1} (${q.points.length} mark${q.points.length === 1 ? '' : 's'}) ==\n${q.q}\n\nWorked answer:\n${q.answer}\n\nMark points (one mark each):\n${q.points.map((p, k) => `${k + 1}. ${p}`).join('\n')}`).join('\n\n')

/**
 * Mark photos or PDFs of someone's answers against these questions' mark
 * schemes. `before`: how their last go went (handouts, which are tried again
 * until they're right, get pointers instead of corrections).
 */
export async function markPages(
  task: 'course_worksheet_mark' | 'course_handout_mark',
  c: Pick<CourseFull, 'name' | 'module' | 'level' | 'weeks'>,
  questions: WorksheetQuestion[],
  input: { pages: { data: string }[]; note: string; before?: string },
  ctx: JobContext,
  model?: string
): Promise<WorksheetResult> {
  const live = ctx.live ?? (() => {})
  ctx.progress('Reading your answers…')
  live({ stage: 'Reading your answers…', percent: 0.05 })
  const dir = mkdtempSync(join(tmpdir(), 'studywise-worksheet-'))
  try {
    const files = input.pages.map((p, i) => {
      const typed = parseTyped(p.data)
      if (typed) {
        const f = join(dir, `answers-${String(i + 1).padStart(2, '0')}.txt`)
        writeFileSync(f, Buffer.from(typed, 'base64'))
        return f
      }
      const m = parsePage(p.data)
      if (!m) throw new Error(`Page ${i + 1} isn’t a photo or a PDF.`)
      const f = join(dir, `answers-${String(i + 1).padStart(2, '0')}.${m.mime === 'application/pdf' ? 'pdf' : m.mime === 'image/jpeg' ? 'jpg' : m.mime.slice(6)}`)
      writeFileSync(f, Buffer.from(m.base64, 'base64'))
      return f
    })
    const deckId = c.weeks[0] ? ensureWeekDeck(c.weeks[0].id) : null
    const r = await runAI<AiWorksheetMark>({
      task,
      vars: { module: c.module || c.name, level: c.level, questions: schemeText(questions), note: input.note || '(None.)', ...(task === 'course_handout_mark' ? { before: input.before || '(None: this is my first.)' } : {}) },
      files,
      deckId,
      model: pickedModel(task, deckId, model),
      signal: ctx.signal,
      onEvent: simpleTracker(live, 0.05, 0.97, 'Marking it…')
    })
    const by = new Map(r.data.marks.map((m) => [m.n, m]))
    if (!questions.some((_, i) => by.has(i + 1))) throw new Error('Claude couldn’t match your answers to the questions. Try marking it again.')
    return worksheetResult(
      questions,
      questions.map((_, i) => {
        const m = by.get(i + 1)
        return m ? { got: m.got.map((n) => n - 1), read: m.read, feedback: m.feedback } : { feedback: 'The marker didn’t find an answer to this one.' }
      }),
      r.data.overall,
      now()
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Mark a go kept with its photos. What goes wrong is kept with it, so every device can say so. */
export async function markSubmission(submissionId: string, ctx: JobContext, model?: string): Promise<{ score: number; total: number }> {
  const s = submission(submissionId)
  const w = toWorksheet(sheetRow(s.worksheet_id))
  const c = getCourse(w.course_id)
  ctx.meta({ courseId: c.id, worksheetId: w.id, submissionId })
  if (s.here < s.pages) throw new Error('Some of its pages haven’t arrived yet. Sync the device you handed it in on.')
  const set = getDb().prepare('UPDATE worksheet_submissions SET result = ?, error = ? WHERE id = ?')
  try {
    const result = await markPages('course_worksheet_mark', c, w.questions, { pages: submissionPages(submissionId), note: s.note }, ctx, model)
    set.run(JSON.stringify(result), null, submissionId)
    return { score: result.score, total: result.total }
  } catch (e) {
    // Stopped by you: it isn't tried again by itself, but keeps any marks it had.
    const msg = ctx.signal.aborted ? 'Marking was stopped.' : (e as Error).message
    set.run(s.result ? JSON.stringify(s.result) : null, msg.slice(0, 500), submissionId)
    throw e
  }
}
