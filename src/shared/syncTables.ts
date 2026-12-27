// Which tables sync between the desktop app and the phone app, and how each
// row is identified. Everything else (settings, prompts, AI logs, caches) stays
// on the device it was made on.
//
// Every write to a synced table is recorded in sync_log by a trigger, so no
// other code has to know about syncing. A row's key is its primary-key columns
// joined with \x1f.

export interface SyncTable {
  name: string
  /** Columns that identify a row on every device. */
  pk: string[]
  /** Append-only tables whose own id is a local counter (it isn't copied). */
  localId?: string
  /** The migration that added the table, for tables added after syncing started (migration 6). */
  since?: number
}

export const SYNC_TABLES: SyncTable[] = [
  { name: 'folders', pk: ['id'] },
  { name: 'decks', pk: ['id'] },
  { name: 'notes', pk: ['id'] },
  { name: 'cards', pk: ['id'] },
  { name: 'note_decks', pk: ['note_id', 'deck_id'] },
  { name: 'review_state', pk: ['card_id'] },
  { name: 'review_log', pk: ['card_id', 'at', 'source'], localId: 'id' },
  { name: 'learn_sessions', pk: ['id'] },
  { name: 'answer_attempts', pk: ['id'] },
  { name: 'courses', pk: ['id'] },
  { name: 'weeks', pk: ['id'] },
  { name: 'course_files', pk: ['id'] },
  { name: 'topics', pk: ['id'] },
  // One row per day per device, so two devices never write the same row.
  { name: 'study_time', pk: ['day', 'device'], since: 9 },
  // The few settings that sync (SYNCED_SETTINGS), one row per entry so two devices adding different ones don't clash.
  { name: 'synced_settings', pk: ['key', 'item'], since: 14 },
  // Your profile: what you've earned and spent (ids name the reason, so the same reward on two devices is one row), and your eggs and pets.
  { name: 'profile_events', pk: ['id'], since: 23 },
  { name: 'profile_items', pk: ['id'], since: 23 },
  // Example questions kept with a course (for its test and cram papers); screenshots are data URLs, so they sync like any row.
  { name: 'course_examples', pk: ['id'], since: 25 },
  // End-of-course tests you keep, each with your goes at it and a go in progress (so you can carry on on another device).
  { name: 'course_tests', pk: ['id'], since: 26 },
  // Coding tests Claude wrote, each with your goes at it and a go in progress.
  { name: 'code_tests', pk: ['id'], since: 28 },
  // Worksheets, the goes you hand in, and their photos (data URLs): handed in on a phone or the website, marked on the computer.
  { name: 'worksheets', pk: ['id'], since: 30 },
  { name: 'worksheet_submissions', pk: ['id'], since: 30 },
  { name: 'worksheet_pages', pk: ['id'], since: 30 }
]

/**
 * Settings kept in synced_settings instead of settings, so every synced device
 * has them. repo.getSetting/setSetting handle them like any other setting: a
 * map is a row per entry, a list a row per item. These are the marketplace's
 * record of which weeks you added and published, and which of your courses
 * each marketplace course goes into; they name weeks and courses, which sync.
 */
export const SYNCED_SETTINGS: Record<string, 'map' | 'list' | 'value'> = {
  'market.added': 'map',
  'market.published': 'map',
  'market.publishedHash': 'map',
  'market.courseLinks': 'map',
  'market.importedWeeks': 'list',
  // Requested weeks already added, so another device doesn't add them again (the week itself syncs).
  'market.requestsDelivered': 'map',
  // Marketplace weeks you've seen (so course cards stop counting them on every device), and whether added weeks update themselves.
  'market.newsSeen': 'map',
  'market.autoUpdate': 'value',
  // Whether new tests on courses you've added from come in by themselves, and which already have (so a deleted one stays deleted).
  'market.autoTests': 'value',
  'market.autoTestsDone': 'map',
  // Whether your coding walkthroughs go on the marketplace by themselves, and which have (tried once each).
  'market.autoWalkthroughs': 'value',
  'market.walkthroughsShared': 'map',
  // Whether your end-of-course tests go up with your weeks, and which week of each course carries them.
  'market.courseTests': 'value',
  'market.testWeeks': 'map',
  'market.publishedCourses': 'map',
  // The tests each published week went up with, so only a week whose tests changed goes up again.
  'market.publishedTests': 'map',
  // Deadlines from your spreadsheet and your own tasks, on Home.
  'home.deadlines': 'map',
  'home.tasks': 'map',
  // Whether Home shows the exam countdown.
  'home.examCountdown': 'value',
  // The mark you're aiming for in each course's exam ("How cooked am I"), by course.
  'cram.targets': 'map',
  // Your profile picture, banner, name style, active pet, and whether rewards are on.
  'profile.prefs': 'map',
  // Flashcards: every device schedules your cards the same way, so progress made on one
  // reads the same on the others (a 'value' is one row: the last device to change it wins).
  'review.scheduler': 'value',
  'review.fsrsRetention': 'value',
  // Where you got to in each deck's "Review all cards" run, by deck.
  'review.allProgress': 'map',
  // Cards taken off "Cards you got wrong" in a review of them, by card.
  'review.wrongCleared': 'map',
  // The weeks picked to review on Home.
  'review.pick': 'value',
  // Home's Continue: the review or topic you were last in, on whichever device.
  'ui.lastSession': 'value',
  'ui.lastCourseSession': 'value',
  // Your goes at each course's coding tests (Tests), by course.
  'tests.code': 'map'
}

