// End-of-course tests on the marketplace (on unless turned off: Settings →
// Marketplace). Where each one goes depends on what it was written for:
//
//   particular weeks   inside each of those weeks you've published
//                      (week.json's courseTests), so it's listed with the week
//                      and comes with it
//   the whole course   to the marketplace course itself (PUT
//                      /api/courses/:id/tests, see market.ts), listed on the
//                      course's page. A marketplace that can't keep tests with
//                      a course yet (that call isn't there: 404) gets them
//                      inside one published week of the course instead: the
//                      first one you published, which keeps carrying them.
//
// Cram papers and worksheets go up the same way (see sharedCramPapers and
// sharedWorksheets).
//
// Anyone who adds a week gets the tests in it; whole-course tests come when
// you download the course, or add one from its page.

import { AiExercise, cleanExercise } from '@shared/walkthrough'
import type { CourseTestCode } from '@shared/course'
import { createHash } from 'node:crypto'
import { getDb, now, uid } from '../db'
import { getSetting, setSetting } from '../db/repo'
import { listTests } from './courseTestStore'
import { addSharedCramPapers, getCram } from './cram'
import { cramPaperName } from '@shared/cram'
import { CourseQuestion, defaultCourseTestSetup, weekNumber, type CourseTestQuestion } from '@shared/course'
import { COURSE_TESTS_SETTING, IMPORTED_WEEKS_SETTING, TEST_WEEKS_SETTING, type SharedCourseTest, type SharedTest, type SharedWorksheet } from '@shared/market'
import { WORKSHEET_COUNT, cleanWorksheetSetup, sharedWorksheetQuestions } from '@shared/worksheet'
import { insertWorksheet, ownWorksheets, worksheetQuestions } from './worksheets'

const PUBLISHED_SETTING = 'market.published'
/** Whether each marketplace (by address) keeps whole-course tests with the course: learnt by trying. */
const KEPT_ON_COURSE_SETTING = 'market.courseTestsOnCourse'
/** At most this many tests come in at once. */
const MAX_SHARED_TESTS = 50
const MAX_QUESTIONS = 200
/** At most this many of a course's whole-course tests, cram papers and worksheets go up (studywise-server takes 100 a person a course). */
const MAX_UP = 100

export const courseTestsOn = () => getSetting<boolean>(COURSE_TESTS_SETTING, true) !== false

const marketAddress = () => getSetting<string>('market.url', '')
/** The marketplace keeps whole-course tests with the course (it took them before). */
export const testsKeptOnCourse = () => getSetting<Record<string, boolean>>(KEPT_ON_COURSE_SETTING, {})[marketAddress()] === true
/** Remember whether it does; true when that changes where tests go (not knowing yet counts as no). */
export function setTestsKeptOnCourse(on: boolean): boolean {
  const all = getSetting<Record<string, boolean>>(KEPT_ON_COURSE_SETTING, {})
  const before = all[marketAddress()] === true
  if (all[marketAddress()] !== on) setSetting(KEPT_ON_COURSE_SETTING, { ...all, [marketAddress()]: on })
  return before !== on
}

/** One of your weeks that's on the marketplace (or going up now), public, and all your own work. */
function weekUp(weekId: string, publishing?: string): boolean {
  if (weekId !== publishing && !getSetting<Record<string, string>>(PUBLISHED_SETTING, {})[weekId]) return false
  if (getSetting<string[]>(IMPORTED_WEEKS_SETTING, []).includes(weekId)) return false
  const w = getDb().prepare('SELECT COALESCE(private, 0) p FROM weeks WHERE id = ?').get(weekId) as { p: number } | undefined
  return !!w && !w.p
}

/**
 * The week of a course that carries its whole-course tests when the
 * marketplace can't keep them with the course: one of its weeks that's up
 * (publishing: one going up now counts). Once picked it stays, while it's up.
 */
export function testWeek(courseId: string, publishing?: string): string | null {
  const weeks = (getDb().prepare('SELECT id FROM weeks WHERE course_id = ? ORDER BY position').all(courseId) as { id: string }[]).map((w) => w.id).filter((id) => weekUp(id, publishing))
  const kept = getSetting<Record<string, string>>(TEST_WEEKS_SETTING, {})
  if (kept[courseId] && weeks.includes(kept[courseId])) return kept[courseId]
  const pick = weeks[0] ?? null
  if (pick) setSetting(TEST_WEEKS_SETTING, { ...kept, [courseId]: pick })
  return pick
}

