// Flashcard settings that sync between devices: which scheduler you use, where
// you got to in "Review all cards", the cards you cleared from "Cards you got
// wrong", and Home's Continue. Without them, the same reviews read differently
// on the phone and the computer.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, closeDb, getDb } from '../../src/main/db'
import * as repo from '../../src/main/db/repo'
import { applyChanges, changesSince, deviceId, type SqlDb } from '../../src/main/sync/engine'

let dir: string
const db = () => getDb() as unknown as SqlDb
const rows = (key: string) => getDb().prepare('SELECT item, value FROM synced_settings WHERE key = ? ORDER BY item').all(key)
const logged = (key: string) => (getDb().prepare("SELECT COUNT(*) n FROM sync_log WHERE tbl = 'synced_settings' AND pk LIKE ?").get(`${key}\x1f%`) as { n: number }).n

describe('flashcard settings that sync', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-synced-review-'))
    openDb(join(dir, 't.db'))
  })
  afterAll(() => {
    closeDb()
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps the scheduler as one synced row, and settings.all still shows it', () => {
    repo.setSetting('review.scheduler', 'adaptive')
    expect(rows('review.scheduler')).toEqual([{ item: '', value: '"adaptive"' }])
    expect(logged('review.scheduler')).toBe(1)
    expect(repo.getSetting('review.scheduler', 'studysmarter')).toBe('adaptive')
    expect(repo.allSettings()['review.scheduler']).toBe('adaptive')
    repo.setSetting('review.fsrsRetention', 0.85)
    expect(repo.allSettings()['review.fsrsRetention']).toBe(0.85)
  })

  it('moves a value saved the old way (on this device only) over to the synced one', () => {
    getDb().prepare("DELETE FROM synced_settings WHERE key = 'review.scheduler'").run()
    getDb().prepare("INSERT INTO settings (key, value) VALUES ('review.scheduler', '\"fsrs\"')").run()
    expect(repo.allSettings()['review.scheduler']).toBe('fsrs')
    expect(getDb().prepare("SELECT COUNT(*) n FROM settings WHERE key = 'review.scheduler'").get()).toEqual({ n: 0 })
    expect(rows('review.scheduler')).toEqual([{ item: '', value: '"fsrs"' }])
  })

  it('forgets a value set to null (a finished session on Home)', () => {
    const session = { route: { name: 'flashcards', deckId: 'd1', mode: 'due' }, title: 'Biology', at: '2026-12-05T09:00:00.000Z' }
    repo.setSetting('ui.lastSession', session)
    expect(repo.allSettings()['ui.lastSession']).toEqual(session)
    repo.setSetting('ui.lastSession', null)
    expect(rows('ui.lastSession')).toEqual([])
    expect('ui.lastSession' in repo.allSettings()).toBe(false)
  })

  it('keeps each deck’s review-all run, and each cleared wrong card, as its own row', () => {
    repo.setSetting('review.allProgress', { d1: { order: ['a', 'b'], done: ['a'] }, d2: { order: ['c'], done: [] } })
    expect(rows('review.allProgress').map((r) => (r as { item: string }).item)).toEqual(['d1', 'd2'])
    repo.setSetting('review.wrongCleared', { c1: '2026-12-05T09:00:00.000Z' })
    expect(repo.allSettings()['review.wrongCleared']).toEqual({ c1: '2026-12-05T09:00:00.000Z' })
  })

  it('takes another device’s scheduler when it changed it later', () => {
    repo.setSetting('review.scheduler', 'studysmarter')
    const mine = changesSince(db(), 0, { onlyOrigin: deviceId(db()) }).changes.find((c) => c.tbl === 'synced_settings' && c.pk === 'review.scheduler\x1f')!
    const later = { ...mine, at: new Date(Date.parse(mine.at) + 60_000).toISOString(), origin: 'phone', row: { key: 'review.scheduler', item: '', value: '"fsrs"' } }
    applyChanges(db(), [later])
    expect(repo.getSetting('review.scheduler', 'studysmarter')).toBe('fsrs')
  })
})
