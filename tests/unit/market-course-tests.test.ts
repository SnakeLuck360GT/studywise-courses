import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { cleanWorksheetSetup } from '@shared/worksheet'
import { defaultCourseTestSetup, type CourseTestQuestion } from '@shared/course'

let dir: string
let getDb: typeof import('../../src/main/db').getDb
let closeDb: () => void
let svc: typeof import('../../src/main/services/course')
let share: typeof import('../../src/main/services/weekShare')
let store: typeof import('../../src/main/services/courseTestStore')
let market: typeof import('../../src/main/services/market')
let mct: typeof import('../../src/main/services/marketCourseTests')
let sheets: typeof import('../../src/main/services/worksheets')
let repo: typeof import('../../src/main/db/repo')
let setSecret: typeof import('../../src/main/secrets').setSecret

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-market-tests-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  getDb = db.getDb
  db.openDb(join(dir, 't.db'))
  svc = await import('../../src/main/services/course')
  share = await import('../../src/main/services/weekShare')
  store = await import('../../src/main/services/courseTestStore')
  market = await import('../../src/main/services/market')
  mct = await import('../../src/main/services/marketCourseTests')
  sheets = await import('../../src/main/services/worksheets')
  repo = await import('../../src/main/db/repo')
  setSecret = (await import('../../src/main/secrets')).setSecret
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const URL = 'https://market.test'
const mcq = (topic: string, n: number): CourseTestQuestion => ({ type: 'mcq', q: `Question ${n}?`, options: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, hint: '', why: `Because ${n}.`, topic })

/** A week with one written topic (no AI needed). */
function writtenWeek(courseId: string, label: string) {
  const w = svc.addWeek(courseId, label)
  getDb()
    .prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, content, updated_at) VALUES (?, ?, ?, 't1', 0, '{}', 'ready', 'Notes', ?)")
    .run(`topic-${w.id}`, courseId, w.id, new Date().toISOString())
  return w
}

type Shared = { id: string; name: string; weeks?: string[]; questions: unknown[]; setup: Record<string, unknown> }

/**
 * A marketplace: weeks go up as zips; with `keepsTests`, whole-course tests go
 * to the course (an updated studywise-server), else that call isn't there.
 */
function fakeMarket(courseName: string, keeps: boolean) {
  const state = { keepsTests: keeps }
  const now = new Date().toISOString()
  let onSite: Record<string, unknown>[] = []
  const uploads: { json: Record<string, unknown>; bytes: Uint8Array }[] = []
  const puts: Shared[][] = []
  const remoteWeek = (id: string, label: string) => ({ id, courseId: 'mc1', label, number: 1, author: 'me', topics: [], topicCount: 1, writtenCount: 1, cardCount: 0, files: [], size: 1, plannedWith: null, writtenWith: [], downloads: 0, createdAt: now, updatedAt: now, mine: true, courseName })
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const u = String(url)
    if (u.endsWith('/api/mine')) return ok({ weeks: onSite })
    if (u.includes('/api/weeks') && init?.method === 'POST') {
      const bytes = init.body as Uint8Array
      const json = JSON.parse(await (await JSZip.loadAsync(bytes)).file('week.json')!.async('string'))
      uploads.push({ json, bytes })
      const id = `remote-${courseName}-${json.week.label}`
      onSite = [...onSite.filter((w) => w.id !== id), remoteWeek(id, json.week.label)]
      return ok({ week: remoteWeek(id, json.week.label) })
    }
    const tests = u.match(/\/api\/courses\/mc1\/tests(?:\/([^/?]+))?$/)
    if (tests) {
      if (!state.keepsTests) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } })
      if (init?.method === 'PUT') {
        puts.push(JSON.parse(String(init.body)).tests)
        return ok({ tests: [] })
      }
      const t = puts.at(-1)?.find((x) => x.id === tests[1])
      return t ? ok({ test: t }) : new Response(JSON.stringify({ error: 'That test isn’t there any more' }), { status: 404 })
    }
    throw new Error(`unexpected ${u}`)
  })
  return { uploads, puts, state, restore: () => mock.mockRestore() }
}

