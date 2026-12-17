// Taking and keeping end-of-course tests: a go in progress is saved as you
// answer (so you can leave and carry on), every finished go is kept with what
// you put and whether you said you guessed, and the questions you got wrong or
// guessed make a log, by week and topic, that Claude turns into a revision
// guide (a note in the course's notes folder).

import { getDb, uid, now } from '../db'
import * as repo from '../db/repo'
import { runAI } from '../ai'
import type { JobContext } from '../jobs'
import { testDone } from './profile'
import { simpleTracker } from './liveProgress'
import { testSourceChars } from '@shared/testSource'
import { courseTestSource, ensureWeekDeck, getCourse, noteFolder, priorityInstructions } from './course'
import { deleteTest, getTest, listTests, listWeekTests, updateTest } from './courseTestStore'
import {
  REVISION_GUIDES_KEPT,
  REVISION_GUIDE_MAX,
  TEST_ATTEMPTS_KEPT,
  attemptFrom,
  logWeeks,
  mistakeLog,
  mistakesForPrompt,
  type CourseTestProgress,
  type MistakeItem,
  type RevisionGuide,
  type SavedCourseTest
} from '@shared/courseTests'

export const listCourseTests = (courseId: string): SavedCourseTest[] => listTests(courseId)
export const getCourseTest = (testId: string): SavedCourseTest => getTest(testId)
/** The course's end-of-week tests, as tests to take, go over and revise from like the end-of-course ones. */
export const listCourseWeekTests = (courseId: string): SavedCourseTest[] => listWeekTests(courseId)

export function renameCourseTest(testId: string, name: string): SavedCourseTest {
  const n = name.trim().slice(0, 120)
  if (!n) throw new Error('Give the test a name.')
  return updateTest(testId, { name: n })
}

export function deleteCourseTest(testId: string): void {
  deleteTest(testId)
}

/** Save a go in progress as you answer (null: drop it, to start again). */
export function saveTestProgress(testId: string, progress: CourseTestProgress | null): SavedCourseTest {
  const t = getTest(testId)
  if (!progress) return updateTest(testId, { progress: null })
  // Only questions the test has, each once.
  const seen = new Set<number>()
  const order = progress.order.filter((o) => t.questions[o.i] && !seen.has(o.i) && (seen.add(o.i), true))
  return updateTest(testId, { progress: { ...progress, order, at: Math.max(-1, Math.min(order.length, Math.round(progress.at))), saved_at: now() } })
}

/** Finish a go: it's kept (with what you put and what you guessed), the go in progress goes, and the score counts on your profile. */
export function finishCourseTest(testId: string, progress: CourseTestProgress): SavedCourseTest {
  const t = getTest(testId)
  const attempt = attemptFrom(t, progress, uid(), now())
  if (!attempt.answers.length) throw new Error('That go has no questions.')
  const saved = updateTest(testId, { attempts: [...t.attempts, attempt].slice(-TEST_ATTEMPTS_KEPT), progress: null })
  if (t.weekId) testDone('week', t.weekId, attempt.score, Math.max(1, attempt.total))
  // A retake has questions you've seen the answers to: it pays only the base coins.
  else testDone('course', t.course_id, attempt.score, Math.max(1, attempt.total), undefined, { retake: t.attempts.length > 0 })
  return saved
}

/** Say you guessed a question (or didn't) after the go: it goes into the log of questions to revise, or comes out. */
export function setGuessed(testId: string, attemptId: string, i: number, guessed: boolean): SavedCourseTest {
  const t = getTest(testId)
  const attempts = t.attempts.map((a) => (a.id === attemptId ? { ...a, answers: a.answers.map((x) => (x.i === i ? { ...x, guessed } : x)) } : a))
  return updateTest(testId, { attempts })
}

/** Every question you've got wrong or guessed in the course's tests, end-of-course and end-of-week (or one test), by week and topic. */
export function revisionLog(courseId: string, testId: string | null = null): MistakeItem[] {
  const tests = [...listTests(courseId), ...listWeekTests(courseId)].filter((t) => !testId || t.id === testId)
  return mistakeLog(tests, logWeeks(getCourse(courseId).weeks))
}

// ---------------------------------------------------------------------------
// Revision guides

function setGuides(courseId: string, guides: RevisionGuide[]): void {
  getDb().prepare('UPDATE courses SET revision_guides = ? WHERE id = ?').run(JSON.stringify(guides.slice(0, REVISION_GUIDES_KEPT)), courseId)
}

/** The course's "Revision guides" notes folder, made when missing. */
function guidesFolder(courseId: string): string {
  const parent = noteFolder(courseId)
  const found = repo.listFolders('note').find((f) => f.parent_id === parent && f.name === 'Revision guides')
  return found ? found.id : repo.createFolder('Revision guides', 'note', parent).id
}