export const KEY_SEP = '\x1f'

export const syncTable = (name: string): SyncTable | undefined => SYNC_TABLES.find((t) => t.name === name)

const keyExpr = (t: SyncTable, row: 'NEW' | 'OLD') => t.pk.map((c) => `${row}.${c}`).join(` || char(31) || `)

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`
const NOT_APPLYING = `(SELECT value FROM sync_meta WHERE key = 'applying') = '0'`
const DEVICE = `(SELECT value FROM sync_meta WHERE key = 'device_id')`
const NEXT_SEQ = `(SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_log)`

/**
 * A change's time: now, or just after the change it replaces if that's later.
 * When both devices change a row, the later change wins; but a change made
 * after seeing the other device's version must win even if this device's clock
 * is behind, or lands in the same millisecond. So it's always later than the
 * version it overwrote (1.5 ms, which can't round back to the same time).
 * Used inside UPDATE sync_log, where `at` is the logged time being replaced.
 */
const AFTER_PREVIOUS = `MAX(${NOW}, COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', julianday(at) + 0.0015 / 86400.0), ''))`

// Update-then-insert rather than INSERT OR REPLACE: a trigger fired by a
// foreign-key action can't use its own conflict policy. Updating also keeps
// seq strictly increasing (a peer's cursor never skips a change).
//
// With `seen` (migration 27), each change also records how up to date this
// device was when it made it: the later of the version it replaced (SET
// expressions see the row as it was, so that's `at`; its own last version tells
// it nothing about other devices, so that only passes on what it had seen
// then, from migration 31) and when it last caught up
// with the device it syncs with (sync_meta caught_up, set after each complete
// pull; a device that never syncs knows everything there is: now). See wins()
// in src/main/sync/engine.ts for why.
const CAUGHT_UP = `COALESCE((SELECT value FROM sync_meta WHERE key = 'caught_up'), ${NOW})`
function logRow(t: SyncTable, row: 'NEW' | 'OLD', deleted: 0 | 1, seen: boolean): string {
  const key = keyExpr(t, row)
  const match = `tbl = '${t.name}' AND pk = ${key}`
  return seen
    ? `UPDATE sync_log SET seq = ${NEXT_SEQ}, at = ${AFTER_PREVIOUS}, seen = MAX(CASE WHEN origin = ${DEVICE} THEN seen ELSE at END, ${CAUGHT_UP}), deleted = ${deleted}, origin = ${DEVICE} WHERE ${match}; ` +
        `INSERT INTO sync_log (tbl, pk, seq, at, deleted, origin, seen) SELECT '${t.name}', ${key}, ${NEXT_SEQ}, ${NOW}, ${deleted}, ${DEVICE}, ${CAUGHT_UP} WHERE NOT EXISTS (SELECT 1 FROM sync_log WHERE ${match});`
    : `UPDATE sync_log SET seq = ${NEXT_SEQ}, at = ${AFTER_PREVIOUS}, deleted = ${deleted}, origin = ${DEVICE} WHERE ${match}; ` +
        `INSERT INTO sync_log (tbl, pk, seq, at, deleted, origin) SELECT '${t.name}', ${key}, ${NEXT_SEQ}, ${NOW}, ${deleted}, ${DEVICE} WHERE NOT EXISTS (SELECT 1 FROM sync_log WHERE ${match});`
}

/**
 * The triggers that record local writes. Writes made while applying another
 * device's changes aren't recorded. By default, the tables that existed when
 * syncing started; later migrations pass the tables they add. `seen` (from
 * migration 27, which adds the column) also records how up to date each change was.
 */
export function syncTriggersSql(tables: SyncTable[] = SYNC_TABLES.filter((t) => !t.since), opts: { seen?: boolean } = {}): string {
  const seen = !!opts.seen
  return tables.map(
    (t) => `
  CREATE TRIGGER sync_${t.name}_ins AFTER INSERT ON ${t.name} WHEN ${NOT_APPLYING} BEGIN ${logRow(t, 'NEW', 0, seen)} END;
  CREATE TRIGGER sync_${t.name}_upd AFTER UPDATE ON ${t.name} WHEN ${NOT_APPLYING} BEGIN ${logRow(t, 'NEW', 0, seen)} END;
  CREATE TRIGGER sync_${t.name}_del AFTER DELETE ON ${t.name} WHEN ${NOT_APPLYING} BEGIN ${logRow(t, 'OLD', 1, seen)} END;`
  ).join('\n')
}

/** Drops the triggers syncTriggersSql made, so they can be made again. */
export function dropSyncTriggersSql(tables: SyncTable[]): string {
  return tables.map((t) => ['ins', 'upd', 'del'].map((k) => `DROP TRIGGER IF EXISTS sync_${t.name}_${k};`).join(' ')).join('\n')
}

export const SYNC_SCHEMA_SQL = `
  CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO sync_meta VALUES ('device_id', lower(hex(randomblob(16)))), ('applying', '0'), ('backfilled', '0');
  CREATE TABLE sync_log (
    tbl TEXT NOT NULL,
    pk TEXT NOT NULL,
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    origin TEXT NOT NULL,
    PRIMARY KEY (tbl, pk)
  );
  CREATE INDEX sync_log_seq ON sync_log(seq);
  CREATE TABLE sync_peers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT,
    address TEXT,
    sent_seq INTEGER NOT NULL DEFAULT 0,
    got_seq INTEGER NOT NULL DEFAULT 0,
    last_sync TEXT,
    created_at TEXT NOT NULL
  );
  ${syncTriggersSql()}
`
