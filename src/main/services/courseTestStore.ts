// End-of-course tests kept with a course: one row each in course_tests (which
// syncs), with every go at it and a go in progress. Shared by writing a test
// (course.ts) and taking, keeping and revising from them (courseTests.ts).

import { getDb, uid, now } from '../db'
import { defaultCourseTestSetup, type CourseTest, type CourseTestQuestion, type CourseTestSetup, type WeekTest } from '@shared/course'
import { weekOfTestId, weekTestId, type CourseTestAttempt, type CourseTestProgress, type SavedCourseTest } from '@shared/courseTests'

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

function toTest(r: Row): SavedCourseTest {
  return {
    id: r.id,
    course_id: r.course_id,
    name: r.name,
    setup: { ...defaultCourseTestSetup(), ...parse<Partial<CourseTestSetup>>(r.setup, {}) },
    questions: parse<CourseTestQuestion[]>(r.questions, []),
    written_at: r.written_at,
    attempts: parse<CourseTestAttempt[]>(r.attempts, []),
    progress: parse<CourseTestProgress | null>(r.progress, null),
    updated_at: r.updated_at
  }
}

/**
 * A test written before tests were kept (courses.test, one per course, with
 * just its last and best scores) becomes the course's first kept test. Its id
 * comes from the course and when it was written, so two devices doing this
 * make the same row.
 */