/** What goes up of each of the course's own tests (not ones that came from someone else), oldest first. */
export function sharedTests(courseId: string): (SharedCourseTest & { weekIds: string[] })[] {
  const labels = new Map((getDb().prepare('SELECT id, label FROM weeks WHERE course_id = ? ORDER BY position').all(courseId) as { id: string; label: string }[]).map((w) => [w.id, w.label]))
  return (
    listTests(courseId)
      .filter((t) => t.questions.length && !t.setup.shared && !t.setup.oldWeekTest)
      // listTests is newest first (then last added first): oldest first, the same order every time.
      .reverse()
      .map((t) => {
        // Weeks deleted since don't count; none left means the whole course.
        const weekIds = [...labels.keys()].filter((id) => t.setup.weekIds.includes(id))
        return {
          id: t.id,
          ...(weekIds.length ? { weeks: weekIds.map((id) => labels.get(id)!) } : {}),
          name: t.name,
          written_at: t.written_at,
          setup: { kinds: t.setup.kinds, mcqCount: t.setup.mcqCount, essayCount: t.setup.essayCount, difficulty: t.setup.difficulty },
          questions: t.questions,
          weekIds
        }
      })
  )
}

const strip = <T extends SharedTest>({ weekIds: _w, ...t }: T & { weekIds: string[] }) => t as unknown as T

/**
 * The course's own worksheets as they go up, oldest first: the questions with
 * their answers and mark points. One that covers a private week (or a private
 * course's) stays here.
 */
export function sharedWorksheets(courseId: string): (SharedWorksheet & { weekIds: string[] })[] {
  const weeks = getDb().prepare('SELECT w.id, w.label, (w.private OR c.private) p FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.course_id = ? ORDER BY w.position').all(courseId) as { id: string; label: string; p: number }[]
  return ownWorksheets(courseId).flatMap((w) => {
    const picked = weeks.filter((x) => w.setup.weekIds.includes(x.id))
    if ((picked.length ? picked : weeks).some((x) => x.p)) return []
    return [{ id: w.id, kind: 'worksheet' as const, ...(picked.length ? { weeks: picked.map((x) => x.label) } : {}), name: w.name.slice(0, 120), written_at: w.written_at, questions: w.questions, weekIds: picked.map((x) => x.id) }]
  })
}

/**
 * The course's own cram papers (not ones that came from someone else), as
 * they go up: always for the whole course, oldest first. Just the questions
 * and the sitting's length: your goes, scores, plan and what you got wrong
 * stay with you.
 */
export function sharedCramPapers(courseId: string): SharedCourseTest[] {
  let cram
  try {
    cram = getCram(courseId)
  } catch {
    return []
  }
  return cram.papers
    .filter((p) => p.questions.length && !p.shared)
    .map((p) => {
      const mcq = p.questions.filter((q) => q.type === 'mcq').length
      return {
        id: p.id,
        kind: 'cram' as const,
        cram: { minutes: p.minutes, answerMinutes: p.answerMinutes },
        name: cramPaperName(p),
        written_at: p.written_at,
        setup: { kinds: [...(mcq ? (['mcq'] as const) : []), ...(mcq < p.questions.length ? (['essay'] as const) : [])], mcqCount: mcq, essayCount: p.questions.length - mcq, difficulty: cram.setup.difficulty },
        questions: p.questions
      }
    })
}

/**
 * A test written for particular weeks goes inside those of them you've
 * published. When you haven't published any of them (they came from someone
 * else, or aren't up yet) it goes with the course instead, still saying which
 * weeks it's for.
 */
const inYourWeeks = (t: { weekIds: string[] }, publishing?: string) => t.weekIds.some((id) => weekUp(id, publishing))

/**
 * What's kept with the marketplace course (empty when turned off, which takes
 * them down): whole-course tests, tests for weeks none of which you've
 * published, cram papers, and worksheets the same way as tests.
 */
export function wholeCourseTests(courseId: string, publishing?: string): SharedTest[] {
  if (!courseTestsOn()) return []
  const here = (t: { weekIds: string[] }) => !t.weekIds.length || !inYourWeeks(t, publishing)
  return [
    ...sharedTests(courseId).filter(here).map(strip),
    ...sharedCramPapers(courseId),
    ...sharedWorksheets(courseId).filter(here).map(strip)
  ].slice(0, MAX_UP)
}

