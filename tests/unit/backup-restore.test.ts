import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'

let dir: string
let db: typeof import('../../src/main/db')
let backup: typeof import('../../src/main/backup')
let paths: typeof import('../../src/main/paths')['paths']

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-backup-'))
  process.env.STUDYWISE_DATA_DIR = dir
  paths = (await import('../../src/main/paths')).paths
  db = await import('../../src/main/db')
  db.openDb(paths.db)
  backup = await import('../../src/main/backup')
})
afterAll(() => {
  db.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

describe('backing up and restoring the library', () => {
  it('brings pasted images back', async () => {
    mkdirSync(paths.attachments, { recursive: true })
    writeFileSync(join(paths.attachments, 'pic.png'), 'picture')
    const file = join(dir, 'backup.zip')
    await backup.backupLibrary(file)
    const zip = await JSZip.loadAsync(readFileSync(file))
    expect(Object.keys(zip.files)).toContain('attachments/pic.png')
    rmSync(join(paths.attachments, 'pic.png'))
    await backup.restoreLibrary(file)
    expect(readFileSync(join(paths.attachments, 'pic.png'), 'utf8')).toBe('picture')
  })

  it('restores the images in a backup made on Windows (attachments\\name inside the zip)', async () => {
    const snap = join(dir, 'snap.db')
    await db.getDb().backup(snap)
    const zip = new JSZip()
    zip.file('studywise.db', readFileSync(snap))
    zip.file('attachments\\from-windows.png', 'windows picture')
    const file = join(dir, 'windows-backup.zip')
    writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
    await backup.restoreLibrary(file)
    expect(existsSync(join(paths.attachments, 'from-windows.png'))).toBe(true)
    expect(readFileSync(join(paths.attachments, 'from-windows.png'), 'utf8')).toBe('windows picture')
  })
})
