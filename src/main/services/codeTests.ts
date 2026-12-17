// Coding tests Claude writes from the weeks you pick (see @shared/codeTest):
// one AI call reads those weeks' notes and files (and your coding example
// questions, when you ask), and writes a test at the difficulty you choose.
// Each test is a row in code_tests (which syncs), with every go at it and a go
// in progress. Answers are marked on the device (they're run with the code
// add-ons), so finishing a go just keeps what the renderer marked.

import { pickedModel } from '../ai/models'
import { existsSync } from 'node:fs'
import { getDb, uid, now } from '../db'
import { runAI } from '../ai'
import { isImageFile } from '../files'
import type { JobContext } from '../jobs'
import { testSourceChars } from '@shared/testSource'
import { ONE_CALL_CHARS, fileBlock, fileText, getCourse, listFiles, listTopics, priorityInstructions } from './course'
import { examplesForAI } from './examples'
import { codeRunner } from './codeRunner'
import { codeTestDone } from './profile'
import type { ProfileGain } from '@shared/profile'
import type { CourseFile, Topic } from '@shared/course'
import { addonFor } from '@shared/codeAddons'
import { correctOutputs } from '@shared/codeMark'
import { EXERCISE_INFO, type AiWalkthrough, type Exercise } from '@shared/walkthrough'
import {
  CODE_TEST_ATTEMPTS_KEPT,
  CODE_TEST_LEVEL_INFO,
  cleanCodeTestSetup,
  codeTestQuestionsFrom,
  kindCounts,
  type AiCodeTest,
  type CodeTestAttempt,
  type CodeTestProgress,
  type CodeTestQuestion,
  type CodeTestSetup,
  type SavedCodeTest
} from '@shared/codeTest'

interface Row {
  id: string
  course_id: string
  name: string
  setup: string
  questions: string
  attempts: string
  progress: string | null
  written_at: string
  updated_at: string
}

const parse = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback
  try {
    return (JSON.parse(s) as T) ?? fallback
  } catch {
    return fallback
  }
}

const toTest = (r: Row): SavedCodeTest => ({
  id: r.id,
  course_id: r.course_id,
  name: r.name,
  setup: cleanCodeTestSetup(parse<Partial<CodeTestSetup>>(r.setup, {})),
  questions: parse<CodeTestQuestion[]>(r.questions, []),
  attempts: parse<CodeTestAttempt[]>(r.attempts, []),
  progress: parse<CodeTestProgress | null>(r.progress, null),
  written_at: r.written_at,
  updated_at: r.updated_at
})

/** A course's coding tests, newest first. */
export function listCodeTests(courseId: string): SavedCodeTest[] {
  return (getDb().prepare('SELECT * FROM code_tests WHERE course_id = ? ORDER BY written_at DESC').all(courseId) as Row[]).map(toTest)
}

export function getCodeTest(testId: string): SavedCodeTest {
  const r = getDb().prepare('SELECT * FROM code_tests WHERE id = ?').get(testId) as Row | undefined
  if (!r) throw new Error('That coding test isn’t there any more.')
  return toTest(r)
}

export function renameCodeTest(testId: string, name: string): SavedCodeTest {
  getDb().prepare('UPDATE code_tests SET name = ?, updated_at = ? WHERE id = ?').run(name.trim().slice(0, 200) || 'Coding test', now(), testId)
  return getCodeTest(testId)
}

export function deleteCodeTest(testId: string): void {
  getDb().prepare('DELETE FROM code_tests WHERE id = ?').run(testId)
}

/** Keep (or with null, throw away) the go in progress. */
export function saveCodeTestProgress(testId: string, progress: CodeTestProgress | null): SavedCodeTest {
  const t = getCodeTest(testId)
  if (progress && progress.answers.length !== t.questions.length) throw new Error('That go doesn’t match the test’s questions.')
  getDb().prepare('UPDATE code_tests SET progress = ?, updated_at = ? WHERE id = ?').run(progress ? JSON.stringify(progress) : null, now(), testId)
  return getCodeTest(testId)
}

/** A finished go, marked on the device: kept with the test (the go in progress goes), with experience for it. */
export function finishCodeTest(testId: string, attempt: Omit<CodeTestAttempt, 'id'>): { test: SavedCodeTest; attempt: CodeTestAttempt; gains: ProfileGain[] } {
  const t = getCodeTest(testId)
  if (attempt.answers.length !== t.questions.length || attempt.results.length !== t.questions.length) throw new Error('That go doesn’t match the test’s questions.')
  const total = t.questions.length
  const score = attempt.results.filter((r) => r.ok).length
  const a: CodeTestAttempt = { ...attempt, id: uid(), score, total }
  const attempts = [...t.attempts, a].slice(-CODE_TEST_ATTEMPTS_KEPT)
  getDb().prepare('UPDATE code_tests SET attempts = ?, progress = NULL, updated_at = ? WHERE id = ?').run(JSON.stringify(attempts), now(), testId)
  const gains = codeTestDone(t.course_id, score, total)
  return { test: getCodeTest(testId), attempt: a, gains }
}