const dayText = (d = new Date()) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Write a revision guide from the log: notes on exactly what you got wrong or
 * guessed, topic by topic, from the course's own notes. With keys, just those
 * questions; otherwise every one you haven't since got right (in one test, or
 * all of them). Saved as a note in the course's notes folder.
 */
export async function writeRevisionGuide(courseId: string, input: { keys: string[]; testId: string | null; instructions: string }, ctx: JobContext): Promise<{ questions: number; noteId: string; guideId: string }> {
  const c = getCourse(courseId)
  ctx.meta({ courseId })
  const log = revisionLog(courseId, input.testId)
  const picked = (input.keys.length ? log.filter((m) => input.keys.includes(m.key)) : log.filter((m) => m.status !== 'fixed')).slice(0, REVISION_GUIDE_MAX)
  if (!picked.length) throw new Error('There’s nothing to revise yet: get some questions wrong (or mark them as guessed) in a test first.')
  const live = ctx.live ?? (() => {})
  ctx.progress(`Writing a revision guide for ${c.name}…`)
  live({ stage: 'Gathering the questions and the notes on their topics…', percent: 0.03 })

  // The notes for just the topics the questions are on, so the guide teaches from the course itself.
  const titles = new Set(picked.flatMap((m) => m.topic.split(' + ').map((t) => t.trim().toLowerCase())))
  const weeks = c.weeks
    .map((w) => ({ week: w, topics: w.topics.filter((t) => titles.has((t.content?.title ?? t.plan.title).trim().toLowerCase())) }))
    .filter((w) => w.topics.length)
  // Each topic by how many of the questions are on it, sized to them.
  const source = weeks.length ? await courseTestSource(weeks, courseId, { asked: picked.flatMap((m) => m.topic.split(' + ').map((t) => t.trim())), chars: testSourceChars(picked.length, 6_000) }) : ''
  const wrong = picked.filter((m) => m.status === 'wrong' || (m.status === 'fixed' && m.wrong > 0)).length
  const deckWeek = weeks[0]?.week.id ?? c.weeks.find((w) => w.topics.length)?.id ?? c.weeks[0]?.id

  live({ stage: 'Sending it to Claude…', percent: 0.08, log: [`${picked.length} question${picked.length === 1 ? '' : 's'} from ${new Set(picked.map((m) => m.topic)).size} topics`] })
  const r = await runAI<string>({
    task: 'course_revision_guide',
    vars: {
      module: c.module || c.name,
      level: c.level,
      count: String(picked.length),
      summary: `${wrong} got wrong, ${picked.length - wrong} guessed`,
      mistakes: mistakesForPrompt(picked),
      source_text: source || '(No written notes for these topics: teach from the questions, their answers and explanations.)',
      instructions: priorityInstructions(input.instructions)
    },
    deckId: deckWeek ? ensureWeekDeck(deckWeek) : undefined,
    signal: ctx.signal,
    onDelta: (t) => ctx.delta(t),
    onEvent: simpleTracker(live, 0.08, 0.97, 'Writing your revision guide…')
  })
  const content = String(r.text ?? r.data ?? '')
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/, '$1')
    .trim()
  if (!content) throw new Error('Claude didn’t write anything. Try again.')
  const testName = input.testId ? [...listTests(courseId), ...listWeekTests(courseId)].find((t) => t.id === input.testId)?.name : null
  const title = `Revision guide · ${testName ? `${testName} · ` : ''}${dayText()}`
  const note = repo.createNote({ title, module: c.module || c.name, type: 'Revision', week: '', content: `${content}\n`, folder_id: guidesFolder(courseId) })
  const guide: RevisionGuide = { id: uid(), note_id: note.id, title, made_at: now(), questions: picked.length, test_id: input.testId }
  setGuides(courseId, [guide, ...c.revision_guides])
  return { questions: picked.length, noteId: note.id, guideId: guide.id }
}

/** Revision guides whose note still exists (you may have deleted one in Notes). */
export function revisionGuides(courseId: string): RevisionGuide[] {
  const c = getCourse(courseId)
  const have = new Set((getDb().prepare('SELECT id FROM notes').all() as { id: string }[]).map((r) => r.id))
  const guides = c.revision_guides.filter((g) => have.has(g.note_id))
  if (guides.length !== c.revision_guides.length) setGuides(courseId, guides)
  return guides
}

/** Take a guide off the list, and delete its note. */
export function deleteRevisionGuide(courseId: string, guideId: string): RevisionGuide[] {
  const c = getCourse(courseId)
  const g = c.revision_guides.find((x) => x.id === guideId)
  if (g) {
    try {
      repo.deleteNote(g.note_id)
    } catch {
      /* already gone */
    }
  }
  setGuides(courseId, c.revision_guides.filter((x) => x.id !== guideId))
  return revisionGuides(courseId)
}
