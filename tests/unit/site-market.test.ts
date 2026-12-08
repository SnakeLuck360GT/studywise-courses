// The website's marketplace: a downloaded week is held in memory (there's no
// disk) and comes into the library without its slides and files.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let dir: string
let closeDb: (() => void) | undefined
let svc: typeof import('../../src/main/services/course')
let share: typeof import('../../src/main/services/weekShare')

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-site-market-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
  share = await import('../../src/main/services/weekShare')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

const ctx = () => ({ signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} })

describe('a marketplace week on the website', () => {
  it('imports from memory, with its topics and cards but not its files', async () => {
    const src = svc.createCourse({ name: 'Quantum', level: 'first-year physics' })
    const w = svc.addWeek(src.id, 'Week 1')
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    await svc.writeTopic(svc.listTopics(src.id)[0].id, ctx())
    const { bytes } = await share.weekZip(w.id)

    share.noFilesOnDisk()
    expect(share.weekFilesOnDisk()).toBe(false)
    const name = share.holdWeek(new Uint8Array(bytes))
    expect((await share.previewWeek(name)).files).toEqual(['photoelectric-lecture.pdf'])
    const r = await share.importWeek(name, { newCourse: true })
    share.dropHeldWeek(name)

    const topics = svc.listTopics(r.courseId)
    expect(topics).toHaveLength(svc.listTopics(src.id).length)
    expect(topics[0].status).toBe('ready')
    expect(r.cards).toBeGreaterThan(0)
    expect(svc.listFiles(r.courseId)).toEqual([])
    // Gone once dropped.
    await expect(share.previewWeek(name)).rejects.toThrow()

    // Into a week you have (with its own copy of the slides): nothing about its files changes.
    const into = await share.importWeek(share.holdWeek(new Uint8Array(bytes)), { weekId: w.id })
    expect(into.weekId).toBe(w.id)
    expect(svc.listFiles(src.id).map((f) => f.name)).toEqual(['photoelectric-lecture.pdf'])
  })
})