const titleOf = (t: Topic) => t.content?.title ?? t.plan.title
const notesOf = (t: Topic) => (t.content ? t.content.sections.map((s) => `## ${s.heading}\n${s.notes}`).join('\n\n') : '')

/** How many attached files (scanned PDFs, pictures) a test is written from, at most. */
const MAX_ATTACH = 12
/** How much of the walkthroughs' exercises go with it, to show the course's style. */
const WALK_STYLE_CHARS = 6_000

/**
 * The picked weeks' material: each week's written notes and its files' text,
 * sharing the test's worth between the weeks; files with no text (scans,
 * pictures) to attach; and some exercises from their walkthroughs, for style.
 */
async function weeksMaterial(courseId: string, weekIds: string[], chars: number): Promise<{ source: string; attach: string[]; names: string[]; walkStyle: string; weekList: string }> {
  const c = getCourse(courseId)
  const weeks = weekIds.map((id) => c.weeks.find((w) => w.id === id)).filter((w): w is NonNullable<typeof w> => !!w)
  const topics = listTopics(courseId)
  const files = listFiles(courseId)
  const share = Math.floor(Math.min(ONE_CALL_CHARS, chars) / Math.max(1, weeks.length))
  const parts: string[] = []
  const attach: string[] = []
  const names: string[] = []
  const style: string[] = []
  const lines: string[] = []
  for (const w of weeks) {
    const own = topics.filter((t) => t.week_id === w.id)
    lines.push(`- ${w.label}${own.length ? `: ${own.map(titleOf).join('; ')}` : ''}`)
    const blocks: string[] = []
    for (const t of own) {
      const n = notesOf(t)
      if (n) blocks.push(fileBlock(`${w.label} · ${titleOf(t)} (notes)`, n))
    }
    // A week whose topics are all written goes as its notes only: they're its files boiled down, so the files would be the same again in more tokens.
    const covered = own.length > 0 && own.every((t) => t.content)
    for (const f of covered ? [] : files.filter((f: CourseFile) => f.week_id === w.id && existsSync(f.path))) {
      const text = await fileText(f).catch(() => null)
      if (text?.trim()) {
        blocks.push(fileBlock(`${w.label} · ${f.name}`, text))
        names.push(f.name)
      } else if ((f.name.toLowerCase().endsWith('.pdf') || isImageFile(f.name)) && attach.length < MAX_ATTACH) {
        attach.push(f.path)
        names.push(f.name)
      }
    }
    let body = blocks.join('\n\n')
    if (body.length > share) body = body.slice(0, share)
    if (body) parts.push(`=== ${w.label} ===\n${body}`)
    for (const walk of [w.walkthrough, ...w.topics.map((t) => t.walkthrough)]) {
      for (const s of walk?.steps ?? []) for (const e of s.exercises) style.push(`[${w.label} · ${walk!.language} · ${EXERCISE_INFO[e.kind].label}] ${e.task}`)
    }
  }
  let walkStyle = ''
  for (const line of style) {
    if (walkStyle.length + line.length > WALK_STYLE_CHARS) break
    walkStyle += `${line}\n`
  }
  return { source: parts.join('\n\n'), attach, names, walkStyle: walkStyle.trim(), weekList: lines.join('\n') }
}

/** Kinds and how many of each, as a list for the prompt. */
const kindsText = (s: CodeTestSetup) =>
  Object.entries(kindCounts(s.kinds, s.count))
    .map(([k, n]) => `- ${n} × "${k}" (${EXERCISE_INFO[k as Exercise['kind']].label}: ${EXERCISE_INFO[k as Exercise['kind']].about})`)
    .join('\n')