/**
 * The tests that go inside this week when it's published, or null for none:
 * ones written for it (or for weeks including it), and the whole-course ones
 * when it carries them for a marketplace that can't keep them with the course.
 */
export function testsForWeek(weekId: string, publishing?: string): SharedTest[] | null {
  if (!courseTestsOn() || !weekUp(weekId, publishing)) return null
  const w = getDb().prepare('SELECT course_id FROM weeks WHERE id = ?').get(weekId) as { course_id: string } | undefined
  if (!w) return null
  const carries = !testsKeptOnCourse() && testWeek(w.course_id, publishing) === weekId
  const mine = (t: { weekIds: string[] }) => t.weekIds.includes(weekId)
  const own: SharedTest[] = [...sharedTests(w.course_id).filter(mine).map(strip), ...sharedWorksheets(w.course_id).filter(mine).map(strip)]
  // Whole-course tests and cram papers ride along in the one week that carries them. (Tests for weeks
  // you haven't published wait for a marketplace that keeps tests with the course: carried here, they'd
  // be left behind in this week once one of their own weeks went up.)
  const tests = [...own, ...(carries ? wholeCourseTests(w.course_id, publishing).filter((t) => !t.weeks?.length) : [])]
  return tests.length ? tests : null
}

/** What a week's tests were when it went up, to tell whether they've changed since ('' for none). */
export const testsHash = (tests: SharedTest[] | null): string => (tests?.length ? createHash('sha256').update(JSON.stringify(tests)).digest('hex') : '')

/** A multiple-choice or written question as the app writes them (checked, then kept as it came, topic and all). */
const isQuestion = (q: unknown): q is CourseTestQuestion => {
  if (q && typeof q === 'object' && (q as { type?: unknown }).type === 'code') {
    const c = q as Partial<CourseTestCode>
    const e = AiExercise.safeParse(c.exercise)
    return typeof c.q === 'string' && typeof c.language === 'string' && !!c.language.trim() && typeof c.marks === 'number' && e.success && !!cleanExercise(e.data) && (c.databases === undefined || Array.isArray(c.databases))
  }
  const r = CourseQuestion.safeParse(q)
  return r.success && (r.data.type === 'mcq' || r.data.type === 'explain')
}

/**
 * The id a test or worksheet from the marketplace gets in a course: the same
 * on each of your devices, so two that add it before syncing end up with one.
 */
function sharedId(table: 'course_tests' | 'worksheets', courseId: string, questions: string): string {
  const id = createHash('sha256').update(`${table}:${courseId}:${questions}`).digest('hex').slice(0, 32)
  return getDb().prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) ? uid() : id
}

/** Your course's weeks with these labels (or the same week numbers). */
function weeksLabelled(courseId: string, labels: unknown): string[] {
  if (!Array.isArray(labels) || !labels.length) return []
  const weeks = getDb().prepare('SELECT id, label FROM weeks WHERE course_id = ? ORDER BY position').all(courseId) as { id: string; label: string }[]
  const want = labels.filter((l): l is string => typeof l === 'string').slice(0, 60)
  return weeks
    .filter((w) =>
      want.some((l) => {
        if (l.trim().toLowerCase() === w.label.trim().toLowerCase()) return true
        const a = weekNumber(l)
        return a !== null && a === weekNumber(w.label)
      })
    )
    .map((w) => w.id)
}

/**
 * Tests from the marketplace (in a week, or a whole-course one) or a shared
 * .studyweek join the course's tests, each once: the same questions again
 * aren't added twice. A test written for particular weeks covers your weeks
 * of the same names. Returns how many were added.
 */
