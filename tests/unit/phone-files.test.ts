// Files a phone sends to the computer, and what a phone's request may open.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PHONE_FILE_EXT } from '@shared/mobile'

let dir: string
const before = process.env.TMPDIR
let m: typeof import('../../src/main/sync/phoneFiles')
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-phonefiles-'))
  process.env.TMPDIR = dir
  process.env.STUDYWISE_DATA_DIR = dir
  m = await import('../../src/main/sync/phoneFiles')
})
afterAll(() => {
  process.env.TMPDIR = before
  if (before === undefined) delete process.env.TMPDIR
  rmSync(dir, { recursive: true, force: true })
})

describe('files from the phone', () => {
  it('saves a file under its own name, and lets requests use it', () => {
    const p = m.saveUpload('Week 1.pdf', new TextEncoder().encode('PDF'))
    expect(p.endsWith('Week 1.pdf')).toBe(true)
    expect(readFileSync(p, 'utf8')).toBe('PDF')
    expect(m.refuseFiles('courses.addFiles', { weekId: 'w', files: [p] })).toBeNull()
    expect(m.refuseFiles('gen.cards', { sources: { files: [p] } })).toBeNull()
  })

  it('keeps names inside the folder and refuses other kinds of file', () => {
    expect(m.phoneMayUse(m.saveUpload('../../../evil.md', new Uint8Array([1])))).toBe(true)
    expect(() => m.saveUpload('run.exe', new Uint8Array([1]))).toThrow(/can’t be used/)
    expect(() => m.saveUpload('..', new Uint8Array([1]))).toThrow()
  })

  it('won’t open any other file on the computer', () => {
    const secret = join(dir, 'secret.txt')
    writeFileSync(secret, 'x')
    for (const input of [{ files: [secret] }, { file: secret }, { sources: { files: [secret] } }]) expect(m.refuseFiles('courses.addWeek', input)).toMatch(/Pick it again/)
    const up = m.saveUpload('a.md', new Uint8Array([1]))
    expect(m.phoneMayUse(join(up, '..', '..', '..', 'secret.txt'))).toBe(false)
    // Not through a link either.
    const link = join(dir, 'studywise-phone', 'link.txt')
    symlinkSync(secret, link)
    expect(m.phoneMayUse(link)).toBe(false)
    // A week downloaded from the marketplace is fine.
    mkdirSync(join(dir, 'studywise-market'), { recursive: true })
    const week = join(dir, 'studywise-market', 'w.studyweek')
    writeFileSync(week, 'z')
    expect(m.refuseFiles('courses.importWeek', { file: week, courseId: null })).toBeNull()
  })

  it('asks for a file rather than opening a window on the computer', () => {
    for (const ch of ['io.importDeck', 'io.importNotes', 'courses.previewWeek']) expect(m.refuseFiles(ch, undefined)).toBe('Pick a file first.')
    expect(m.refuseFiles('courses.addWeek', { courseId: 'c', files: [] })).toBeNull()
    // Example files for a test carry their text, not a path.
    expect(m.refuseFiles('courses.planCourseTest', { setup: { exampleFiles: [{ name: 'a.md', text: 'x' }] } })).toBeNull()
  })

  it('takes the same files as the computer', async () => {
    const { COURSE_SOURCE_EXT } = await import('../../src/main/services/course')
    expect([...PHONE_FILE_EXT.course].sort()).toEqual([...COURSE_SOURCE_EXT].sort())
    const { SUPPORTED_SOURCE_EXT } = await import('../../src/main/files')
    expect([...PHONE_FILE_EXT.sources]).toEqual(SUPPORTED_SOURCE_EXT)
  })
})
