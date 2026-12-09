// End-of-course tests on the marketplace. The marketplace keeps weeks, so a
// course's tests travel inside one of its published weeks (week.json's
// courseTests): the first of its weeks you published, which keeps carrying
// them while it's up. Anyone who adds that week gets the tests in their copy
// of the course. On unless turned off (Settings → Marketplace).

import { getDb, now, uid } from '../db'
import { getSetting, setSetting } from '../db/repo'
import { listTests } from './courseTestStore'
import { CourseQuestion, defaultCourseTestSetup, type CourseTestQuestion } from '@shared/course'
import { COURSE_TESTS_SETTING, IMPORTED_WEEKS_SETTING, TEST_WEEKS_SETTING, type SharedCourseTest } from '@shared/market'

const PUBLISHED_SETTING = 'market.published'
/** At most this many tests come in with one week. */
const MAX_SHARED_TESTS = 50
const MAX_QUESTIONS = 200

export const courseTestsOn = () => getSetting<boolean>(COURSE_TESTS_SETTING, true) !== false

/**
 * The week of a course that carries its tests: one of its public weeks on the
 * marketplace (publishing: one going up now counts), and not one that holds
 * someone else's work. Once picked it stays, while it's still up.
 */
export function testWeek(courseId: string, publishing?: string): string | null {
  const up = getSetting<Record<string, string>>(PUBLISHED_SETTING, {})
  const imported = new Set(getSetting<string[]>(IMPORTED_WEEKS_SETTING, []))
  const weeks = (getDb().prepare('SELECT id FROM weeks WHERE course_id = ? AND COALESCE(private, 0) = 0 ORDER BY position').all(courseId) as { id: string }[])
    .map((w) => w.id)
    .filter((id) => (up[id] || id === publishing) && !imported.has(id))
  const kept = getSetting<Record<string, string>>(TEST_WEEKS_SETTING, {})
  if (kept[courseId] && weeks.includes(kept[courseId])) return kept[courseId]
  const pick = weeks[0] ?? null
  if (pick) setSetting(TEST_WEEKS_SETTING, { ...kept, [courseId]: pick })
  return pick
}

/** What goes up of the course's own tests (oldest first), or null when this week doesn't carry them (or none, or turned off). */
export function testsForWeek(weekId: string, publishing?: string): SharedCourseTest[] | null {
  if (!courseTestsOn()) return null
  const w = getDb().prepare('SELECT course_id FROM weeks WHERE id = ?').get(weekId) as { course_id: string } | undefined
  if (!w || testWeek(w.course_id, publishing) !== weekId) return null
  const tests = listTests(w.course_id)
    .filter((t) => t.questions.length && !t.setup.shared)
    // listTests is newest first (then last added first): oldest first, the same order every time.
    .reverse()
    .map(
      (t): SharedCourseTest => ({
        name: t.name,
        written_at: t.written_at,
        setup: { kinds: t.setup.kinds, mcqCount: t.setup.mcqCount, essayCount: t.setup.essayCount, difficulty: t.setup.difficulty },
        questions: t.questions
      })
    )
  return tests.length ? tests : null
}

/** A multiple-choice or written question as the app writes them (checked, then kept as it came, topic and all). */
const isQuestion = (q: unknown): q is CourseTestQuestion => {
  const r = CourseQuestion.safeParse(q)
  return r.success && (r.data.type === 'mcq' || r.data.type === 'explain')
}

/**
 * Tests that came in a week (from the marketplace, or a shared .studyweek)
 * join the course's tests, each once: the same questions again aren't added
 * twice. Returns how many were added.
 */
export function addSharedTests(courseId: string, tests: unknown): number {
  if (!Array.isArray(tests) || !tests.length) return 0
  const d = getDb()
  const names = new Set(listTests(courseId).map((t) => t.name.toLowerCase()))
  let added = 0
  for (const t of tests.slice(0, MAX_SHARED_TESTS) as Partial<SharedCourseTest>[]) {
    if (!t || typeof t !== 'object' || !Array.isArray(t.questions) || !t.questions.length || t.questions.length > MAX_QUESTIONS || !t.questions.every(isQuestion)) continue
    const questions = JSON.stringify(t.questions)
    if (d.prepare('SELECT 1 FROM course_tests WHERE course_id = ? AND questions = ?').get(courseId, questions)) continue
    const base = (typeof t.name === 'string' && t.name.trim().slice(0, 120)) || 'Shared test'
    let name = base
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${n})`
    names.add(name.toLowerCase())
    const s = t.setup ?? ({} as Partial<SharedCourseTest['setup']>)
    const def = defaultCourseTestSetup()
    const setup = {
      ...def,
      kinds: Array.isArray(s.kinds) && s.kinds.length ? s.kinds : def.kinds,
      mcqCount: Number.isFinite(s.mcqCount) ? Number(s.mcqCount) : def.mcqCount,
      essayCount: Number.isFinite(s.essayCount) ? Number(s.essayCount) : def.essayCount,
      difficulty: typeof s.difficulty === 'string' ? s.difficulty : def.difficulty,
      shared: true
    }
    const at = now()
    const written = typeof t.written_at === 'string' && !Number.isNaN(Date.parse(t.written_at)) ? t.written_at : at
    d.prepare('INSERT INTO course_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)').run(
      uid(),
      courseId,
      name,
      JSON.stringify(setup),
      questions,
      '[]',
      written,
      at
    )
    added++
  }
  return added
}
