// Row-level sync between two copies of the library (desktop and phone).
//
// Triggers (see @shared/syncTables) record every local write in sync_log with a
// sequence number, a timestamp and the device it came from. Syncing is then:
//   push: send my rows changed since the peer last saw my log (only ones I made)
//   pull: get the peer's rows changed since I last saw its log
// and when both sides changed the same row, the change made by the device that
// was more up to date wins, then the later one (see wins()).
//
// Only plain SQL goes through here, so the same code runs on better-sqlite3
// (desktop) and sql.js (phone).

import { SYNC_TABLES, KEY_SEP, syncTable, type SyncTable } from '@shared/syncTables'
import { PROGRESS_TABLES, progressFrom } from '@shared/progressMerge'

export interface SqlStatement {
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint }
}
export interface SqlDb {
  prepare(sql: string): SqlStatement
  exec(sql: string): unknown
  transaction<F extends (...args: never[]) => unknown>(fn: F): F
}

export interface Change {
  tbl: string
  pk: string
  at: string
  origin: string
  /** How up to date the device that made it was (see logRow in @shared/syncTables): empty or absent from versions before migration 27. */
  seen?: string
  deleted: boolean
  /** The row as it is now (absent when deleted). */
  row?: Record<string, unknown>
}

export interface ChangePage {
  changes: Change[]
  /** Pass back as `since` to get the next page. */
  next: number
  more: boolean
}

const EPOCH = '1970-01-01T00:00:00.000Z'

