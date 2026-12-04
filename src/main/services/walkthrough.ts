import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb, now } from '../db'
import { runAI } from '../ai'
import { isImageFile } from '../files'
import type { JobContext } from '../jobs'
import { listTracker } from './liveProgress'
import { ONE_CALL_CHARS, ensureWeekDeck, fileBlock, fileText, getCourse, getCourseIdForWeek, getTopic, listFiles, listTopics, priorityInstructions, topicSources } from './course'
import type { Course, CourseFile, Topic, Week } from '@shared/course'
import {
  EXERCISE_INFO,
  WALK_STEPS,
  cleanWalkthrough,
  emptyWalkProgress,
  isCodeExercise,
  starterOf,
  type AiWalkthrough,
  type CodeReviewOut,
  type WalkProgress,
  type Walkthrough
} from '@shared/walkthrough'
import { addonFor, type RunRequest, type RunResult } from '@shared/codeAddons'
import { correctOutputs } from '@shared/codeMark'

// Coding walkthroughs (see src/shared/walkthrough.ts): one AI call writes a
// week's walkthrough from its files (or its written notes), saved on the week.
// Reviewing code you wrote is one more, small call when you ask for it.

/** Runs code on this device, when it can (set by the desktop app; the phone never writes walkthroughs). */
let runner: { can: (language: string) => boolean; run: (r: RunRequest) => Promise<RunResult> } | null = null
export const setCodeRunner = (r: typeof runner): void => {
  runner = r
}

const course = (courseId: string): Course => getCourse(courseId)

function week(weekId: string): Week {
  const c = getCourse(getCourseIdForWeek(weekId))
  const w = c.weeks.find((x) => x.id === weekId)
  if (!w) throw new Error('Week not found')
  return w
}

const setWalkthrough = (weekId: string, w: Walkthrough | null) => getDb().prepare('UPDATE weeks SET walkthrough = ? WHERE id = ?').run(w ? JSON.stringify(w) : null, weekId)
const setTopicWalkthrough = (topicId: string, w: Walkthrough | null) => getDb().prepare('UPDATE topics SET walkthrough = ? WHERE id = ?').run(w ? JSON.stringify(w) : null, topicId)
const titleOf = (t: Topic) => t.content?.title ?? t.plan.title
function topicIn(weekId: string, topicId: string): Topic {
  const t = getTopic(topicId)
  if (t.week_id !== weekId) throw new Error('That topic isn’t in this week any more.')
  return t
}
const touchCourse = (courseId: string) => getDb().prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now(), courseId)

/** The language is never asked for: Claude reads it off the week's slides. */
const LANGUAGE_FROM_SLIDES = 'Work it out from the material: the language the slides’ code is written in.'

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

/** One topic's own material: the pages and parts of the week's files it uses, or its written notes. */
async function topicSource(t: Topic, work: string): Promise<{ source: string; attach: string[]; names: string[] }> {
  const files = listFiles(t.course_id).filter((f) => f.week_id === t.week_id && existsSync(f.path))
  if (files.length) {
    const r = await topicSources(files, t.plan, work)
    if (r.text || r.attach.length) return { source: [r.text.slice(0, ONE_CALL_CHARS), r.notes.join('\n')].filter(Boolean).join('\n\n'), attach: r.attach, names: [...new Set([...(t.plan.sources ?? []).map((x) => x.file), ...r.attached.map((x) => x.name)])] }
  }
  return { source: t.content ? fileBlock(`${t.content.title} (notes)`, t.content.sections.map((x) => `## ${x.heading}\n${x.notes}`).join('\n\n')).slice(0, ONE_CALL_CHARS) : '', attach: [], names: [] }
}

/**
 * Write (or write again) a coding walkthrough: a whole week's (one of the ways a
 * week can be written, alongside its notes at each depth), or with `topicId`
 * just one of its topics', kept separately. Replaces the one it had, and where
 * you'd got to in it.
 */
