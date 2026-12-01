import { existsSync } from 'node:fs'
import { getDb, now } from '../db'
import { runAI } from '../ai'
import { isImageFile } from '../files'
import type { JobContext } from '../jobs'
import { ONE_CALL_CHARS, ensureWeekDeck, fileBlock, fileText, getCourse, getCourseIdForWeek, listFiles, listTopics, priorityInstructions } from './course'
import type { Course, CourseFile, Week } from '@shared/course'
import {
  EXERCISE_INFO,
  WALK_STEPS,
  cleanWalkthrough,
  emptyWalkProgress,
  type AiWalkthrough,
  type CodeReviewOut,
  type WalkProgress,
  type Walkthrough
} from '@shared/walkthrough'

// Coding walkthroughs (see src/shared/walkthrough.ts): one AI call writes a
// week's walkthrough from its files (or its written notes), saved on the week.
// Reviewing code you wrote is one more, small call when you ask for it.

const course = (courseId: string): Course => getCourse(courseId)

function week(weekId: string): Week {
  const c = getCourse(getCourseIdForWeek(weekId))
  const w = c.weeks.find((x) => x.id === weekId)
  if (!w) throw new Error('Week not found')
  return w
}

const setWalkthrough = (weekId: string, w: Walkthrough | null) => getDb().prepare('UPDATE weeks SET walkthrough = ? WHERE id = ?').run(w ? JSON.stringify(w) : null, weekId)
const touchCourse = (courseId: string) => getDb().prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now(), courseId)

/** Make a course a coding course (with its language; '' lets Claude work it out), or not (null). Walkthroughs already written stay. */
export function setCourseCoding(courseId: string, lang: string | null): Course {
  course(courseId)
  getDb().prepare('UPDATE courses SET code_lang = ? WHERE id = ?').run(lang === null ? null : lang.trim().slice(0, 60), courseId)
  touchCourse(courseId)
  return course(courseId)
}

/** The week's material for the walkthrough: its files' text (sharing one call's worth), and PDFs with no text to attach. */
async function weekSource(weekId: string, courseId: string): Promise<{ source: string; attach: string[]; files: CourseFile[] }> {
  const files = listFiles(courseId).filter((f) => f.week_id === weekId && existsSync(f.path))
  const texts: { file: CourseFile; text: string | null }[] = []
  for (const f of files) texts.push({ file: f, text: await fileText(f).catch(() => null) })
  const attach = texts.filter((t) => t.text === null && (t.file.name.toLowerCase().endsWith('.pdf') || isImageFile(t.file.name))).map((t) => t.file.path)
  const withText = texts.filter((t) => t.text !== null)
  const share = withText.length ? Math.floor(ONE_CALL_CHARS / withText.length) : 0
  let source = withText.map((t) => fileBlock(t.file.name, t.text!.slice(0, share))).join('\n\n')
  // No files here (a week added from someone else): the written notes stand in.
  if (!source && !attach.length) {
    source = listTopics(courseId)
      .filter((t) => t.week_id === weekId && t.content)
      .map((t) => fileBlock(`${t.content!.title} (notes)`, t.content!.sections.map((s) => `## ${s.heading}\n${s.notes}`).join('\n\n')))
      .join('\n\n')
      .slice(0, ONE_CALL_CHARS)
  }
  return { source, attach, files }
}

/**
 * Write (or write again) a week's coding walkthrough. Replaces the one it had,
 * and where you'd got to in it.
 */
export async function writeWalkthrough(weekId: string, ctx: JobContext, instructions = ''): Promise<{ steps: number }> {
  const w = week(weekId)
  const c = course(w.course_id)
  ctx.meta({ weekId, courseId: c.id })
  if (c.code_lang === null) throw new Error(`Turn on Coding course for ${c.name} first (its ⋯ menu).`)
  const topics = listTopics(c.id).filter((t) => t.week_id === weekId)
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing the coding walkthrough for ${w.label}…`)
  live({ stage: 'Reading the week…', percent: 0.02 })
  const { source, attach, files } = await weekSource(weekId, c.id)
  if (!source && !attach.length) throw new Error(`Add files to ${w.label}, or write its topics, first.`)
  const topicList = topics.length
    ? topics.map((t) => `- ${t.content?.title ?? t.plan.title}${t.plan.goal ? `: ${t.plan.goal}` : ''}`).join('\n')
    : '(Not planned yet: work out what the week covers from the files.)'
  // Roughly one step per topic, within limits.
  const steps = Math.max(WALK_STEPS.min, Math.min(WALK_STEPS.max, topics.length + 3))

  live({ stage: 'Sending it to Claude…', percent: 0.08, log: files.length ? files.map((f) => `Read ${f.name}`) : ['Using the written notes'] })
  const r = await runAI<AiWalkthrough>({
    task: 'course_walkthrough',
    vars: {
      module: c.module || c.name,
      level: c.level,
      week: w.label,
      language: c.code_lang || 'Work it out from the material (the language the slides’ code is in).',
      steps: `about ${steps}`,
      topics: topicList,
      files: files.length ? files.map((f) => f.name).join(', ') : 'none (the notes are included below)',
      source_text: source,
      instructions: priorityInstructions(instructions)
    },
    files: attach.length ? attach : undefined,
    deckId: ensureWeekDeck(weekId),
    signal: ctx.signal
  })
  live({ stage: 'Checking the exercises…', percent: 0.97 })
  const clean = cleanWalkthrough(r.data)
  if (!clean.steps.length) throw new Error('Claude didn’t write any usable steps. Try again.')
  setWalkthrough(weekId, { ...clean, language: clean.language || c.code_lang || '', written_at: now(), progress: emptyWalkProgress() })
  touchCourse(c.id)
  return { steps: clean.steps.length }
}

/** Save where you've got to in a week's walkthrough. */
export function saveWalkProgress(weekId: string, p: WalkProgress): Week {
  const w = week(weekId)
  if (!w.walkthrough) throw new Error('This week has no coding walkthrough.')
  const n = w.walkthrough.steps.length
  const done = [...new Set(p.done.filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b)
  setWalkthrough(weekId, { ...w.walkthrough, progress: { step: Math.max(0, Math.min(n, Math.round(p.step) || 0)), done } })
  return week(weekId)
}

export function deleteWalkthrough(weekId: string): Week {
  setWalkthrough(weekId, null)
  return week(weekId)
}

/** Claude reviews code you wrote for one of a step's exercises (write it, or fix the bug). */
export async function reviewCode(weekId: string, step: number, exercise: number, code: string): Promise<CodeReviewOut> {
  const w = week(weekId)
  const c = course(w.course_id)
  const e = w.walkthrough?.steps[step]?.exercises[exercise]
  if (!e) throw new Error('That exercise isn’t in the walkthrough any more.')
  if (e.kind !== 'write' && e.kind !== 'fix') throw new Error('Only code you write is reviewed.')
  if (!code.trim()) return { pass: false, output: '', issues: [], feedback: 'Write some code first, even a rough go.' }
  const numbered = code
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)}| ${l}`)
    .join('\n')
  const r = await runAI<CodeReviewOut>({
    task: 'course_code_review',
    vars: {
      module: c.module || c.name,
      level: c.level,
      language: w.walkthrough!.language || c.code_lang || 'the course’s language',
      kind: `${EXERCISE_INFO[e.kind].label}. ${EXERCISE_INFO[e.kind].about}`,
      task: e.task,
      starter: e.starter || '(a blank editor)',
      solution: e.solution,
      answer: numbered
    },
    deckId: ensureWeekDeck(weekId)
  })
  return r.data
}