export function meta(db: SqlDb, key: string): string | undefined {
  return (db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value
}
export function setMeta(db: SqlDb, key: string, value: string): void {
  db.prepare('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)').run(key, value)
}

export const deviceId = (db: SqlDb): string => meta(db, 'device_id')!

export function maxSeq(db: SqlDb): number {
  return (db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM sync_log').get() as { n: number }).n
}

const columnsCache = new WeakMap<SqlDb, Map<string, string[]>>()
function columns(db: SqlDb, table: string): string[] {
  let m = columnsCache.get(db)
  if (!m) columnsCache.set(db, (m = new Map()))
  let cols = m.get(table)
  if (!cols) {
    cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
    m.set(table, cols)
  }
  return cols
}

const where = (t: SyncTable) => t.pk.map((c) => `${c} = ?`).join(' AND ')
const keyParts = (pk: string) => pk.split(KEY_SEP)
const keyOf = (t: SyncTable, row: Record<string, unknown>) => t.pk.map((c) => String(row[c] ?? '')).join(KEY_SEP)

/**
 * Rows that existed before syncing was added have no log entry. Give each one,
 * once, so the first sync sends the whole library. They get an old timestamp:
 * any real change on the other device beats them.
 */
export function ensureBackfill(db: SqlDb): number {
  if (meta(db, 'backfilled') === '1') return 0
  let n = 0
  db.transaction(() => {
    const device = deviceId(db)
    let seq = maxSeq(db)
    const ins = db.prepare('INSERT OR IGNORE INTO sync_log (tbl, pk, seq, at, deleted, origin) VALUES (?, ?, ?, ?, 0, ?)')
    for (const t of SYNC_TABLES) {
      const rows = db.prepare(`SELECT ${t.pk.join(', ')} FROM ${t.name}`).all() as Record<string, unknown>[]
      for (const r of rows) n += ins.run(t.name, keyOf(t, r), ++seq, EPOCH, device).changes
    }
    setMeta(db, 'backfilled', '1')
  })()
  return n
}

/**
 * Changes after `since` in my log, oldest first. `onlyOrigin` keeps just the
 * changes that device made; `skipOrigin` leaves out the ones it made (so a peer
 * isn't sent its own changes back). Rows that are gone are sent as deletions.
 */
export function changesSince(db: SqlDb, since: number, opts: { onlyOrigin?: string; skipOrigin?: string; limit?: number } = {}): ChangePage {
  const limit = opts.limit ?? 400
  const log = db.prepare('SELECT tbl, pk, seq, at, deleted, origin, seen FROM sync_log WHERE seq > ? ORDER BY seq LIMIT ?').all(since, limit + 1) as {
    tbl: string
    pk: string
    seq: number
    at: string
    deleted: number
    origin: string
    seen: string
  }[]
  const more = log.length > limit
  const page = log.slice(0, limit)
  const changes: Change[] = []
  for (const l of page) {
    if (opts.onlyOrigin && l.origin !== opts.onlyOrigin) continue
    if (opts.skipOrigin && l.origin === opts.skipOrigin) continue
    const t = syncTable(l.tbl)
    if (!t) continue
    let row: Record<string, unknown> | undefined
    if (!l.deleted) {
      row = db.prepare(`SELECT * FROM ${t.name} WHERE ${where(t)}`).get(...keyParts(l.pk)) as Record<string, unknown> | undefined
      if (row && t.localId) delete row[t.localId]
    }
    changes.push({ tbl: l.tbl, pk: l.pk, at: l.at, origin: l.origin, seen: l.seen ?? '', deleted: !row, ...(row ? { row } : {}) })
  }
  return { changes, next: page.length ? page[page.length - 1].seq : since, more }
}

/** A version of a row as the log has it. */
export interface Logged {
  at: string
  origin: string
  deleted: number
  seen?: string
}

/** The device that made `a` had seen `b` (or something newer). */
const saw = (a: { seen?: string }, b: { at: string }): boolean => !!a.seen && a.seen >= b.at

/**
 * True when the incoming change should replace what this device has.
 * studywise-server's cloud (lib/cloud.js) decides the same way.
 *
 * Whole rows go across, and it used to be simply that the later change won.
 * But a device that's been away (a phone, a browser) can write on top of its
 * old copy, say when opening it touches a course, before it has caught up; its
 * change is later, so it wiped out days of newer work done elsewhere. Now each
 * change says how up to date its device was (`seen`):
 *  - both made by the same device: its later one
 *  - its device had seen the version here: it's the newer one, it wins
 *  - the version here was made by a device that had seen it: it loses
 *  - neither had seen the other: the one from the more up-to-date device wins,
 *    then the later one. A version from before `seen` was kept counts as up to
 *    date as its own time.
 * Two versions that don't say (both from older app versions) go by time alone, as before.
 */
export function wins(c: Change, local: Logged | undefined, missing: () => boolean): boolean {
  if (!local) return true
  if (c.at === local.at && c.origin === local.origin) {
    // The version logged here, but the row isn't here: an older sync dropped it
    // (a child applied before its parent arrived), so put it back.
    return !c.deleted && !!c.row && !local.deleted && missing()
  }
  // Both made by one device: its later one.
  if (c.origin === local.origin) return c.at > local.at
  if (saw(c, local)) return true
  if (saw(local, c)) return false
  if (c.seen || local.seen) {
    const knewC = c.seen || c.at
    const knewLocal = local.seen || local.at
    if (knewC !== knewLocal) return knewC > knewLocal
  }
  if (c.at !== local.at) return c.at > local.at
  return c.origin > local.origin
}

/** Up to date with the device synced with as of `since` (see logRow in @shared/syncTables). */
function caughtUp(db: SqlDb, since: string): void {
  if ((meta(db, 'caught_up') ?? '') < since) setMeta(db, 'caught_up', since)
}

/**
 * Applies another device's changes. Each is kept only if it's newer than this
 * device's own change to that row.
 *
 * A sync comes in pages, in the order rows last changed, so a topic can arrive
 * pages before its course (studying touches the course). Foreign keys aren't
 * enforced while a page goes in, so a child waits for its parent instead of
 * being dropped. After the last page (`final`, the default) a row whose parent
 * still isn't here is removed (or its link cleared, for ON DELETE SET NULL).
 */
export interface Applied {
  applied: number
  skipped: number
  /** Rows given back progress the other version lacked: they're changes made here, to send on. */
  merged: number
  /** This device's log position once the changes were in, before those merges were logged. */
  seq: number
}

/** A row that keeps both versions' progress (see @shared/progressMerge): written, and logged, once the changes are in. */
interface Merge {
  t: SyncTable
  pk: string
  cols: Record<string, unknown>
  /** The other version's time: the merged row has seen it. */
  at: string
}

export function applyChanges(db: SqlDb, changes: Change[], opts: { final?: boolean } = {}): Applied {
  const final = opts.final ?? true
  let applied = 0
  let skipped = 0
  if (!changes.length) {
    if (final) finishApply(db)
    return { applied, skipped, merged: 0, seq: maxSeq(db) }
  }
  const merges: Merge[] = []
  // Only changeable outside a transaction; nothing else runs in between (this is synchronous).
  const fkOn = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number } | undefined)?.foreign_keys === 1
  if (fkOn) db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.transaction(() => {
      db.prepare("UPDATE sync_meta SET value = '1' WHERE key = 'applying'").run()
      const getLog = db.prepare('SELECT at, origin, deleted, seen FROM sync_log WHERE tbl = ? AND pk = ?')
      const putLog = db.prepare('INSERT OR REPLACE INTO sync_log (tbl, pk, seq, at, deleted, origin, seen) VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_log), ?, ?, ?, ?)')
      for (const c of changes) {
        const t = syncTable(c.tbl)
        const missing = () => !db.prepare(`SELECT 1 FROM ${t!.name} WHERE ${where(t!)}`).get(...keyParts(c.pk))
        // Where you'd got to is kept from both versions, whichever wins.
        const here = t && c.row && PROGRESS_TABLES.has(t.name) ? (db.prepare(`SELECT * FROM ${t.name} WHERE ${where(t)}`).get(...keyParts(c.pk)) as Record<string, unknown> | undefined) : undefined
        if (!t || !wins(c, getLog.get(c.tbl, c.pk) as Logged | undefined, missing)) {
          if (t && here && c.row) {
            const cols = progressFrom(t.name, here, c.row)
            if (Object.keys(cols).length) merges.push({ t, pk: c.pk, cols, at: c.at })
          }
          skipped++
          continue
        }
        if (here && c.row) {
          const cols = progressFrom(t.name, c.row, here)
          if (Object.keys(cols).length) merges.push({ t, pk: c.pk, cols, at: c.at })
        }
        // A deleted parent's children go after the last page (fixForeignKeys), as ON DELETE would have done.
        if (c.deleted || !c.row) db.prepare(`DELETE FROM ${t.name} WHERE ${where(t)}`).run(...keyParts(c.pk))
        else upsert(db, t, c.row)
        putLog.run(c.tbl, c.pk, c.at, c.deleted || !c.row ? 1 : 0, c.origin, typeof c.seen === 'string' ? c.seen : '')
        applied++
      }
      if (final) fixForeignKeys(db)
      db.prepare("UPDATE sync_meta SET value = '0' WHERE key = 'applying'").run()
    })()
  } finally {
    if (fkOn) db.exec('PRAGMA foreign_keys = ON')
  }
  const seq = maxSeq(db)
  return { applied, skipped, merged: mergeProgress(db, merges), seq }
}