export async function writeWalkthrough(weekId: string, ctx: JobContext, instructions = '', topicId?: string): Promise<{ steps: number; language: string; addon: string | null; fixed: number }> {
  const w = week(weekId)
  const c = course(w.course_id)
  const one = topicId ? topicIn(weekId, topicId) : null
  const work = mkdtempSync(join(tmpdir(), 'sw-walk-'))
  try {
    return await write(w, c, one, ctx, instructions, work)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

async function write(w: Week, c: Course, one: Topic | null, ctx: JobContext, instructions: string, work: string): Promise<{ steps: number; language: string; addon: string | null; fixed: number }> {
  const weekId = w.id
  ctx.meta({ weekId, courseId: c.id, ...(one ? { topicId: one.id } : {}) })
  const name = one ? titleOf(one) : w.label
  const topics = one ? [one] : listTopics(c.id).filter((t) => t.week_id === weekId)
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing the coding walkthrough for ${name}…`)
  live({ stage: one ? 'Reading the topic…' : 'Reading the week…', percent: 0.02 })
  const { source, attach, names } = one ? await topicSource(one, work) : await weekSource(weekId, c.id).then((r) => ({ ...r, names: r.files.map((f) => f.name) }))
  if (!source && !attach.length) throw new Error(one ? `Add files to ${w.label}, or write this topic, first.` : `Add files to ${w.label}, or write its topics, first.`)
  const line = (t: Topic) => `- ${titleOf(t)}${t.plan.goal ? `: ${t.plan.goal}` : ''}`
  const topicList = one
    ? `${line(one)}\n  It covers: ${(one.content ? one.content.sections.map((x) => x.heading) : one.plan.sections).join('; ')}\n(This walkthrough is for this ONE topic. Every step is on it; anything else in the files is only background.)`
    : topics.length
      ? topics.map(line).join('\n')
      : '(Not planned yet: work out what the week covers from the files.)'
  // Roughly one step per topic (or per two sections of one topic), within limits.
  const steps = one ? Math.max(3, Math.min(6, Math.ceil((one.content?.sections.length ?? one.plan.sections.length) / 2) + 2)) : Math.max(WALK_STEPS.min, Math.min(WALK_STEPS.max, topics.length + 3))

  live({ stage: 'Sending it to Claude…', percent: 0.08, log: names.length ? names.map((n) => `Attached ${n}`) : ['Using the written notes'] })
  const r = await runAI<AiWalkthrough>({
    task: 'course_walkthrough',
    vars: {
      module: c.module || c.name,
      level: c.level,
      week: one ? `the topic “${name}” in ${w.label}` : w.label,
      language: LANGUAGE_FROM_SLIDES,
      steps: `about ${steps}`,
      topics: topicList,
      files: names.length ? names.join(', ') : 'none (the notes are included below)',
      source_text: source,
      instructions: priorityInstructions(instructions)
    },
    files: attach.length ? attach : undefined,
    deckId: ensureWeekDeck(weekId),
    signal: ctx.signal,
    onEvent: listTracker(live, 0.08, 0.96, { key: 'title', after: 'steps', expected: steps, noun: 'step' })
  })
  live({ stage: 'Checking the exercises…', percent: 0.97 })
  const clean = cleanWalkthrough(r.data)
  if (!clean.steps.length) throw new Error('Claude didn’t write any usable steps. Try again.')
  // The add-on for its language is on this computer: run the examples, so the outputs shown are the real ones.
  let final = clean
  let fixed = 0
  if (runner?.can(clean.language)) {
    live({ stage: 'Running the code to check it…', percent: 0.98 })
    const r = await correctOutputs(clean, runner.run, ctx.signal).catch(() => null)
    if (r) ({ walkthrough: final, fixed } = r)
  }
  const done: Walkthrough = { ...final, written_at: now(), progress: emptyWalkProgress() }
  if (one) setTopicWalkthrough(one.id, done)
  else setWalkthrough(weekId, done)
  touchCourse(c.id)
  return { steps: final.steps.length, language: final.language, addon: addonFor(final.language), fixed }
}

/** A week's walkthrough, or one of its topics'. */
const walkOf = (weekId: string, topicId?: string): Walkthrough | null => (topicId ? topicIn(weekId, topicId).walkthrough : week(weekId).walkthrough)
const setWalkOf = (weekId: string, topicId: string | undefined, w: Walkthrough | null) => (topicId ? setTopicWalkthrough(topicIn(weekId, topicId).id, w) : setWalkthrough(weekId, w))

/** Save where you've got to in a walkthrough (a week's, or with `topicId` a topic's). */
export function saveWalkProgress(weekId: string, p: WalkProgress, topicId?: string): Week {
  const walk = walkOf(weekId, topicId)
  if (!walk) throw new Error(`This ${topicId ? 'topic' : 'week'} has no coding walkthrough.`)
  const n = walk.steps.length
  const done = [...new Set(p.done.filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b)
  setWalkOf(weekId, topicId, { ...walk, progress: { step: Math.max(0, Math.min(n, Math.round(p.step) || 0)), done } })
  return week(weekId)
}

export function deleteWalkthrough(weekId: string, topicId?: string): Week {
  setWalkOf(weekId, topicId, null)
  return week(weekId)
}

/** Claude reviews code you wrote for one of a step's exercises (write it, fix the bug, or from scratch). */
export async function reviewCode(weekId: string, step: number, exercise: number, code: string, topicId?: string): Promise<CodeReviewOut> {
  const w = week(weekId)
  const c = course(w.course_id)
  const walk = walkOf(weekId, topicId)
  const e = walk?.steps[step]?.exercises[exercise]
  if (!e) throw new Error('That exercise isn’t in the walkthrough any more.')
  if (!isCodeExercise(e)) throw new Error('Only code you write is reviewed.')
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
      language: walk!.language || 'the language the walkthrough’s code is in',
      kind: `${EXERCISE_INFO[e.kind].label}. ${EXERCISE_INFO[e.kind].about}`,
      task: e.task,
      starter: starterOf(e) || '(a blank editor)',
      solution: e.solution,
      answer: numbered
    },
    deckId: ensureWeekDeck(weekId)
  })
  return r.data
}
