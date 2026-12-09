// Cram mode (see src/shared/cram.ts): timed past papers written in the style
// of the course's example questions, each one leaning on what you got wrong
// in the papers before.

import { getDb, uid, now, json } from '../db'
import { runAI } from '../ai'
import type { JobContext } from '../jobs'
import { courseTestMarks, COURSE_TEST_LEVEL_INFO, type AiCourseTest } from '@shared/course'
import {
  CRAM_EARLIER_KEPT,
  CRAM_PAPERS_KEPT,
  cleanCramSetup,
  clampMinutes,
  defaultCramSetup,
  essayTopics,
  makePlan,
  paperShape,
  shapeText,
  shareOut,
  topicScores,
  topicWeights,
  testResults,
  type Cram,
  type CramPaper,
  type CramResult,
  type CramSetup
} from '@shared/cram'
import { courseTestQuestions, courseTestSource, courseTestTopics, ensureWeekDeck, priorityInstructions } from './course'
import { examplesForAI } from './examples'
import { listTracker } from './liveProgress'
import { testDone } from './profile'
import { listTests, listWeekTests } from './courseTestStore'

function courseInfo(courseId: string): { name: string; module: string; level: string; cram: Cram } {
  const r = getDb().prepare('SELECT name, module, level, cram FROM courses WHERE id = ?').get(courseId) as { name: string; module: string; level: string; cram: string | null } | undefined
  if (!r) throw new Error('Course not found')
  const c = json<Cram | null>(r.cram, null)
  return { ...r, cram: { setup: cleanCramSetup(c?.setup ?? defaultCramSetup()), plan: c?.plan ?? null, papers: Array.isArray(c?.papers) ? c.papers : [] } }
}

function setCram(courseId: string, cram: Cram): Cram {
  getDb().prepare('UPDATE courses SET cram = ? WHERE id = ?').run(JSON.stringify(cram), courseId)
  return cram
}

/** Only this course's weeks. */
function withCourseWeeks(courseId: string, s: CramSetup): CramSetup {
  const ids = new Set((getDb().prepare('SELECT id FROM weeks WHERE course_id = ?').all(courseId) as { id: string }[]).map((w) => w.id))
  return { ...s, weekIds: s.weekIds.filter((id) => ids.has(id)) }
}

export function getCram(courseId: string): Cram {
  return courseInfo(courseId).cram
}

export function saveCramSetup(courseId: string, setup: Partial<CramSetup>): Cram {
  const c = courseInfo(courseId)
  return setCram(courseId, { ...c.cram, setup: withCourseWeeks(courseId, cleanCramSetup(setup)) })
}

/** A paper a day until the exam, from the setup's days and minutes a day (papers already done stay). */
export function makeCramPlan(courseId: string, setup: Partial<CramSetup>): Cram {
  const c = courseInfo(courseId)
  const s = withCourseWeeks(courseId, cleanCramSetup({ ...setup, mode: 'plan' }))
  return setCram(courseId, { ...c.cram, setup: s, plan: makePlan(s.days, s.dailyMinutes) })
}