function adoptOldTest(courseId: string): void {
  const r = getDb().prepare('SELECT test FROM courses WHERE id = ?').get(courseId) as { test: string | null } | undefined
  if (!r?.test) return
  const old = parse<CourseTest | null>(r.test, null)
  getDb().transaction(() => {
    if (old?.questions?.length) {
      const scores = [old.best, old.last].filter((s, k, all): s is NonNullable<typeof s> => !!s && all.findIndex((x) => x?.at === s.at) === k)
      const attempts: CourseTestAttempt[] = scores
        .sort((a, b) => a.at.localeCompare(b.at))
        .map((s, k) => ({ id: `old-${k}`, started_at: s.at, at: s.at, score: s.score, total: s.total, answers: [] }))
      const id = `legacy-${courseId}-${(old.written_at || '').replace(/\D/g, '')}`
      getDb()
        .prepare('INSERT OR IGNORE INTO course_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
        .run(id, courseId, 'Test 1', JSON.stringify(old.setup ?? defaultCourseTestSetup()), JSON.stringify(old.questions), JSON.stringify(attempts), old.written_at || now(), now())
    }
    getDb().prepare('UPDATE courses SET test = NULL WHERE id = ?').run(courseId)
  })()
}

/** The course's tests, newest first. */
export function listTests(courseId: string): SavedCourseTest[] {
  adoptOldTest(courseId)
  return (getDb().prepare('SELECT * FROM course_tests WHERE course_id = ? ORDER BY written_at DESC, rowid DESC').all(courseId) as Row[]).map(toTest)
}

// ---------------------------------------------------------------------------
// A week's end-of-week test, taken and kept like an end-of-course test: its
// goes and a go in progress live in weeks.test with it (and never go in a
// shared or published week). It goes by weekTestId(weekId).

interface WeekTestRow {
  id: string
  course_id: string
  label: string
  test: string | null
}

const weekTestRow = (weekId: string) => getDb().prepare('SELECT id, course_id, label, test FROM weeks WHERE id = ?').get(weekId) as WeekTestRow | undefined

/** Goes from before they were kept: just the best and last scores. */
function oldWeekGoes(t: WeekTest): CourseTestAttempt[] {
  return [t.best, t.last]
    .filter((s, k, all): s is NonNullable<typeof s> => !!s && all.findIndex((x) => x?.at === s.at) === k)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((s, k) => ({ id: `old-${k}`, started_at: s.at, at: s.at, score: s.score, total: s.total, answers: [] }))
}

function weekToTest(r: WeekTestRow): SavedCourseTest | null {
  const t = parse<WeekTest | null>(r.test, null)
  if (!t?.questions?.length) return null
  return {
    id: weekTestId(r.id),
    course_id: r.course_id,
    name: `${r.label} test`,
    setup: { ...defaultCourseTestSetup(), kinds: ['mcq'], mcqCount: t.questions.length, essayCount: 0, difficulty: t.difficulty, weekIds: [r.id] },
    questions: t.questions,
    written_at: t.written_at,
    attempts: t.attempts ?? oldWeekGoes(t),
    progress: t.progress ?? null,
    updated_at: t.progress?.saved_at || t.attempts?.at(-1)?.at || t.written_at,
    weekId: r.id
  }
}

/** The course's end-of-week tests, in week order. */
export function listWeekTests(courseId: string): SavedCourseTest[] {
  return (getDb().prepare('SELECT id, course_id, label, test FROM weeks WHERE course_id = ? AND test IS NOT NULL ORDER BY position').all(courseId) as WeekTestRow[]).flatMap((r) => weekToTest(r) ?? [])
}

/** Keep a week test's goes and go in progress; its last and best scores follow its goes. */
function updateWeekTest(weekId: string, patch: Partial<Pick<SavedCourseTest, 'attempts' | 'progress'>>): SavedCourseTest {
  const r = weekTestRow(weekId)
  const t = r ? parse<WeekTest | null>(r.test, null) : null
  if (!r || !t?.questions?.length) throw new Error('That week’s test isn’t there any more.')
  const next: WeekTest = { ...t }
  if (patch.progress !== undefined) next.progress = patch.progress
  if (patch.attempts !== undefined) {
    next.attempts = patch.attempts
    const scored = patch.attempts.filter((a) => a.total > 0)
    const ratio = (a: CourseTestAttempt) => a.score / a.total
    const last = scored.at(-1)
    const best = scored.reduce<CourseTestAttempt | null>((b, a) => (!b || ratio(a) >= ratio(b) ? a : b), null)
    next.last = last ? { score: last.score, total: last.total, at: last.at } : null
    next.best = best ? { score: best.score, total: best.total, at: best.at } : null
  }
  getDb().prepare('UPDATE weeks SET test = ? WHERE id = ?').run(JSON.stringify(next), weekId)
  return weekToTest({ ...r, test: JSON.stringify(next) })!
}

export function getTest(id: string): SavedCourseTest {
  const weekId = weekOfTestId(id)
  if (weekId) {
    const r = weekTestRow(weekId)
    const t = r && weekToTest(r)
    if (!t) throw new Error('That week’s test isn’t there any more.')
    return t
  }
  const r = getDb().prepare('SELECT * FROM course_tests WHERE id = ?').get(id) as Row | undefined
  if (!r) throw new Error('That test isn’t there any more.')
  return toTest(r)
}

/** The next "Test N" for a course. */
function nextName(courseId: string): string {
  const names = (getDb().prepare('SELECT name FROM course_tests WHERE course_id = ?').all(courseId) as { name: string }[]).map((r) => r.name)
  const top = names.reduce((n, s) => Math.max(n, Number(/^Test (\d+)$/.exec(s)?.[1] ?? 0)), names.length)
  return `Test ${top + 1}`
}

/** Keep a newly written test (the tests you have stay). */
export function insertTest(courseId: string, setup: CourseTestSetup, questions: CourseTestQuestion[]): SavedCourseTest {
  adoptOldTest(courseId)
  const t = now()
  const id = uid()
  getDb()
    .prepare('INSERT INTO course_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
    .run(id, courseId, nextName(courseId), JSON.stringify(setup), JSON.stringify(questions), '[]', t, t)
  return getTest(id)
}

export function updateTest(id: string, patch: Partial<Pick<SavedCourseTest, 'name' | 'attempts' | 'progress'>>): SavedCourseTest {
  const weekId = weekOfTestId(id)
  if (weekId) return updateWeekTest(weekId, patch)
  const cols: string[] = []
  const vals: Record<string, unknown> = { id, updated_at: now() }
  if (patch.name !== undefined) (cols.push('name = @name'), (vals.name = patch.name))
  if (patch.attempts !== undefined) (cols.push('attempts = @attempts'), (vals.attempts = JSON.stringify(patch.attempts)))
  if (patch.progress !== undefined) (cols.push('progress = @progress'), (vals.progress = patch.progress ? JSON.stringify(patch.progress) : null))
  if (cols.length) getDb().prepare(`UPDATE course_tests SET ${cols.join(', ')}, updated_at = @updated_at WHERE id = @id`).run(vals)
  return getTest(id)
}

export function deleteTest(id: string): void {
  // A week's test is deleted from its week.
  if (weekOfTestId(id)) throw new Error('Delete a week’s test from the week.')
  getDb().prepare('DELETE FROM course_tests WHERE id = ?').run(id)
}

/**
 * A week's test is being written again: the old one, if you've had a go at
 * it, is kept with the course's tests (with every go), so the questions you
 * got wrong or guessed stay on your revise list.
 */
export function keepOldWeekTest(weekId: string): SavedCourseTest | null {
  const r = weekTestRow(weekId)
  const old = r && weekToTest(r)
  if (!r || !old || !old.attempts.some((a) => a.answers.length)) return null
  const id = uid()
  const day = new Date(old.written_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  getDb()
    .prepare('INSERT INTO course_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
    .run(id, r.course_id, `${r.label} test (written ${day})`, JSON.stringify({ ...old.setup, oldWeekTest: true }), JSON.stringify(old.questions), JSON.stringify(old.attempts), old.written_at, now())
  return getTest(id)
}
