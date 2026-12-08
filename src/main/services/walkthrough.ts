import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb, now } from '../db'
import { runAI } from '../ai'
import { isImageFile } from '../files'
import type { JobContext } from '../jobs'
import { listTracker } from './liveProgress'
import { ONE_CALL_CHARS, ensureWeekDeck, fileBlock, fileText, getCourse, getCourseIdForWeek, getTopic, listFiles, listTopics, priorityInstructions, saveProgress, setWeekTrack, topicSources } from './course'
import { getSetting, setSetting } from '../db/repo'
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
import { walkDone } from './profile'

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
  // Experience for steps done just now (once each), and for finishing it.
  const had = new Set(walk.progress?.done ?? [])
  const fresh = done.filter((i) => !had.has(i))
  if (fresh.length) {
    const name = topicId ? titleOf(topicIn(weekId, topicId)) : week(weekId).label
    walkDone(`${topicId ?? weekId}:${walk.written_at}`, name, fresh.map((i) => ({ index: i, title: walk.steps[i].title })), done.length === n)
    learnTopicsFrom(weekId, topicId, walk, done)
  }
  return week(weekId)
}

/** A topic that's just code: it has its own walkthrough, or at least half its sections' notes have code in them. */
export function isCodingTopic(t: Topic): boolean {
  if (t.walkthrough?.steps.length) return true
  const sections = t.content?.sections ?? []
  return sections.length > 0 && sections.filter((s) => /```/.test(s.notes)).length * 2 >= sections.length
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Coding topics a walkthrough has taken you through (every one of its steps on
 * them done) count as done in the week, as if you'd studied them; a week whose
 * topics are then all done is ticked as learnt in the Tracker. Topics with
 * theory in them still need going through. Returns the topics marked.
 */
export function learnTopicsFrom(weekId: string, topicId: string | undefined, walk: Pick<Walkthrough, 'steps'>, done: number[]): string[] {
  const doneSet = new Set(done)
  const w = week(weekId)
  const topics = topicId ? [topicIn(weekId, topicId)] : listTopics(w.course_id).filter((t) => t.week_id === weekId)
  const marked: string[] = []
  for (const t of topics) {
    if (t.status !== 'ready' || (t.progress.done && !t.progress.marked) || !isCodingTopic(t)) continue
    // A topic's own walkthrough is all about it; a week's says which topic each step is on.
    const steps = topicId ? walk.steps.map((_, i) => i) : walk.steps.flatMap((s, i) => (s.topic && (sameTitle(s.topic, titleOf(t)) || sameTitle(s.topic, t.plan.title)) ? [i] : []))
    if (!steps.length || !steps.every((i) => doneSet.has(i))) continue
    saveProgress(t.id, { ...t.progress, done: true, marked: false, section: t.content?.sections.length ?? t.progress.section })
    marked.push(t.id)
  }
  if (marked.length && !w.learnt) {
    const all = listTopics(w.course_id).filter((t) => t.week_id === weekId)
    if (all.length && all.every((t) => t.progress.done)) setWeekTrack(weekId, { learnt: true })
  }
  return marked
}

/**
 * Once on each device: walkthroughs gone through before this counted, so their
 * coding topics count as done too (their experience comes with the profile's
 * catch-up).
 */
export function catchUpWalkthroughs(): void {
  if (getSetting<boolean>('walk.caughtUp', false)) return
  const d = getDb()
  const doneOf = (raw: string) => {
    try {
      return (JSON.parse(raw) as Walkthrough).progress?.done ?? []
    } catch {
      return []
    }
  }
  try {
    for (const r of d.prepare('SELECT id FROM weeks WHERE walkthrough IS NOT NULL').all() as { id: string }[]) {
      const walk = week(r.id).walkthrough
      if (walk?.progress.done.length) learnTopicsFrom(r.id, undefined, walk, walk.progress.done)
    }
    for (const r of d.prepare('SELECT id, week_id, walkthrough FROM topics WHERE walkthrough IS NOT NULL').all() as { id: string; week_id: string; walkthrough: string }[]) {
      const done = doneOf(r.walkthrough)
      if (done.length) learnTopicsFrom(r.week_id, r.id, getTopic(r.id).walkthrough!, done)
    }
  } catch (e) {
    console.error('[walkthrough] catching up', e)
  }
  setSetting('walk.caughtUp', true)
}

/** Quick asks in a walkthrough's help (anything else is your own question). */
export const WALK_HELP_ASKS: Record<string, string> = {
  hint: 'Give me a hint for this exercise: a nudge, not the answer.',
  explain: 'Explain this step another way, with a different small example.',
  wrong: 'What’s wrong with what I’ve got, and how do I fix it? Point at the problem without writing the whole answer.',
  answer: 'Walk me through the answer, step by step, so I understand why it works.'
}

/**
 * Ask Claude for help with a step of a walkthrough, or one of its exercises:
 * a hint, the idea explained another way, what's wrong with your attempt, the
 * answer explained, or your own question. A conversation: `history` is what's
 * been said so far (kept by the page, not saved).
 */
export async function walkHelp(
  weekId: string,
  step: number,
  exercise: number | null,
  ask: string,
  opts: { topicId?: string; attempt?: string; result?: string; history?: { role: 'me' | 'tutor'; content: string }[] },
  onDelta: (t: string) => void
): Promise<{ text: string }> {
  const w = week(weekId)
  const c = course(w.course_id)
  const walk = walkOf(weekId, opts.topicId)
  const s = walk?.steps[step]
  if (!s) throw new Error('That step isn’t in the walkthrough any more.')
  const e = exercise === null ? null : s.exercises[exercise]
  if (exercise !== null && !e) throw new Error('That exercise isn’t in the walkthrough any more.')
  const exerciseText = !e
    ? '(No exercise: I’m reading the step.)'
    : [
        `The exercise (${EXERCISE_INFO[e.kind].label}): ${e.task}`,
        starterOf(e) ? `It starts from:\n\`\`\`\n${starterOf(e)}\n\`\`\`` : '',
        e.kind === 'fill' || e.kind === 'predict' ? `The code:\n\`\`\`\n${e.code}\n\`\`\`` : '',
        e.hint ? `Its hint: ${e.hint}` : ''
      ]
        .filter(Boolean)
        .join('\n')
  const modelAnswer = !e ? '(none)' : isCodeExercise(e) ? e.solution : e.kind === 'predict' ? `It prints:\n${e.output}` : e.kind === 'fill' ? e.blanks.map((b, i) => `Blank ${i + 1}: ${b.answer}`).join('\n') : ''
  const history = (opts.history ?? []).map((m) => `${m.role === 'me' ? 'Me' : 'You'}: ${m.content}`).join('\n\n')
  const known = WALK_HELP_ASKS[ask]
  const r = await runAI<string>({
    task: 'course_walk_help',
    vars: {
      module: c.module || c.name,
      level: c.level,
      language: walk!.language || 'the language the walkthrough’s code is in',
      step: s.title,
      explain: s.explain,
      example: s.code || '(none)',
      example_output: s.output || '(nothing)',
      exercise: exerciseText,
      model_answer: modelAnswer || '(none)',
      attempt: opts.attempt?.trim() || '(nothing yet)',
      result: opts.result?.trim() ? `When I checked it: ${opts.result.trim()}` : '',
      history: history || '(nothing yet)',
      request: known ?? `My question: ${ask.slice(0, 4000)}`
    },
    deckId: ensureWeekDeck(weekId),
    onDelta
  })
  return { text: r.text }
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