export function clearCramPlan(courseId: string): Cram {
  const c = courseInfo(courseId)
  return setCram(courseId, { ...c.cram, plan: null })
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/**
 * Write a paper for a sitting of so many minutes, for a day of the plan or a
 * one-off. Its questions are shared between the topics by how you've done:
 * weak topics most, then ones not tested yet.
 */
export async function writeCramPaper(courseId: string, input: { minutes: number; day: string | null }, ctx: JobContext): Promise<{ questions: number; paperId: string }> {
  const course = courseInfo(courseId)
  ctx.meta({ courseId })
  const setup = withCourseWeeks(courseId, course.cram.setup)
  const weeks = courseTestTopics(courseId, setup)
  if (!weeks.length) throw new Error('Plan some weeks first: papers are made from their topics.')
  const minutes = clampMinutes(input.minutes)
  const shape = paperShape(minutes, setup.kinds, setup.wholeClock)
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing a ${minutes}-minute paper for ${course.name}…`)
  live({ stage: 'Working out what to ask…', percent: 0.03, log: [shapeText(shape)] })

  const titles = [...new Set(weeks.flatMap((w) => w.topics.map((t) => t.content?.title ?? t.plan.title)))]
  const done = course.cram.papers.filter((p) => p.result)
  // Where you're weak: your papers, and your latest go at each end-of-course and end-of-week test.
  const marked = [...done, ...testResults([...listTests(courseId), ...listWeekTests(courseId)])]
  const weights = topicWeights(titles, marked)
  const scores = new Map(topicScores(marked).map((s) => [s.topic.toLowerCase(), s]))
  const focus = (topic: string) => {
    const s = scores.get(topic.toLowerCase())
    if (!s || !s.of) return 'Something exam-worthy from this topic that earlier papers haven’t asked'
    const pct = Math.round((s.got / s.of) * 100)
    return pct < 70 ? `Weak spot (${pct}% so far): test what I've been getting wrong, asked a new way` : 'An exam-worthy point from this topic not asked before'
  }
  const lines = [
    ...shareOut(shape.mcq, weights).map((t) => `Multiple choice · ${t} · ${focus(t)}`),
    ...essayTopics(shape.essays.length, weights).map((t, i) => `Essay, ${shape.essays[i]} mark${shape.essays[i] === 1 ? '' : 's'} · ${t} · ${focus(t)}`)
  ]
  const plan = lines.map((l, i) => `${i + 1}. ${l}`).join('\n')

  // What you got wrong before (to test again, worded differently), and everything asked before (not to repeat).
  const missed = done
    .slice(-6)
    .flatMap((p) => p.questions.filter((_, i) => (p.result!.answers[i]?.got ?? 0) < (p.result!.answers[i]?.of ?? 1)))
    .slice(-15)
  const asked = course.cram.papers.slice(-6).flatMap((p) => p.questions)
  const cramNote = [
    `This is a timed past paper for exam practice: ${shape.answerMinutes} minutes to answer, at about a mark a minute. Make it feel like the real exam.`,
    missed.length ? `Questions I got wrong in earlier papers. Test the same ideas again, worded differently (never copy them):\n${missed.map((q) => `- ${clip(q.q, 220)}`).join('\n')}` : '',
    asked.length ? `Questions in my earlier papers. Don't ask any of them again:\n${asked.slice(-60).map((q) => `- ${clip(q.q, 140)}`).join('\n')}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')

  live({ stage: 'Reading the course notes…', percent: 0.06 })
  const source = await courseTestSource(weeks, courseId)
  const examples = examplesForAI(courseId)
  const has = (k: string) => lines.some((l) => l.startsWith(k))
  const like = examples.text ? 'Exactly like the example questions (and screenshots), as if from the same past papers.' : 'Exam-style.'
  const style = [has('Multiple') ? `Multiple choice: ${like}` : '', has('Essay') ? `Essay: ${like}` : ''].filter(Boolean).join('\n')

  // As hard as the examples; with none, medium.
  const level = setup.difficulty === 'examples' && !examples.text ? 'medium' : setup.difficulty
  live({ stage: 'Sending it to Claude…', percent: 0.1, log: [`${lines.length} questions`] })
  const r = await runAI<AiCourseTest>({
    task: 'course_test_write',
    vars: {
      module: course.module || course.name,
      level: course.level,
      plan,
      style,
      difficulty: `${COURSE_TEST_LEVEL_INFO[level].label}. ${COURSE_TEST_LEVEL_INFO[level].about}`,
      examples: examples.text || '(None: write them exam-style.)',
      source_text: source,
      instructions: [cramNote, priorityInstructions(setup.instructions)].filter(Boolean).join('\n\n')
    },
    files: examples.files.length ? examples.files : undefined,
    deckId: ensureWeekDeck(weeks[0].week.id),
    signal: ctx.signal,
    onEvent: listTracker(live, 0.1, 0.96, { key: 'q', expected: lines.length, noun: 'question' })
  }).finally(examples.done)
  live({ stage: 'Checking the questions…', percent: 0.97 })
  const questions = courseTestQuestions(r.data)
  if (!questions.length) throw new Error('Claude didn’t write any usable questions. Try again.')
  // Multiple choice first, then the essays, like a real paper.
  const ordered = [...questions.filter((q) => q.type === 'mcq'), ...questions.filter((q) => q.type !== 'mcq')]
  const paper: CramPaper = { id: uid(), minutes, answerMinutes: shape.answerMinutes, day: input.day, questions: ordered, written_at: now(), result: null }
  // A day's paper not yet done is replaced by the new one.
  const cur = getCram(courseId)
  const papers = [...cur.papers.filter((p) => !(input.day && p.day === input.day && !p.result)), paper].slice(-CRAM_PAPERS_KEPT)
  setCram(courseId, { ...cur, papers })
  return { questions: ordered.length, paperId: paper.id }
}

/** Save how a paper went (marks are checked against the questions). Taking it again keeps the score you had before. */
export function saveCramResult(courseId: string, paperId: string, result: CramResult): Cram {
  const c = getCram(courseId)
  const p = c.papers.find((x) => x.id === paperId)
  if (!p) throw new Error('That paper isn’t there any more.')
  const answers = p.questions.map((q, i) => {
    const a = result.answers[i]
    const of = courseTestMarks(q)
    return { got: Math.max(0, Math.min(of, Math.round(a?.got ?? 0))), of, answer: (a?.answer ?? '').slice(0, 20_000), feedback: (a?.feedback ?? '').slice(0, 4000) }
  })
  const clean: CramResult = {
    score: answers.reduce((n, a) => n + a.got, 0),
    total: answers.reduce((n, a) => n + a.of, 0),
    at: now(),
    seconds: Math.max(0, Math.round(result.seconds)),
    answers
  }
  const earlier = p.result ? [...(p.earlier ?? []), { ...p.result, answers: [] }].slice(-CRAM_EARLIER_KEPT) : p.earlier
  const saved = setCram(courseId, { ...c, papers: c.papers.map((x) => (x.id === paperId ? { ...x, result: clean, ...(earlier?.length ? { earlier } : {}) } : x)) })
  // A mock exam: coins and experience on your profile, more for a better score.
  try {
    testDone('cram', courseId, clean.score, Math.max(1, clean.total), paperId)
  } catch (e) {
    console.error('[profile]', e)
  }
  return saved
}

/**
 * Cram papers from the marketplace (someone else's, or from a shared week)
 * join the course's papers, ready to take, each once: the same questions
 * again aren't added twice. Returns how many were added.
 */
export function addSharedCramPapers(courseId: string, papers: { name: string; author: string | null; minutes: number; answerMinutes: number; questions: CramPaper['questions']; written_at: string }[]): number {
  if (!papers.length) return 0
  const c = getCram(courseId)
  const have = new Set(c.papers.map((p) => JSON.stringify(p.questions)))
  const fresh: CramPaper[] = []
  for (const p of papers) {
    const key = JSON.stringify(p.questions)
    if (have.has(key)) continue
    have.add(key)
    const minutes = clampMinutes(p.minutes)
    fresh.push({
      id: uid(),
      minutes,
      answerMinutes: Math.max(1, Math.min(minutes, Math.round(p.answerMinutes) || minutes)),
      day: null,
      questions: p.questions,
      written_at: p.written_at,
      result: null,
      shared: { name: p.name, author: p.author }
    })
  }
  if (!fresh.length) return 0
  // Kept at most CRAM_PAPERS_KEPT: the oldest go first, but never the ones just added.
  const all = [...c.papers, ...fresh]
  setCram(courseId, { ...c, papers: all.slice(-Math.max(CRAM_PAPERS_KEPT, fresh.length)) })
  return fresh.length
}

export function deleteCramPaper(courseId: string, paperId: string): Cram {
  const c = getCram(courseId)
  return setCram(courseId, { ...c, papers: c.papers.filter((p) => p.id !== paperId) })
}