export function addSharedTests(courseId: string, tests: unknown, author: string | null = null): number {
  if (!Array.isArray(tests) || !tests.length) return 0
  const d = getDb()
  const names = new Set(listTests(courseId).map((t) => t.name.toLowerCase()))
  let added = 0
  const papers: Parameters<typeof addSharedCramPapers>[1] = []
  for (const t of tests.slice(0, MAX_SHARED_TESTS) as Partial<SharedCourseTest>[]) {
    // A worksheet joins the course's worksheets, ready to do.
    if (t && typeof t === 'object' && (t as { kind?: string }).kind === 'worksheet') {
      const questions = sharedWorksheetQuestions(t.questions)
      if (!questions || worksheetQuestions(courseId).includes(JSON.stringify(questions))) continue
      insertWorksheet({
        id: sharedId('worksheets', courseId, JSON.stringify(questions)),
        courseId,
        name: (typeof t.name === 'string' && t.name.trim()) || 'Worksheet',
        setup: cleanWorksheetSetup({ weekIds: weeksLabelled(courseId, t.weeks), count: Math.min(WORKSHEET_COUNT.max, questions.length), style: 'mix', shared: true }),
        questions,
        // No computer wrote it here: the first to find a go waiting marks it (see waitingSubmissions).
        device: '',
        written_at: typeof t.written_at === 'string' && !Number.isNaN(Date.parse(t.written_at)) ? t.written_at : now()
      })
      added++
      continue
    }
    // A cram paper goes into the course's cram papers, ready to take.
    if (t && typeof t === 'object' && t.kind === 'cram') {
      if (!Array.isArray(t.questions) || !t.questions.length || t.questions.length > MAX_QUESTIONS || !t.questions.every(isQuestion)) continue
      const minutes = Number(t.cram?.minutes)
      papers.push({
        name: (typeof t.name === 'string' && t.name.trim().slice(0, 120)) || 'Cram paper',
        author,
        minutes: Number.isFinite(minutes) ? minutes : 45,
        answerMinutes: Number(t.cram?.answerMinutes) || 0,
        questions: t.questions,
        written_at: typeof t.written_at === 'string' && !Number.isNaN(Date.parse(t.written_at)) ? t.written_at : now()
      })
      continue
    }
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
      weekIds: weeksLabelled(courseId, t.weeks),
      shared: true
    }
    const at = now()
    const written = typeof t.written_at === 'string' && !Number.isNaN(Date.parse(t.written_at)) ? t.written_at : at
    d.prepare('INSERT INTO course_tests (id, course_id, name, setup, questions, attempts, progress, written_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)').run(
      sharedId('course_tests', courseId, questions),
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
  return added + addSharedCramPapers(courseId, papers)
}

// ---------------------------------------------------------------------------
// Which marketplace tests you've added, so its course page can say so

/** Each marketplace test or cram paper you've added: the course it went into and its questions' fingerprint, by `${marketCourseId}:${testId}:${author}`. */
export const MARKET_TEST_COPIES_SETTING = 'market.testCopies'
type TestCopy = { courseId: string; q: string }
const questionsPrint = (questions: unknown): string => createHash('sha1').update(JSON.stringify(questions)).digest('hex')
const copyKey = (marketCourseId: string, testId: string, author: string | null | undefined) => `${marketCourseId}:${testId}:${author ?? ''}`

/** Remember that this marketplace test is in that course (it was added, or was there already). */
export function recordTestCopy(marketCourseId: string, testId: string, author: string | null | undefined, courseId: string, questions: unknown): void {
  const copies = getSetting<Record<string, TestCopy>>(MARKET_TEST_COPIES_SETTING, {})
  copies[copyKey(marketCourseId, testId, author)] = { courseId, q: questionsPrint(questions) }
  setSetting(MARKET_TEST_COPIES_SETTING, copies)
}

/**
 * The marketplace course's tests and cram papers you have, by `${testId}:${author}`:
 * the course each is in. One you've since deleted (or whose course is gone) isn't listed.
 */
export function addedCourseTests(marketCourseId: string): Record<string, string> {
  const copies = getSetting<Record<string, TestCopy>>(MARKET_TEST_COPIES_SETTING, {})
  const prefix = `${marketCourseId}:`
  const prints = new Map<string, Set<string>>()
  const printsOf = (courseId: string): Set<string> => {
    let p = prints.get(courseId)
    if (!p) {
      p = new Set<string>()
      try {
        for (const t of listTests(courseId)) p.add(questionsPrint(t.questions))
        for (const c of getCram(courseId).papers) p.add(questionsPrint(c.questions))
        for (const w of worksheetQuestions(courseId)) p.add(questionsPrint(JSON.parse(w)))
      } catch {
        // The course is gone.
      }
      prints.set(courseId, p)
    }
    return p
  }
  const out: Record<string, string> = {}
  for (const [key, c] of Object.entries(copies)) if (key.startsWith(prefix) && printsOf(c.courseId).has(c.q)) out[key.slice(prefix.length)] = c.courseId
  return out
}
