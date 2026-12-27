import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { encode } from 'uqr'
import { migrate } from '../../src/main/db/migrations'
import { applyChanges, changesSince, ensureBackfill, type SqlDb } from '../../src/main/sync/engine'
import { parsePage, worksheetAppLink, worksheetFromLink, worksheetLink, worksheetParts, weekWorksheetSetup, worksheetTopics } from '../../src/shared/worksheet'

let dir: string
let db: typeof import('../../src/main/db')
let ws: typeof import('../../src/main/services/worksheets')
let courseId: string

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const T = '2026-01-01T00:00:00.000Z'
const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })
const page = (data = PNG) => ({ name: 'page.png', data })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-worksheets-'))
  process.env.STUDYWISE_DATA_DIR = dir
  db = await import('../../src/main/db')
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  ws = await import('../../src/main/services/worksheets')
  const svc = await import('../../src/main/services/course')
  courseId = svc.createCourse({ name: 'Optics', level: 'first-year' }).id
  const w = svc.addWeek(courseId, 'Week 1')
  const topic = db.getDb().prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'planned', ?)")
  ;['Photons', 'The work function'].forEach((title, i) => topic.run(`t${i}`, courseId, w.id, `w1t${i}`, i, JSON.stringify({ id: `w1t${i}`, title, goal: title, sections: ['A'], needs: [], sources: [] }), T))
})
afterAll(() => {
  db?.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

describe('links', () => {
  it('opens a worksheet from the website link and the app link, and nothing else', () => {
    const id = '3f0c5a1e-1111-4222-8333-444455556666'
    expect(worksheetFromLink(worksheetLink(id))).toBe(id)
    expect(worksheetFromLink(worksheetAppLink(id))).toBe(id)
    expect(worksheetFromLink('https://studywise.davidxie.dev/')).toBeNull()
    expect(worksheetFromLink('studywise://worksheet/..%2F..')).toBeNull()
    expect(worksheetFromLink('not a link')).toBeNull()
    expect(encode(worksheetLink(id)).data.length).toBeGreaterThan(20)
  })
  it('takes pictures and PDFs only, however big', () => {
    expect(parsePage(PNG)?.mime).toBe('image/png')
    expect(parsePage(`data:application/pdf;base64,${'A'.repeat(16_000_000)}`)?.mime).toBe('application/pdf')
    expect(parsePage('data:text/html;base64,AAAA')).toBeNull()
    expect(parsePage('data:image/svg+xml;base64,AAAA')).toBeNull()
  })
})

describe('what a worksheet asks about', () => {
  const needs = new Map(Array.from({ length: 13 }, (_, i) => [`t${i}`, 1.2] as [string, number]))
  it('is spread over the course while nothing is known, and different next time', () => {
    const first = worksheetTopics(3, needs)
    expect(first).toEqual(['t0', 't6', 't12'])
    const next = worksheetTopics(3, needs, first)
    expect(next.some((t) => first.includes(t))).toBe(false)
  })
  it('leans on weak topics, and goes round again when there are more questions than topics', () => {
    expect(worksheetTopics(2, new Map(needs).set('t4', 1.9).set('t5', 1.8))).toEqual(['t4', 't5'])
    expect(worksheetTopics(4, new Map([['a', 1], ['b', 1]]))).toEqual(['a', 'a', 'b', 'b'])
    expect(worksheetTopics(3, new Map())).toEqual([])
    // Enough to go round: even a topic you know well gets one.
    expect(worksheetTopics(3, new Map([['weak', 1.9], ['known', 0.2]]))).toEqual(['weak', 'weak', 'known'])
  })
})

describe('a long worksheet', () => {
  it('is written in even parts of at most five, in order', () => {
    const plan = (n: number) => Array.from({ length: n }, (_, i) => `q${i}`)
    expect(worksheetParts(plan(3))).toEqual([plan(3)])
    for (const n of [5, 6, 11, 16, 20]) {
      const parts = worksheetParts(plan(n))
      expect(parts.flat()).toEqual(plan(n))
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(5)
    }
    expect(worksheetParts(plan(16)).map((p) => p.length)).toEqual([4, 4, 4, 4])
  })
  it('comes out as one, named after its week', async () => {
    const weekId = (db.getDb().prepare('SELECT week_id FROM topics LIMIT 1').get() as { week_id: string }).week_id
    const r = await ws.writeWorksheet(courseId, { weekIds: [weekId], count: 12 }, ctx(), 'this-mac')
    const w = ws.getWorksheet(r.worksheetId)
    expect(w.questions).toHaveLength(12)
    expect(w.name).toBe('Week 1 worksheet')
    ws.deleteWorksheet(w.id)
  })
})

describe('worksheets', () => {
  let id: string
  it('are written from the course’s topics', async () => {
    const r = await ws.writeWorksheet(courseId, { count: 4 }, ctx(), 'this-mac')
    id = r.worksheetId
    const w = ws.getWorksheet(id)
    expect(w.questions).toHaveLength(4)
    expect(new Set(w.questions.map((q) => q.topic))).toEqual(new Set(['Photons', 'The work function']))
    expect(ws.listWorksheets(courseId)).toMatchObject([{ id, questions: 4, marks: 12, goes: 0, last: null, waiting: false }])
  })
  it('refuse an empty hand-in or something that isn’t a page', () => {
    expect(() => ws.handIn(id, { pages: [] })).toThrow(/Add a photo/)
    expect(() => ws.handIn(id, { pages: [page('data:text/html;base64,AAAA')] })).toThrow(/isn’t a photo/)
    expect(ws.getWorksheet(id).submissions).toHaveLength(0)
  })
  it('are marked from photos, count on the topic map, and can be corrected', async () => {
    const s = ws.handIn(id, { pages: [page(), page()], note: ' ran out of time ' })
    expect(s).toMatchObject({ pages: 2, here: 2, note: 'ran out of time', result: null })
    expect(ws.waitingSubmissions('this-mac')).toEqual([s.id])
    // Another computer with the same library leaves it alone.
    expect(ws.waitingSubmissions('other-pc')).toEqual([])
    expect(await ws.markSubmission(s.id, ctx())).toEqual({ score: 8, total: 12 })
    expect(ws.waitingSubmissions('this-mac')).toEqual([])
    expect(ws.worksheetEvidence(courseId)).toHaveLength(4)
    const fixed = ws.setWorksheetMark(s.id, 0, [0, 1, 2, 2, 9])
    expect(fixed.result).toMatchObject({ score: 9, total: 12 })
    expect(fixed.result!.marks[0].got).toEqual([0, 1, 2])
    // A question left blank scores nothing, but isn't held against its topic.
    const d = db.getDb()
    const kept = (d.prepare('SELECT result FROM worksheet_submissions WHERE id = ?').get(s.id) as { result: string }).result
    const blank = JSON.parse(kept) as { marks: { got: number[]; read: string }[] }
    Object.assign(blank.marks[1], { got: [], read: '' })
    d.prepare('UPDATE worksheet_submissions SET result = ? WHERE id = ?').run(JSON.stringify(blank), s.id)
    expect(ws.worksheetEvidence(courseId)).toHaveLength(3)
    d.prepare('UPDATE worksheet_submissions SET result = ? WHERE id = ?').run(kept, s.id)
  })
  it('keep the reason when marking fails, and aren’t retried by themselves', async () => {
    const s = ws.handIn(id, { pages: [page()] })
    const stop = new AbortController()
    stop.abort()
    await expect(ws.markSubmission(s.id, { ...ctx(), signal: stop.signal })).rejects.toThrow()
    expect(ws.getWorksheet(id).submissions.find((x) => x.id === s.id)).toMatchObject({ result: null, error: 'Marking was stopped.' })
    expect(ws.waitingSubmissions('this-mac')).toEqual([])
    ws.deleteSubmission(s.id)
  })
  it('handed in on a phone, wait until every page has synced', () => {
    const phone = new Database(':memory:')
    phone.pragma('foreign_keys = ON')
    migrate(phone)
    const [desk, ph] = [db.getDb() as unknown as SqlDb, phone as unknown as SqlDb]
    ensureBackfill(desk)
    let since = 0
    for (;;) {
      const r = changesSince(desk, since, { limit: 500 })
      applyChanges(ph, r.changes)
      since = r.next
      if (!r.more) break
    }
    expect(phone.prepare('SELECT id FROM worksheets').all()).toEqual([{ id }])
    phone.prepare("INSERT INTO worksheet_submissions (id, worksheet_id, note, pages, created_at) VALUES ('s-phone', ?, '', 2, ?)").run(id, T)
    const ins = phone.prepare("INSERT INTO worksheet_pages (id, submission_id, position, name, data) VALUES (?, 's-phone', ?, 'p', ?)")
    ins.run('p1', 0, PNG)
    ins.run('p2', 1, PNG)
    const up = changesSince(ph, 0, { limit: 5000 }).changes.filter((c) => JSON.stringify(c).includes('s-phone'))
    expect(up).toHaveLength(3)
    applyChanges(desk, up.slice(0, 2))
    expect(ws.waitingSubmissions('this-mac')).toEqual([])
    applyChanges(desk, up.slice(2))
    expect(ws.waitingSubmissions('this-mac')).toEqual(['s-phone'])
    phone.close()
  })
  it('can be for a whole week, with a question on every topic', async () => {
    const meta: Record<string, unknown>[] = []
    const weekId = (db.getDb().prepare('SELECT week_id FROM topics LIMIT 1').get() as { week_id: string }).week_id
    const r = await ws.writeWorksheet(courseId, weekWorksheetSetup(weekId, 2), { ...ctx(), meta: (m: Record<string, unknown>) => void meta.push(m) }, 'this-mac')
    expect(new Set(ws.getWorksheet(r.worksheetId).questions.map((q) => q.topic))).toEqual(new Set(['Photons', 'The work function']))
    expect(ws.listWorksheets(courseId).find((w) => w.id === r.worksheetId)?.weekIds).toEqual([weekId])
    expect(meta).toContainEqual({ courseId, weekId })
    // A week that's gone doesn't turn into a worksheet on the whole course.
    await expect(ws.writeWorksheet(courseId, { weekIds: ['gone'] }, ctx(), 'this-mac')).rejects.toThrow(/isn’t in the course/)
    ws.deleteWorksheet(r.worksheetId)
  })
  it('take their goes and photos with them when deleted', () => {
    ws.deleteWorksheet(id)
    for (const t of ['worksheets', 'worksheet_submissions', 'worksheet_pages']) expect(db.getDb().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 })
  })
})

describe('a past paper as a PDF', () => {
  it('becomes pictures of its first pages', async () => {
    const { pdfPages } = await import('../../src/main/services/examples')
    const pdf = `data:application/pdf;base64,${readFileSync('tests/fixtures/photoelectric-lecture.pdf').toString('base64')}`
    const r = await pdfPages(pdf, 2)
    expect(r.total).toBe(12)
    expect(r.pages).toHaveLength(2)
    expect(parsePage(r.pages[0])?.mime).toBe('image/png')
    await expect(pdfPages(PNG, 2)).rejects.toThrow(/isn’t a PDF/)
  })
})

describe('the meters', () => {
  it('cover courses with an exam to come, and move when a topic is learnt', async () => {
    const { cookedMeters } = await import('../../src/main/services/cooked')
    const { setExamDate } = await import('../../src/main/services/course')
    const now = new Date()
    expect(cookedMeters(undefined, now)).toEqual([])
    setExamDate(courseId, new Date(now.getTime() + 7 * 86_400_000).toLocaleDateString('en-CA'))
    const [m] = cookedMeters(undefined, now)
    expect(m).toMatchObject({ courseId, days: 7, learnDays: 3, target: 70, topics: 2, left: 2, perDay: 1, now: 20 })
    setExamDate(courseId, '2020-01-01')
    expect(cookedMeters(undefined, now)).toEqual([])
  })
})