/** The predict questions' outputs replaced by what the code really prints, where the add-on for their language is on this computer. */
async function checkOutputs(qs: CodeTestQuestion[], ai: AiCodeTest, signal?: AbortSignal): Promise<{ questions: CodeTestQuestion[]; fixed: number }> {
  const runner = codeRunner()
  if (!runner) return { questions: qs, fixed: 0 }
  let fixed = 0
  const out = [...qs]
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i]
    if (q.exercise.kind !== 'predict' || !runner.can(q.language) || !addonFor(q.language)) continue
    const walk: AiWalkthrough = { language: q.language, title: '', intro: '', ...(q.databases?.length ? { databases: q.databases } : ai.databases?.length ? { databases: ai.databases } : {}), steps: [{ title: 'q', topic: '', explain: 'q', code: '', output: '', exercises: [q.exercise] }] }
    const r = await correctOutputs(walk, runner.run, signal).catch(() => null)
    if (r?.fixed) {
      fixed += r.fixed
      out[i] = { ...q, exercise: r.walkthrough.steps[0].exercises[0] }
    }
  }
  return { questions: out, fixed }
}

/**
 * Write a coding test from the weeks picked: their notes and files, at the
 * difficulty asked, with only the kinds asked for, copying the coding example
 * questions kept with the course when `examples` is on. Kept as a new test.
 */
export async function writeCodeTest(courseId: string, input: Partial<CodeTestSetup>, ctx: JobContext, model?: string): Promise<{ testId: string; questions: number; fixed: number }> {
  const setup = cleanCodeTestSetup(input)
  const c = getCourse(courseId)
  const weekIds = (setup.weekIds.length ? setup.weekIds : c.weeks.map((w) => w.id)).filter((id) => c.weeks.some((w) => w.id === id))
  if (!weekIds.length) throw new Error('Pick at least one week.')
  const live = ctx.live ?? (() => {})
  ctx.meta({ courseId })
  ctx.progress(`Writing a coding test for ${c.name}…`)
  live({ stage: 'Reading the weeks’ notes and files…', percent: 0.03 })
  const m = await weeksMaterial(courseId, weekIds, testSourceChars(setup.count, 6_000))
  if (!m.source && !m.attach.length) throw new Error('The weeks picked have no notes or files yet. Add files to them, or write their topics, first.')
  const weeks = weekIds.map((id) => c.weeks.find((w) => w.id === id)!).map((w) => ({ id: w.id, label: w.label }))
  const examples = setup.examples ? examplesForAI(courseId, undefined, 'code') : null
  if (setup.examples && !examples?.text.trim() && !examples?.files.length) {
    examples?.done()
    throw new Error('There are no coding example questions to copy yet. Add some (paste them, or add screenshots or files), or turn “Like my examples” off.')
  }
  const level = CODE_TEST_LEVEL_INFO[setup.difficulty]
  live({ stage: 'Sending it to Claude…', percent: 0.08, log: m.names.length ? m.names.map((n) => `Using ${n}`) : ['Using the written notes'] })
  const r = await runAI<AiCodeTest>({
    task: 'course_code_test',
    vars: {
      module: c.module || c.name,
      level: c.level,
      weeks: m.weekList,
      language: c.code_lang?.trim() || 'Work it out from the notes: the language (or languages) their code is written in.',
      count: String(setup.count),
      kinds: kindsText(setup),
      difficulty: `${level.label}: ${level.about}\n${level.rules}`,
      examples: examples?.text.trim() || '(None: write them like a university coding exam.)',
      walk_style: m.walkStyle || '(None yet.)',
      files: m.names.length ? m.names.join(', ') : 'none (the notes are included below)',
      source_text: m.source,
      instructions: priorityInstructions(setup.instructions)
    },
    files: [...m.attach, ...(examples?.files ?? [])].length ? [...m.attach, ...(examples?.files ?? [])] : undefined,
    model: pickedModel('course_code_test', null, model),
    signal: ctx.signal
  }).finally(() => examples?.done())
  live({ stage: 'Checking the questions…', percent: 0.95 })
  let questions = codeTestQuestionsFrom(r.data, { weeks, kinds: setup.kinds, count: setup.count, language: c.code_lang ?? '' })
  if (!questions.length) throw new Error('Claude didn’t write any usable questions. Try again.')
  live({ stage: 'Running the code to check it…', percent: 0.97 })
  const checked = await checkOutputs(questions, r.data, ctx.signal)
  questions = checked.questions
  const id = uid()
  const at = now()
  const name = r.data.title.trim() || `${level.label} coding test · ${weeks.length === 1 ? weeks[0].label : `${weeks.length} weeks`}`
  getDb()
    .prepare('INSERT INTO code_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
    .run(id, courseId, name.slice(0, 200), JSON.stringify({ ...setup, weekIds }), JSON.stringify(questions), '[]', at, at)
  ctx.meta({ courseId, testId: id })
  return { testId: id, questions: questions.length, fixed: checked.fixed }
}
