import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { clampMinutes, stepDownFrom } from '@shared/course'

let dir: string
let svc: typeof import('../../src/main/services/course')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-stepdown-'))
  process.env.STUDYWISE_DATA_DIR = dir
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  svc = await import('../../src/main/services/course')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

/** A job context that keeps what it was told (meta), to see where the notes came from. */
const ctx = () => {
  const metas: Record<string, unknown>[] = []
  return { metas, signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: (m: Record<string, unknown>) => void metas.push(m) }
}
const cutFrom = (c: ReturnType<typeof ctx>) => c.metas.find((m) => 'cutFrom' in m)?.cutFrom ?? null

describe('levels of coverage', () => {
  it('steps down only to less coverage, from the nearest fuller level written', () => {
    expect(stepDownFrom('quick', ['standard', 'deep'])).toBe('standard')
    expect(stepDownFrom('quick', ['deep'])).toBe('deep')
    expect(stepDownFrom('standard', ['deep'])).toBe('deep')
    expect(stepDownFrom('standard', ['quick'])).toBeNull()
    expect(stepDownFrom('deep', ['standard'])).toBeNull()
    expect(stepDownFrom('quick', ['simple'])).toBeNull()
    expect(stepDownFrom('simple', ['deep'])).toBeNull()
  })

  it('keeps quick revision times sensible', () => {
    expect(clampMinutes('8')).toBe(8)
    expect(clampMinutes(0)).toBeUndefined()
    expect(clampMinutes('')).toBeUndefined()
    expect(clampMinutes(500)).toBe(60)
  })

  it('asks for the time typed for quick revision, and leaves the usual rules alone otherwise', () => {
    expect(svc.levelInstructions('quick', 'usual', true, 12)).toMatch(/about 12 minutes for this whole topic/)
    expect(svc.levelInstructions('quick')).toMatch(/roughly 5 minutes/)
    expect(svc.levelInstructions('quick')).not.toMatch(/TIME:/)
    expect(svc.levelInstructions('deep', 'usual', true, 12)).not.toMatch(/TIME:/)
  })

  it('cuts a lower level down from notes already written instead of the files (mock AI)', async () => {
    const course = svc.createCourse({ name: 'Optics steps', level: 'first-year' })
    const w = svc.addWeek(course.id)
    await svc.addFiles(w.id, [resolve('tests/fixtures/photoelectric-lecture.pdf')])
    await svc.planWeek(w.id, ctx())
    const [t, t2] = svc.listTopics(course.id)

    // In-depth from the files.
    const deep = ctx()
    await svc.writeTopic(t.id, deep, '', ['deep'])
    expect(cutFrom(deep)).toBeNull()

    // Standard, then quick: each from the nearest fuller level, and quick keeps its time.
    const std = ctx()
    await svc.writeTopic(t.id, std, '', ['standard'])
    expect(cutFrom(std)).toBe('deep')
    const quick = ctx()
    await svc.writeTopic(t.id, quick, '', ['quick'], false, 7)
    expect(cutFrom(quick)).toBe('standard')
    const topic = svc.getTopic(t.id)
    expect(topic.levels).toEqual(expect.arrayContaining(['standard', 'quick', 'deep']))
    expect(topic.level).toBe('quick')
    expect(topic.content?.minutes).toBe(7)

    // Ticked together: in-depth is written from the files first, quick is cut down from it; quick is still the one shown.
    if (t2) {
      const both = ctx()
      await svc.writeTopic(t2.id, both, '', ['quick', 'deep'])
      expect(both.metas.filter((m) => 'cutFrom' in m).map((m) => m.cutFrom)).toEqual(['deep'])
      expect(svc.getTopic(t2.id)).toMatchObject({ level: 'quick' })
    }
  }, 60_000)
})
