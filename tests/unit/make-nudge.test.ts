import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let dir = ''
let closeDb: (() => void) | undefined

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-nudge-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const request = (o: Record<string, unknown>) => ({
  id: 'r1',
  kind: 'week',
  courseId: null,
  course: 'Thermodynamics',
  module: '',
  level: '',
  number: 2,
  label: 'Week 2',
  status: 'open',
  weekId: null,
  doneBy: [],
  weekAuthor: null,
  votes: 1,
  voted: false,
  mine: false,
  createdBy: 'pia',
  createdAt: '2026-11-01T00:00:00Z',
  files: [],
  plan: null,
  ready: true,
  toWrite: null,
  inProgress: false,
  yours: false,
  canRemove: false,
  ...o
})

describe('the suggestion to make a week near the end of your limit', () => {
  it('suggests the most wanted week of your course only near the reset, with little used, once a day', async () => {
    const { makeNudgeDue } = await import('../../src/main/services/makeNudge')
    const { setUsage } = await import('../../src/main/usage')
    const repo = await import('../../src/main/db/repo')
    const { setSecret } = await import('../../src/main/secrets')
    const svc = await import('../../src/main/services/course')
    svc.createCourse({ name: 'Thermodynamics', level: '' })
    repo.setSetting('market.url', 'https://market.test')
    setSecret('secret.marketKey', 'swm_test')
    let requests = [
      request({ id: 'other-course', course: 'Ancient History', votes: 9 }),
      request({ id: 'no-slides', ready: false, votes: 8 }),
      request({ id: 'being-made', inProgress: true, votes: 7 }),
      request({ id: 'less-wanted', votes: 2 }),
      request({ id: 'most-wanted', label: 'Week 3', number: 3, votes: 5 })
    ]
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/api/requests')) return new Response(JSON.stringify({ requests }), { status: 200, headers: { 'content-type': 'application/json' } })
      throw new Error(`unexpected ${url}`)
    })
    const now = Date.now()
    const window = (minsLeft: number, used: number) =>
      setUsage({ fiveHour: { utilization: used, resetsAt: Math.floor((now + minsLeft * 60_000) / 1000), status: 'allowed' }, sevenDay: null, status: 'allowed', updatedAt: new Date(now).toISOString() })
    try {
      // Two hours left: too early.
      window(120, 0.2)
      expect(await makeNudgeDue(now)).toBeNull()
      // Near the end, but most of it used.
      window(30, 0.8)
      expect(await makeNudgeDue(now)).toBeNull()
      // Near the end with little used: the most wanted week of your course that can be made.
      window(30, 0.2)
      const n = await makeNudgeDue(now)
      expect(n?.request.id).toBe('most-wanted')
      expect(n?.used).toBe(0.2)
      // Once: not again this window, or today.
      expect(await makeNudgeDue(now)).toBeNull()
      window(20, 0.1)
      expect(await makeNudgeDue(now)).toBeNull()

      // Tomorrow, turned off: nothing.
      const tomorrow = now + 26 * 3_600_000
      const later = (minsLeft: number) =>
        setUsage({ fiveHour: { utilization: 0.1, resetsAt: Math.floor((tomorrow + minsLeft * 60_000) / 1000), status: 'allowed' }, sevenDay: null, status: 'allowed', updatedAt: new Date(tomorrow).toISOString() })
      later(30)
      repo.setSetting('market.makeNudge', false)
      expect(await makeNudgeDue(tomorrow)).toBeNull()
      repo.setSetting('market.makeNudge', true)
      // Nothing of yours to make: nothing (and it isn't used up for the day).
      requests = [request({ id: 'other', course: 'Ancient History' })]
      expect(await makeNudgeDue(tomorrow)).toBeNull()
      requests = [request({ id: 'tomorrows' })]
      expect((await makeNudgeDue(tomorrow))?.request.id).toBe('tomorrows')
    } finally {
      fetchMock.mockRestore()
      setSecret('secret.marketKey', null)
    }
  })
})