/** Let promises started without waiting (queueCourseTests) finish, with timers faked. */
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r))
}

describe('end-of-course tests on the marketplace', () => {
  it('on a marketplace that can’t keep tests with a course: week tests go in their weeks, whole-course ones ride in one week, and they come back to whoever adds them', async () => {
    const course = svc.createCourse({ name: 'Tests 101', level: '' })
    const w1 = writtenWeek(course.id, 'Week 1')
    const w2 = writtenWeek(course.id, 'Week 2')
    const forWeek1 = store.insertTest(course.id, { ...defaultCourseTestSetup(), examples: 'my private past paper', instructions: 'be harsh', weekIds: [w1.id] }, [mcq('Waves', 1), mcq('Light', 2)])
    const whole = store.insertTest(course.id, defaultCourseTestSetup(), [mcq('Light', 3)])
    store.updateTest(forWeek1.id, {
      attempts: [{ id: 'a', started_at: '2026-01-01', at: '2026-01-01', score: 1, total: 2, answers: [] }],
      progress: { started_at: '2026-01-02', saved_at: '2026-01-02', order: [{ i: 0 }], at: 0, slots: {} }
    })
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'swm_test')
    const site = fakeMarket('Tests 101', false)
    const state = async () => (await market.publishPlan(course.id)).map((x) => `${x.label}: ${x.state}`)
    try {
      // Nothing published: nowhere to put them.
      expect(mct.testWeek(course.id)).toBeNull()
      expect(mct.testsForWeek(w1.id)).toBeNull()

      // Week 2 goes up first: it carries the whole-course test (the course can't keep it), not Week 1's.
      await market.publish(w2.id)
      expect(mct.testsKeptOnCourse()).toBe(false)
      const sent = site.uploads[0].json.courseTests as Shared[]
      expect(sent.map((t) => [t.name, t.weeks])).toEqual([['Test 2', undefined]])
      expect(sent[0].id).toBe(whole.id)
      expect(sent[0].setup).toEqual({ kinds: ['mcq'], mcqCount: 20, essayCount: 2, difficulty: 'medium' })

      // Week 1 has its own test, with the week it's for: just the questions.
      await market.publish(w1.id)
      const mine = site.uploads[1].json.courseTests as Shared[]
      expect(mine.map((t) => [t.name, t.weeks])).toEqual([['Test 1', ['Week 1']]])
      expect(mine[0].questions).toHaveLength(2)
      const text = JSON.stringify(site.uploads[1].json)
      for (const secret of ['my private past paper', 'be harsh', 'started_at', 'saved_at', 'weekIds']) expect(text).not.toContain(secret)
      expect(mct.testWeek(course.id)).toBe(w2.id)
      expect(await state()).toEqual(['Week 1: same', 'Week 2: same'])

      // Taking a test isn't a change; renaming one is, for the week that has it only.
      store.updateTest(forWeek1.id, { attempts: [] })
      expect(await state()).toEqual(['Week 1: same', 'Week 2: same'])
      store.updateTest(whole.id, { name: 'Mock exam' })
      expect(await state()).toEqual(['Week 1: same', 'Week 2: changed'])

      // A change sends up only the week whose tests changed, even with automatic publishing off.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        market.queueCourseTests(course.id)
        await settle()
        expect(market.pendingAutoPublish()).toContain(w2.id)
        expect(market.pendingAutoPublish()).not.toContain(w1.id)
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
      await market.publish(w2.id)
      expect((site.uploads[2].json.courseTests as Shared[]).map((t) => t.name)).toEqual(['Mock exam'])

      // Turned off: they come off the next upload (the weeks count as changed until then).
      repo.setSetting('market.courseTests', false)
      expect(mct.testsForWeek(w1.id)).toBeNull()
      expect(mct.testsForWeek(w2.id)).toBeNull()
      expect(await state()).toEqual(['Week 1: changed', 'Week 2: changed'])
      repo.setSetting('market.courseTests', true)

      // Tests written before this update go up once on launch.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        market.sendExistingCourseTests()
        await settle()
        // Week 2 went up with its tests; Week 1's are the same as when it went up, so it's left alone.
        expect(market.pendingAutoPublish()).not.toContain(w1.id)
        expect(repo.getSetting('market.courseTestsPlaced', false)).toBe(true)
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }

      // Someone adds Week 1: its test joins their course, for their Week 1, once.
      const file1 = join(dir, 'week1.studyweek')
      writeFileSync(file1, site.uploads[1].bytes)
      const r = await share.importWeek(file1, { newCourse: true })
      const theirs = store.listTests(r.courseId)
      expect(theirs.map((t) => [t.name, t.setup.weekIds, t.setup.shared])).toEqual([['Test 1', [r.weekId], true]])
      expect(theirs[0].attempts).toEqual([])
      expect(theirs[0].progress).toBeNull()
      await share.importWeek(file1, { courseId: r.courseId })
      expect(store.listTests(r.courseId)).toHaveLength(1)
      // And Week 2, with the whole-course test.
      const file2 = join(dir, 'week2.studyweek')
      writeFileSync(file2, site.uploads[2].bytes)
      await share.importWeek(file2, { courseId: r.courseId })
      expect(
        store
          .listTests(r.courseId)
          .map((t) => [t.name, t.setup.weekIds.length])
          .sort()
      ).toEqual([
        ['Mock exam', 0],
        ['Test 1', 1]
      ])

      // Someone else's tests never go up as theirs, even from a week of their own.
      const own = writtenWeek(r.courseId, 'Week 9')
      repo.setSetting('market.published', { ...repo.getSetting<Record<string, string>>('market.published', {}), [own.id]: 'remote-own' })
      expect(mct.testWeek(r.courseId)).toBe(own.id)
      expect(mct.testsForWeek(own.id)).toBeNull()
    } finally {
      site.restore()
      setSecret('secret.marketKey', null)
    }
  })

  it('on a marketplace that keeps tests with a course: whole-course tests go to the course, week tests go in their weeks (with the course until one of them is yours), and anyone can add them', async () => {
    const course = svc.createCourse({ name: 'Kept 101', level: '' })
    const w1 = writtenWeek(course.id, 'Week 1')
    const w2 = writtenWeek(course.id, 'Week 2')
    const forWeek1 = store.insertTest(course.id, { ...defaultCourseTestSetup(), weekIds: [w1.id] }, [mcq('Waves', 10)])
    const whole = store.insertTest(course.id, { ...defaultCourseTestSetup(), examples: 'secret examples' }, [mcq('Light', 11), mcq('Light', 12)])
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'swm_test')
    // (Known already, so nothing goes up twice while finding out.)
    repo.setSetting('market.courseTestsOnCourse', { [URL]: true })
    const site = fakeMarket('Kept 101', true)
    try {
      await market.publish(w2.id)
      expect(site.uploads[0].json.courseTests).toBeUndefined()
      // Week 1 isn't yours on the marketplace (yet): its test goes with the course, saying which week it's for.
      expect(site.puts.at(-1)!.map((t) => [t.id, t.name, t.weeks])).toEqual([
        [forWeek1.id, 'Test 1', ['Week 1']],
        [whole.id, 'Test 2', undefined]
      ])
      // Anyone adding it gets it for their week of that name.
      const other = svc.createCourse({ name: 'Other copy', level: '' })
      const theirWeek1 = svc.addWeek(other.id, 'Week 1')
      expect(await market.addCourseTest('mc1', forWeek1.id, other.id)).toBe(1)
      expect(store.listTests(other.id).map((t) => [t.name, t.setup.weekIds])).toEqual([['Test 1', [theirWeek1.id]]])
      expect(JSON.stringify(site.puts)).not.toContain('secret examples')
      expect(repo.getSetting<Record<string, string>>('market.publishedCourses', {})[course.id]).toBe('mc1')

      // Week 1 goes up: its test goes inside it, and comes off the course.
      await market.publish(w1.id)
      expect((site.uploads[1].json.courseTests as Shared[]).map((t) => [t.name, t.weeks])).toEqual([['Test 1', ['Week 1']]])
      expect(site.puts.at(-1)!.map((t) => t.name)).toEqual(['Test 2'])

      // Anyone adds the whole-course test to a course of theirs, once.
      const theirs = svc.createCourse({ name: 'My copy', level: '' })
      expect(await market.addCourseTest('mc1', whole.id, theirs.id)).toBe(1)
      expect(await market.addCourseTest('mc1', whole.id, theirs.id)).toBe(0)
      expect(store.listTests(theirs.id).map((t) => [t.name, t.questions.length, t.setup.shared])).toEqual([['Test 2', 2, true]])

      // Turned off: the course's tests are taken down.
      repo.setSetting('market.courseTests', false)
      expect(await market.putCourseTests(course.id)).toBe('kept')
      expect(site.puts.at(-1)).toEqual([])
      repo.setSetting('market.courseTests', true)

      // Finding out a marketplace now keeps them: the week that carried them goes up again (without them).
      // (Before it could, Week 1 went up carrying the whole-course test.)
      site.state.keepsTests = false
      repo.setSetting('market.courseTestsOnCourse', { [URL]: false })
      await market.publish(w1.id)
      expect((site.uploads.at(-1)!.json.courseTests as Shared[]).map((t) => t.name)).toEqual(['Test 1', 'Test 2'])
      site.state.keepsTests = true
      // (Never needed before, so the first week of the course carries them, with its own.)
      expect(mct.testWeek(course.id)).toBe(w1.id)
      expect(mct.testsForWeek(w1.id)!.map((t) => t.name)).toEqual(['Test 1', 'Test 2'])
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        expect(await market.putCourseTests(course.id)).toBe('kept')
        expect(market.pendingAutoPublish()).toContain(w1.id)
        expect(market.pendingAutoPublish()).not.toContain(w2.id)
        // (Other courses' tests are sent too: let that finish here.)
        await settle()
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
      expect(mct.testsForWeek(w1.id)!.map((t) => t.name)).toEqual(['Test 1'])
      expect(mct.testsForWeek(w2.id)).toBeNull()
    } finally {
      site.restore()
      setSecret('secret.marketKey', null)
      repo.setSetting('market.courseTestsOnCourse', {})
    }
  })

  it('puts cram papers up with the course (just the questions), and adds them to whoever downloads them as cram papers ready to sit', async () => {
    const course = svc.createCourse({ name: 'Cram 101', level: '' })
    const w1 = writtenWeek(course.id, 'Week 1')
    const written = '2026-12-01T10:00:00.000Z'
    const paper = { id: 'paper-1', minutes: 45, answerMinutes: 32, day: null, questions: [mcq('Waves', 1), mcq('Light', 2)], written_at: written, result: { score: 1, total: 2, at: written, seconds: 100, answers: [{ got: 1, of: 1, answer: 'my answer', feedback: '' }] }, earlier: [{ score: 0, total: 2, at: written, seconds: 90, answers: [] }] }
    const theirs = { ...paper, id: 'paper-2', questions: [mcq('Other', 3)], result: null, earlier: undefined, shared: { name: 'Their paper', author: 'sam' } }
    getDb()
      .prepare('UPDATE courses SET cram = ? WHERE id = ?')
      .run(JSON.stringify({ setup: { weekIds: [], mode: 'now', minutes: 45, days: 7, dailyMinutes: 45, kinds: ['mcq'], difficulty: 'medium', instructions: 'my secret plan' }, plan: null, papers: [paper, theirs] }), course.id)
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'swm_test')
    repo.setSetting('market.courseTestsOnCourse', { [URL]: true })
    const site = fakeMarket('Cram 101', true)
    try {
      await market.publish(w1.id)
      // Your own paper goes up, not one you added from someone else; nothing of your goes or plan.
      const sent = site.puts.at(-1)!
      expect(sent.map((t) => [t.id, (t as { kind?: string }).kind, t.questions.length])).toEqual([['paper-1', 'cram', 2]])
      expect((sent[0] as { cram?: unknown }).cram).toEqual({ minutes: 45, answerMinutes: 32 })
      expect(JSON.stringify(sent)).not.toMatch(/my answer|my secret plan|result|earlier/)

      // Added to a course of yours: a cram paper ready to sit, not a test, once.
      const mine = svc.createCourse({ name: 'Mine', level: '' })
      expect(await market.addCourseTest('mc1', 'paper-1', mine.id, 'alex')).toBe(1)
      expect(await market.addCourseTest('mc1', 'paper-1', mine.id, 'alex')).toBe(0)
      expect(store.listTests(mine.id)).toEqual([])
      const cram = (await import('../../src/main/services/cram')).getCram(mine.id)
      expect(cram.papers.map((p) => [p.minutes, p.answerMinutes, p.result, p.shared?.author, p.questions.length])).toEqual([[45, 32, null, 'alex', 2]])
      // It isn't put up again as theirs.
      expect(mct.sharedCramPapers(mine.id)).toEqual([])
    } finally {
      site.restore()
      setSecret('secret.marketKey', null)
      repo.setSetting('market.courseTestsOnCourse', {})
    }
  })

  it('only sends a week up again when its own tests changed, never an old week published before the app kept fingerprints', async () => {
    const course = svc.createCourse({ name: 'Old weeks', level: '' })
    const old = writtenWeek(course.id, 'Week 1')
    const carrier = writtenWeek(course.id, 'Week 2')
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'swm_test')
    // Both up already, from before fingerprints were kept: no hash, nothing recorded about tests.
    repo.setSetting('market.published', { ...repo.getSetting<Record<string, string>>('market.published', {}), [old.id]: 'r-old', [carrier.id]: 'r-carrier' })
    repo.setSetting('market.testWeeks', { ...repo.getSetting<Record<string, string>>('market.testWeeks', {}), [course.id]: carrier.id })
    repo.setSetting('market.courseTestsOnCourse', {})
    const site = fakeMarket('Old weeks', false)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // No tests: nothing goes up, old weeks included.
      market.queueCourseTests(course.id)
      await settle()
      expect(market.pendingAutoPublish()).not.toContain(old.id)
      expect(market.pendingAutoPublish()).not.toContain(carrier.id)
      // A whole-course test: only the week that carries it.
      store.insertTest(course.id, defaultCourseTestSetup(), [mcq('Light', 20)])
      market.queueCourseTests(course.id)
      await settle()
      expect(market.pendingAutoPublish()).toContain(carrier.id)
      expect(market.pendingAutoPublish()).not.toContain(old.id)
      expect(site.uploads).toHaveLength(0)
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
      site.restore()
      setSecret('secret.marketKey', null)
    }
  })

  it('worksheets go up like tests: in their week, or with the course, just the questions, and not for a private week', async () => {
    const course = svc.createCourse({ name: 'Sheets 101', level: '' })
    const [w1, w2, w3] = ['Week 1', 'Week 2', 'Week 3'].map((l) => writtenWeek(course.id, l))
    const q = (n: number) => ({ topic: 'Waves', q: `Show ${n}.`, answer: 'So.', points: ['Method', 'Answer'] })
    const add = (name: string, weekIds: string[], n: number, over = {}) => sheets.insertWorksheet({ courseId: course.id, name, setup: { ...cleanWorksheetSetup({ weekIds, instructions: 'like my private past paper' }), ...over }, questions: [q(n)], device: 'mac', written_at: `2026-01-0${n}T00:00:00.000Z` })
    const mine = add('Week 1 worksheet', [w1.id], 1)
    add('Week 2 worksheet', [w2.id], 2)
    add('Someone else’s', [w1.id], 3, { shared: true })
    add('Secret', [w3.id], 4)
    svc.setWeekPrivate(w3.id, true)
    sheets.handIn(mine, { pages: [{ name: 'p', data: 'data:image/png;base64,AAAA' }], note: 'my note' })
    // Nothing's up: Week 1's and 2's would go with the course, the private week's nowhere.
    expect(mct.wholeCourseTests(course.id).map((t) => t.name)).toEqual(['Week 1 worksheet', 'Week 2 worksheet'])
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'swm_test')
    const site = fakeMarket('Sheets 101', true)
    try {
      await market.publish(w1.id)
      const text = JSON.stringify([site.uploads, site.puts])
      const sent = (site.uploads.at(-1)!.json.courseTests as Shared[])[0]
      expect(sent).toEqual({ id: mine, kind: 'worksheet', name: 'Week 1 worksheet', weeks: ['Week 1'], written_at: '2026-01-01T00:00:00.000Z', questions: [q(1)] })
      // (Courses from the tests above send theirs too.)
      expect(site.puts.find((p) => p.some((t) => t.name.includes('worksheet')))!.map((t) => [t.name, t.weeks])).toEqual([['Week 2 worksheet', ['Week 2']]])
      for (const s of ['past paper', 'my note', 'Secret', 'mac', 'Someone']) expect(text).not.toContain(s)

      // Whoever adds them gets them once, on their own week, marked by whichever computer finds a go first.
      const theirs = svc.createCourse({ name: 'Theirs', level: '' })
      const tw = svc.addWeek(theirs.id, 'W1: Waves')
      expect(mct.addSharedTests(theirs.id, [sent, sent, { ...sent, questions: [{ q: 'No marks', answer: '', points: [] }] }])).toBe(1)
      const [got] = sheets.listWorksheets(theirs.id)
      expect([got.name, got.weekIds, got.marks, got.goes]).toEqual(['Week 1 worksheet', [tw.id], 2, 0])
      expect(mct.wholeCourseTests(theirs.id)).toEqual([])
      mct.recordTestCopy('mc-sheets', 's', 'ann', theirs.id, sent.questions)
      expect(mct.addedCourseTests('mc-sheets')).toEqual({ 's:ann': theirs.id })
      const go = sheets.handIn(got.id, { pages: [{ name: 'p', data: 'data:image/png;base64,AAAA' }] })
      expect(sheets.waitingSubmissions('laptop')).toEqual([go.id])
      expect(sheets.waitingSubmissions('desktop')).toEqual([])
    } finally {
      site.restore()
      setSecret('secret.marketKey', null)
    }
  })

  it('doesn’t add your own tests back as second copies when your devices share a library, and gives an added one the same id on every device', async () => {
    const { setCatchUp } = await import('../../src/main/services/catchUp')
    const jobs = await import('../../src/main/jobs')
    const c = svc.createCourse({ name: 'Own Tests 101', level: '' })
    svc.addWeek(c.id, 'Week 1')
    repo.setSetting('market.url', URL)
    setSecret('secret.marketKey', 'k')
    repo.setSetting('market.courseLinks', { own1: c.id })
    const tests = [
      { id: 'a', name: 'Mine', author: 'me', mcq: 1, essay: 0, difficulty: null, weeks: null, questions: [mcq('Own', 901)] },
      { id: 'b', name: 'Theirs', author: 'kim', mcq: 1, essay: 0, difficulty: null, weeks: null, questions: [mcq('Own', 902)] }
    ]
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url)
      if (u.endsWith('/api/app/me')) return ok({ user: { name: 'me' } })
      const t = tests.find((x) => u.endsWith(`/tests/${x.id}`))
      if (t) return ok({ test: t })
      if (u.endsWith('/api/courses/own1')) return ok({ course: { id: 'own1', name: 'Own Tests 101', weeks: [], tests } })
      return new Response('{}', { status: 404 })
    })
    try {
      setCatchUp({ first: async () => true, shared: () => true })
      await market.news()
      await vi.waitFor(() => expect(jobs.listJobs().some((j) => j.title === 'Add Theirs from the marketplace' && j.status === 'done')).toBe(true))
      expect(store.listTests(c.id).map((t) => t.name)).toEqual(['Theirs'])
      // Another device adding it before the two sync makes the same row, not a second one.
      const [row] = store.listTests(c.id)
      store.deleteTest(row.id)
      expect(mct.addSharedTests(c.id, [tests[1]])).toBe(1)
      expect(store.listTests(c.id)[0].id).toBe(row.id)
    } finally {
      setCatchUp({ first: async () => true, shared: () => false })
      mock.mockRestore()
      repo.setSetting('market.url', '')
      setSecret('secret.marketKey', null)
    }
  })

  it('skips damaged tests, numbers a name you already have, and matches week tests to your weeks by name or number', () => {
    const course = svc.createCourse({ name: 'Shared into', level: '' })
    const w3 = svc.addWeek(course.id, 'W3: Optics')
    store.insertTest(course.id, defaultCourseTestSetup(), [mcq('A', 1)])
    const added = mct.addSharedTests(course.id, [
      { id: 'x', name: 'Test 1', weeks: ['Week 3'], written_at: '2026-01-01T00:00:00.000Z', setup: { kinds: ['mcq'], mcqCount: 1, essayCount: 0, difficulty: 'hard' }, questions: [mcq('B', 2)] },
      { name: 'Broken', questions: [{ type: 'mcq', q: 'no options' }] },
      { name: 'Empty', questions: [] },
      'nonsense'
    ])
    expect(added).toBe(1)
    const t = store.listTests(course.id).find((x) => x.name === 'Test 1 (2)')!
    expect(t.setup.weekIds).toEqual([w3.id])
    expect(mct.addSharedTests(course.id, undefined)).toBe(0)
  })

  it('remembers which marketplace tests and papers you added, until you delete them', () => {
    const course = svc.createCourse({ name: 'Added into', level: '' })
    const test = { id: 't1', name: 'Test 1', written_at: '2026-01-01T00:00:00.000Z', questions: [mcq('Added', 1)] }
    const paper = { id: 'p1', name: '30-minute paper', kind: 'cram', cram: { minutes: 30, answerMinutes: 30 }, written_at: '2026-01-01T00:00:00.000Z', questions: [mcq('Paper', 2)] }
    expect(mct.addedCourseTests('market-1')).toEqual({})
    mct.addSharedTests(course.id, [test, paper], 'alex')
    mct.recordTestCopy('market-1', 't1', 'alex', course.id, test.questions)
    mct.recordTestCopy('market-1', 'p1', 'alex', course.id, paper.questions)
    mct.recordTestCopy('market-2', 't9', 'sam', course.id, [mcq('Never added', 1)])
    expect(mct.addedCourseTests('market-1')).toEqual({ 't1:alex': course.id, 'p1:alex': course.id })
    expect(mct.addedCourseTests('market-2')).toEqual({})
    store.deleteTest(store.listTests(course.id).find((t) => t.name === 'Test 1')!.id)
    expect(mct.addedCourseTests('market-1')).toEqual({ 'p1:alex': course.id })
  })
})