/**
 * Writes the merged progress as a change made here (the triggers log it), so
 * it goes back to the other device too. It has seen the version it took the
 * progress from, so it wins there.
 */
function mergeProgress(db: SqlDb, merges: Merge[]): number {
  if (!merges.length) return 0
  let n = 0
  db.transaction(() => {
    const seen = db.prepare("UPDATE sync_log SET seen = MAX(COALESCE(seen, ''), ?) WHERE tbl = ? AND pk = ?")
    for (const m of merges) {
      const cols = Object.keys(m.cols).filter((c) => columns(db, m.t.name).includes(c))
      if (!cols.length) continue
      const r = db.prepare(`UPDATE ${m.t.name} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${where(m.t)}`).run(...cols.map((c) => toSql(m.cols[c])), ...keyParts(m.pk))
      if (!r.changes) continue
      seen.run(m.at, m.t.name, m.pk)
      n++
    }
  })()
  return n
}

/** After the last page: rows whose parent never came are removed (or their link cleared). */
export function finishApply(db: SqlDb): void {
  db.transaction(() => {
    db.prepare("UPDATE sync_meta SET value = '1' WHERE key = 'applying'").run()
    fixForeignKeys(db)
    db.prepare("UPDATE sync_meta SET value = '0' WHERE key = 'applying'").run()
  })()
}

