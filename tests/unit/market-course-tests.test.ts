import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { defaultCourseTestSetup, type CourseTestQuestion } from '@shared/course'

let dir: string
let getDb: typeof import('../../src/main/db').getDb
let closeDb: () => void
let svc: typeof import('../../src/main/services/course')
let share: typeof import('../../src/main/services/weekShare')
let store: typeof import('../../src/main/services/courseTestStore')
let market: typeof import('../../src/main/services/market')
let mct: typeof import('../../src/main/services/marketCourseTests')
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
  repo = await import('../../src/main/db/repo')
  setSecret = (await import('../../src/main/secrets')).setSecret
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const mcq = (topic: string, n: number): CourseTestQuestion => ({ type: 'mcq', q: `Question ${n}?`, options: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, hint: '', why: `Because ${n}.`, topic })

/** A week with one written topic (no AI needed). */
function writtenWeek(courseId: string, label: string) {
  const w = svc.addWeek(courseId, label)
  getDb()
    .prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, content, updated_at) VALUES (?, ?, ?, 't1', 0, '{}', 'ready', 'Notes', ?)")
    .run(`topic-${w.id}`, courseId, w.id, new Date().toISOString())
  return w
}

describe('end-of-course tests on the marketplace', () => {
  it('go up inside one published week of the course, without your goes, and come back into the course of whoever adds it', async () => {
    const course = svc.createCourse({ name: 'Tests 101', level: '' })
    const w1 = writtenWeek(course.id, 'Week 1')
    const w2 = writtenWeek(course.id, 'Week 2')
    const t1 = store.insertTest(course.id, { ...defaultCourseTestSetup(), examples: 'my private past paper', instructions: 'be harsh', weekIds: [w1.id] }, [mcq('Waves', 1), mcq('Light', 2)])
    store.insertTest(course.id, defaultCourseTestSetup(), [mcq('Light', 3)])
    store.updateTest(t1.id, {
      attempts: [{ id: 'a', started_at: '2026-01-01', at: '2026-01-01', score: 1, total: 2, answers: [] }],
      progress: { started_at: '2026-01-02', saved_at: '2026-01-02', order: [{ i: 0 }], at: 0, slots: {} }
    })

    repo.setSetting('market.url', 'https://market.test')
    setSecret('secret.marketKey', 'swm_test')
    const now = new Date().toISOString()
    let onSite: Record<string, unknown>[] = []
    const uploads: { url: string; json: Record<string, unknown>; bytes: Uint8Array }[] = []
    const remoteWeek = (id: string, label: string) => ({ id, courseId: 'c', label, number: 1, author: 'me', topics: [], topicCount: 1, writtenCount: 1, cardCount: 0, files: [], size: 1, plannedWith: null, writtenWith: [], downloads: 0, createdAt: now, updatedAt: now, mine: true, courseName: 'Tests 101' })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url)
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      if (u.endsWith('/api/mine')) return ok({ weeks: onSite })
      if (u.includes('/api/weeks') && init?.method === 'POST') {
        const bytes = init.body as Uint8Array
        const json = JSON.parse(await (await JSZip.loadAsync(bytes)).file('week.json')!.async('string'))
        uploads.push({ url: u, json, bytes })
        const id = `remote-${json.week.label}`
        onSite = [...onSite.filter((w) => w.id !== id), remoteWeek(id, json.week.label)]
        return ok({ week: remoteWeek(id, json.week.label) })
      }
      throw new Error(`unexpected ${u}`)
    })
    const state = async () => (await market.publishPlan(course.id)).map((x) => `${x.label}: ${x.state}`)
    try {
      // Nothing published: nowhere to put them.
      expect(mct.testWeek(course.id)).toBeNull()
      expect(mct.testsForWeek(w1.id)).toBeNull()

      // The first week you publish carries them: just the questions, oldest test first.
      await market.publish(w2.id)
      const sent = uploads[0].json.courseTests as { name: string; questions: unknown[]; setup: Record<string, unknown> }[]
      expect(sent.map((t) => t.name)).toEqual(['Test 1', 'Test 2'])
      expect(sent[0].questions).toHaveLength(2)
      expect(sent[0].setup).toEqual({ kinds: ['mcq'], mcqCount: 20, essayCount: 2, difficulty: 'medium' })
      const text = JSON.stringify(uploads[0].json)
      for (const secret of ['my private past paper', 'be harsh', 'started_at', 'saved_at']) expect(text).not.toContain(secret)

      // It keeps carrying them when an earlier week goes up after it.
      await market.publish(w1.id)
      expect(uploads[1].json.courseTests).toBeUndefined()
      expect(mct.testWeek(course.id)).toBe(w2.id)
      expect(await state()).toEqual(['Week 1: same', 'Week 2: same'])

      // Taking a test isn't a change; renaming one is, for the week that carries them only.
      store.updateTest(t1.id, { attempts: [] })
      expect(await state()).toEqual(['Week 1: same', 'Week 2: same'])
      store.updateTest(t1.id, { name: 'Mock exam' })
      expect(await state()).toEqual(['Week 1: same', 'Week 2: changed'])

      // A change queues that week to go up again, even with automatic publishing off.
      vi.useFakeTimers()
      try {
        market.queueCourseTests(course.id)
        expect(market.pendingAutoPublish()).toEqual([w2.id])
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
      await market.publish(w2.id)
      expect((uploads[2].json.courseTests as { name: string }[]).map((t) => t.name)).toEqual(['Mock exam', 'Test 2'])
      expect(await state()).toEqual(['Week 1: same', 'Week 2: same'])

      // Turned off: they come off the next upload (the week counts as changed until then).
      repo.setSetting('market.courseTests', false)
      expect(mct.testsForWeek(w2.id)).toBeNull()
      expect(await state()).toEqual(['Week 1: same', 'Week 2: changed'])
      await market.publish(w2.id)
      expect(uploads[3].json.courseTests).toBeUndefined()
      repo.setSetting('market.courseTests', true)

      // Tests written before this update go up once on launch, and only once.
      vi.useFakeTimers()
      try {
        market.sendExistingCourseTests()
        expect(market.pendingAutoPublish()).toEqual([w2.id])
        expect(repo.getSetting('market.courseTestsSent', false)).toBe(true)
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }

      // Someone adds the week: the tests join their course, as tests to take, once each.
      const file = join(dir, 'with-tests.studyweek')
      writeFileSync(file, uploads[2].bytes)
      const r = await share.importWeek(file, { newCourse: true })
      const theirs = store.listTests(r.courseId)
      expect(theirs.map((t) => t.name).sort()).toEqual(['Mock exam', 'Test 2'])
      expect(theirs.every((t) => t.setup.shared && !t.attempts.length && !t.progress)).toBe(true)
      expect(theirs.find((t) => t.name === 'Mock exam')!.questions).toEqual([mcq('Waves', 1), mcq('Light', 2)])
      await share.importWeek(file, { courseId: r.courseId })
      expect(store.listTests(r.courseId)).toHaveLength(2)

      // Someone else's tests never go up as theirs, even from a week of their own.
      const own = writtenWeek(r.courseId, 'Week 9')
      repo.setSetting('market.published', { ...repo.getSetting<Record<string, string>>('market.published', {}), [own.id]: 'remote-own' })
      expect(mct.testWeek(r.courseId)).toBe(own.id)
      expect(mct.testsForWeek(own.id)).toBeNull()
    } finally {
      fetchMock.mockRestore()
      setSecret('secret.marketKey', null)
    }
  })

  it('skips damaged tests in a shared week, and numbers a name you already have', () => {
    const course = svc.createCourse({ name: 'Shared into', level: '' })
    store.insertTest(course.id, defaultCourseTestSetup(), [mcq('A', 1)])
    const added = mct.addSharedTests(course.id, [
      { name: 'Test 1', written_at: '2026-01-01T00:00:00.000Z', setup: { kinds: ['mcq'], mcqCount: 1, essayCount: 0, difficulty: 'hard' }, questions: [mcq('B', 2)] },
      { name: 'Broken', questions: [{ type: 'mcq', q: 'no options' }] },
      { name: 'Empty', questions: [] },
      'nonsense'
    ])
    expect(added).toBe(1)
    const names = store.listTests(course.id).map((t) => t.name)
    expect(names.sort()).toEqual(['Test 1', 'Test 1 (2)'])
    expect(mct.addSharedTests(course.id, undefined)).toBe(0)
  })
})