function upsert(db: SqlDb, t: SyncTable, row: Record<string, unknown>): void {
  const local = columns(db, t.name)
  const cols = local.filter((c) => c !== t.localId && c in row)
  const vals = cols.map((c) => toSql(row[c]))
  if (t.localId) {
    // No unique constraint to upsert on: update in place or insert.
    const exists = db.prepare(`SELECT 1 FROM ${t.name} WHERE ${where(t)}`).get(...t.pk.map((c) => row[c]))
    if (exists) {
      const set = cols.filter((c) => !t.pk.includes(c))
      if (set.length) db.prepare(`UPDATE ${t.name} SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE ${where(t)}`).run(...set.map((c) => toSql(row[c])), ...t.pk.map((c) => row[c]))
    } else db.prepare(`INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals)
    return
  }
  const set = cols.filter((c) => !t.pk.includes(c))
  // ON CONFLICT DO UPDATE, never REPLACE: replacing deletes the row first, which would cascade to its children.
  const sql =
    `INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
    `ON CONFLICT (${t.pk.join(', ')}) DO ${set.length ? `UPDATE SET ${set.map((c) => `${c} = excluded.${c}`).join(', ')}` : 'NOTHING'}`
  db.prepare(sql).run(...vals)
}

const toSql = (v: unknown) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)

function fixForeignKeys(db: SqlDb): void {
  for (let round = 0; round < 8; round++) {
    const bad = db.prepare('PRAGMA foreign_key_check').all() as { table: string; rowid: number; parent: string; fkid: number }[]
    if (!bad.length) return
    for (const b of bad) {
      const fk = (db.prepare(`PRAGMA foreign_key_list(${b.table})`).all() as { id: number; from: string; on_delete: string }[]).filter((f) => f.id === b.fkid)
      if (fk.length === 1 && fk[0].on_delete === 'SET NULL') db.prepare(`UPDATE ${b.table} SET ${fk[0].from} = NULL WHERE rowid = ?`).run(b.rowid)
      else db.prepare(`DELETE FROM ${b.table} WHERE rowid = ?`).run(b.rowid)
    }
  }
}

// ---------------------------------------------------------------------------
// One sync, from the side that starts it (the phone)

export interface SyncTransport {
  /** done: the last page of this push, so the peer can tidy up rows whose parent never came. */
  push(changes: Change[], done?: boolean): Promise<unknown>
  pull(since: number): Promise<ChangePage>
}

/**
 * Bumped when older versions could have lost rows, so each device sends and
 * fetches everything once more (rows already there are skipped, missing ones
 * come back). 1: children applied a page before their parent were dropped.
 */
const RESYNC = 1

export interface SyncResult {
  sent: number
  received: number
}

/**
 * Sends my changes the peer hasn't seen, then applies the peer's changes I haven't seen.
 * relay: also send changes that came here from other devices (a computer linked
 * to another computer passes on its own phones' changes); anything that came
 * from the peer itself is still left out, and an echo of the peer's own row is
 * ignored there because it isn't newer.
 */
export async function syncWith(db: SqlDb, peerId: string, transport: SyncTransport, opts: { relay?: boolean } = {}): Promise<SyncResult> {
  const me = deviceId(db)
  let peer = getPeer(db, peerId) ?? savePeer(db, { id: peerId })
  const resyncKey = `resync:${peerId}`
  if (Number(meta(db, resyncKey) ?? 0) < RESYNC) peer = savePeer(db, { id: peerId, sent_seq: 0, got_seq: 0 })
  let sent = 0
  let received = 0
  for (;;) {
    const page = changesSince(db, peer.sent_seq, opts.relay ? { skipOrigin: peerId } : { onlyOrigin: me })
    // The last page always goes (even empty, after others), so the peer knows the push is complete.
    if (page.changes.length || (!page.more && sent)) await transport.push(page.changes, !page.more)
    sent += page.changes.length
    peer = savePeer(db, { id: peerId, sent_seq: page.next })
    if (!page.more) break
  }
  // Everything the peer had when the pull starts is here once it ends.
  const pulling = new Date().toISOString()
  for (;;) {
    const page = await transport.pull(peer.got_seq)
    received += applyChanges(db, page.changes, { final: !page.more }).applied
    peer = savePeer(db, { id: peerId, got_seq: page.next })
    if (!page.more) break
  }
  caughtUp(db, pulling)
  setMeta(db, resyncKey, String(RESYNC))
  savePeer(db, { id: peerId, last_sync: new Date().toISOString() })
  return { sent, received }
}

// ---------------------------------------------------------------------------
// Syncing through the cloud (studywise-server)

/** The cloud's peer id: every device's changes reach it, and rows it puts back after a restore carry it as their origin. */
export const CLOUD_PEER = 'cloud'

/**
 * One sync with the cloud. Like syncWith with relay (changes that reached this
 * device from a Wi‑Fi peer go up too, so they reach every device), but rows
 * that came down from the cloud aren't sent back up: after each page pulled,
 * if nothing else was written here meanwhile, what it logged counts as sent.
 */
/** `onPage`: rows applied from each page as it comes down, so a big first sync can show itself filling in. */
export async function syncWithCloud(db: SqlDb, transport: SyncTransport, opts: { onPage?: (applied: number) => void } = {}): Promise<SyncResult> {
  let peer = getPeer(db, CLOUD_PEER) ?? savePeer(db, { id: CLOUD_PEER, name: 'Cloud' })
  let sent = 0
  let received = 0
  for (;;) {
    const page = changesSince(db, peer.sent_seq, { skipOrigin: CLOUD_PEER })
    if (page.changes.length || (!page.more && sent)) await transport.push(page.changes, !page.more)
    sent += page.changes.length
    peer = savePeer(db, { id: CLOUD_PEER, sent_seq: page.next })
    if (!page.more) break
  }
  const pulling = new Date().toISOString()
  for (;;) {
    const page = await transport.pull(peer.got_seq)
    const before = maxSeq(db)
    const r = applyChanges(db, page.changes, { final: !page.more })
    const applied = r.applied
    received += applied
    // What it logged counts as sent; progress merged into it after doesn't, so it goes up next time.
    const upToDate = peer.sent_seq >= before
    peer = savePeer(db, { id: CLOUD_PEER, got_seq: page.next, ...(upToDate ? { sent_seq: r.seq } : {}) })
    if (applied) opts.onPage?.(applied)
    if (!page.more) break
  }
  caughtUp(db, pulling)
  savePeer(db, { id: CLOUD_PEER, last_sync: new Date().toISOString() })
  return { sent, received }
}

// ---------------------------------------------------------------------------
// Peers

export interface Peer {
  id: string
  name: string
  token_hash: string | null
  address: string | null
  /** My log position the peer has been sent. */
  sent_seq: number
  /** The peer's log position I've received. */
  got_seq: number
  last_sync: string | null
  created_at: string
}

export function listPeers(db: SqlDb): Peer[] {
  return db.prepare('SELECT * FROM sync_peers ORDER BY created_at').all() as Peer[]
}
export function getPeer(db: SqlDb, id: string): Peer | undefined {
  return db.prepare('SELECT * FROM sync_peers WHERE id = ?').get(id) as Peer | undefined
}
export function savePeer(db: SqlDb, p: Partial<Peer> & { id: string }): Peer {
  const cur = getPeer(db, p.id)
  const next: Peer = { name: 'Device', token_hash: null, address: null, sent_seq: 0, got_seq: 0, last_sync: null, created_at: new Date().toISOString(), ...cur, ...p }
  db.prepare(
    'INSERT OR REPLACE INTO sync_peers (id, name, token_hash, address, sent_seq, got_seq, last_sync, created_at) VALUES (@id, @name, @token_hash, @address, @sent_seq, @got_seq, @last_sync, @created_at)'
  ).run(next)
  return next
}
export function removePeer(db: SqlDb, id: string): void {
  db.prepare('DELETE FROM sync_peers WHERE id = ?').run(id)
}
