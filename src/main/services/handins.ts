// What you hand in (see @shared/drops), on this computer only: photos and PDFs
// that came from a phone or iPad through a temporary link, or were added here.
// They're kept just until they're marked, never synced, and gone after a day
// whatever happens.

import { getDb, now, uid } from '../db'
import { startJob } from '../jobs'
import { isOffline } from '../offline'
import type { JobInfo } from '@shared/types'
import { DROPS_URL, dropLink, printLink, type HandInFor, type HandInKind, type HandInState, type HandInWaiting } from '@shared/drops'
import { markable, questionLabels } from '@shared/handout'
import { getCourse, getTopic } from './course'
import { markHandout, topicTitle } from './handouts'
import { marketUrl } from './market'
import { addMarkedGo, checkPages, getWorksheet, markPages } from './worksheets'

interface HandInRow {
  id: string
  kind: HandInKind
  target: string
  block: number | null
  note: string
  error: string | null
  created_at: string
}
interface DropRow {
  id: string
  key: string
  url: string
  kind: HandInKind
  target: string
  block: number | null
  title: string
  collected: number
  expires: string
}

/** Your marketplace's server takes the uploads too; without one, the usual server does. */
const uploadsUrl = () => marketUrl() || process.env.STUDYWISE_DROPS_URL || DROPS_URL

const DAY_MS = 24 * 60 * 60_000

// ---------------------------------------------------------------------------
// Handed in, waiting to be marked

/** Everything handed in goes through here, wherever it came from. */
export function submitHandIn(f: HandInFor, input: { pages: { name: string; data: string }[]; note?: string }): string {
  checkPages(input.pages)
  // Still there to be marked against.
  titleOf(f)
  const id = storeHandIn(f, input)
  if (!isOffline()) startMarkingHandIn(id)
  return id
}

function storeHandIn(f: HandInFor, input: { pages: { name: string; data: string }[]; note?: string }): string {
  const d = getDb()
  const id = uid()
  d.transaction(() => {
    // A newer go at the same thing replaces one that couldn't be marked.
    d.prepare('DELETE FROM handins WHERE kind = ? AND target = ? AND block IS ? AND error IS NOT NULL').run(f.kind, f.id, f.block)
    d.prepare('INSERT INTO handins (id, kind, target, block, note, error, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(id, f.kind, f.id, f.block, (input.note ?? '').trim().slice(0, 2000), now())
    const page = d.prepare('INSERT INTO handin_pages (handin_id, position, name, data) VALUES (?, ?, ?, ?)')
    input.pages.forEach((p, i) => page.run(id, i, p.name.trim().slice(0, 200), p.data))
  })()
  return id
}

/** What it's called: "Practice 1.2", a worksheet's name. Throws when it isn't there any more. */
function titleOf(f: HandInFor): string {
  if (f.kind === 'worksheet') return getWorksheet(f.id).name
  const t = getTopic(f.id)
  if (!t.handout || !markable(t.handout, f.block).length) throw new Error('That isn’t in the handout any more.')
  return f.block === null ? `Handout: ${topicTitle(t)}` : `${questionLabels(t.handout.blocks).get(f.block)}: ${topicTitle(t)}`
}

const marking = new Map<string, JobInfo>()

/** Mark something handed in. Its pages go once it's marked; if it can't be, they stay to try again (for a day). */
export function startMarkingHandIn(id: string): JobInfo {
  const running = marking.get(id)
  if (running) return running
  const r = getDb().prepare('SELECT * FROM handins WHERE id = ?').get(id) as HandInRow | undefined
  if (!r) throw new Error('That isn’t there any more. Hand it in again.')
  const title = titleOf({ kind: r.kind, id: r.target, block: r.block })
  getDb().prepare('UPDATE handins SET error = NULL WHERE id = ?').run(id)
  const job = startJob(r.kind === 'handout' ? 'course_handout_mark' : 'course_worksheet_mark', `Marking: ${title}`, async (ctx) => {
    ctx.meta({ handinId: id, ...(r.kind === 'handout' ? { topicId: r.target, block: r.block } : { worksheetId: r.target }) })
    try {
      const pages = getDb().prepare('SELECT name, data FROM handin_pages WHERE handin_id = ? ORDER BY position').all(id) as { name: string; data: string }[]
      let score: { score: number; total: number }
      if (r.kind === 'handout') score = await markHandout(r.target, r.block, { pages, note: r.note }, ctx)
      else {
        const w = getWorksheet(r.target)
        const result = await markPages('course_worksheet_mark', getCourse(w.course_id), w.questions, { pages, note: r.note }, ctx)
        addMarkedGo(w.id, { note: r.note, result, created_at: r.created_at })
        score = { score: result.score, total: result.total }
      }
      deleteHandIn(id)
      return { ...score, worksheetId: r.kind === 'worksheet' ? r.target : undefined, topicId: r.kind === 'handout' ? r.target : undefined, block: r.block }
    } catch (e) {
      getDb().prepare('UPDATE handins SET error = ? WHERE id = ?').run((ctx.signal.aborted ? 'Marking was stopped.' : (e as Error).message).slice(0, 500), id)
      throw e
    } finally {
      marking.delete(id)
    }
  })
  marking.set(id, job)
  return job
}

export function deleteHandIn(id: string): void {
  getDb().prepare('DELETE FROM handins WHERE id = ?').run(id)
}

/** At launch, and after offline mode: anything handed in and not marked yet. */
export function markHandIns(): void {
  if (isOffline()) return
  for (const { id } of getDb().prepare('SELECT id FROM handins WHERE error IS NULL ORDER BY created_at').all() as { id: string }[]) {
    if (marking.has(id)) continue
    try {
      startMarkingHandIn(id)
    } catch (e) {
      // What it was for has gone.
      console.warn(`[handins] ${(e as Error).message}`)
      deleteHandIn(id)
    }
  }
}

// ---------------------------------------------------------------------------
// The temporary links

class DropError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

async function ask(url: string, path: string, init: { method?: string; key?: string; body?: Uint8Array | object; timeoutMs?: number } = {}): Promise<Response> {
  if (isOffline()) throw new DropError('Offline mode is on. Turn it off to hand in from a phone.', 0)
  const raw = init.body instanceof Uint8Array
  let res: Response
  try {
    res = await fetch(`${url}/api/drops${path}`, {
      method: init.method ?? 'GET',
      headers: { 'user-agent': 'Studywise', ...(init.key ? { 'x-drop-key': init.key } : {}), ...(init.body ? { 'content-type': raw ? 'application/pdf' : 'application/json' } : {}) },
      body: init.body ? (raw ? (init.body as unknown as BodyInit) : JSON.stringify(init.body)) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000)
    })
  } catch {
    throw new DropError(`Couldn’t reach ${new URL(url).host}. Check you’re online, or hand in on this computer instead.`, 0)
  }
  if (res.ok) return res
  const said = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? ''
  if (res.status === 404 && /^not found$/i.test(said)) throw new DropError(`${new URL(url).host} can’t take uploads from a phone yet: it needs updating to the latest studywise-server. Use this computer instead.`, 501)
  throw new DropError(said || `The upload server answered ${res.status}.`, res.status)
}

/** The link open for this. A handout has two: one that follows the lesson from question to question, and one for the whole thing. */
const dropFor = (f: HandInFor) =>
  getDb().prepare('SELECT * FROM drops WHERE kind = ? AND target = ? AND (block IS NULL) = ? AND expires > ? ORDER BY expires DESC').get(f.kind, f.id, f.block === null ? 1 : 0, new Date(Date.now() + 60_000).toISOString()) as DropRow | undefined
const forget = (id: string) => getDb().prepare('DELETE FROM drops WHERE id = ?').run(id)

/** One thing at a time per handout or worksheet: polling, moving on and opening can't cross. */
const busy = new Map<string, Promise<unknown>>()
function alone<T>(key: string, run: () => Promise<T>): Promise<T> {
  const mine = (busy.get(key) ?? Promise.resolve()).catch(() => {}).then(run)
  busy.set(key, mine)
  void mine.catch(() => {}).finally(() => busy.get(key) === mine && busy.delete(key))
  return mine
}

/** Waiting for the next lot on the same link, under this title. */
async function moveOn(d: DropRow, block: number | null, title: string): Promise<void> {
  await ask(d.url, `/${d.id}/next`, { method: 'POST', key: d.key, body: { title, collected: !!d.collected } })
  getDb().prepare('UPDATE drops SET block = ?, title = ?, collected = 0 WHERE id = ?').run(block, title, d.id)
}

async function fetchPages(d: Pick<DropRow, 'id' | 'url' | 'key'>, files: { n: number; type: string }[]): Promise<{ name: string; data: string }[]> {
  const pages: { name: string; data: string }[] = []
  for (const x of files) {
    const buf = Buffer.from(await (await ask(d.url, `/${d.id}/files/${x.n}`, { key: d.key, timeoutMs: 120_000 })).arrayBuffer())
    pages.push({ name: x.type === 'application/pdf' ? `PDF ${x.n}` : `Photo ${x.n}`, data: `data:${x.type};base64,${buf.toString('base64')}` })
  }
  checkPages(pages)
  return pages
}

/** Bring in what's been sent, if anything has: here first, then off the server. */
async function collect(d: DropRow): Promise<boolean> {
  const f: HandInFor = { kind: d.kind, id: d.target, block: d.block }
  if (!d.collected) {
    const got = (await (await ask(d.url, `/${d.id}/files`, { key: d.key })).json()) as { sent: boolean; note: string; files: { n: number; type: string }[] }
    if (!got.sent) return false
    const pages = await fetchPages(d, got.files)
    let id = ''
    // Together, so what's come in is never stored twice.
    getDb().transaction(() => {
      id = storeHandIn(f, { pages, note: got.note })
      getDb().prepare('UPDATE drops SET collected = 1 WHERE id = ?').run(d.id)
    })()
    d = { ...d, collected: 1 }
    startMarkingHandIn(id)
  }
  // A handout's link stays for the next go or the next question; a worksheet's is done with.
  if (d.kind === 'handout') await moveOn(d, d.block, d.title)
  else {
    await ask(d.url, `/${d.id}`, { method: 'DELETE', key: d.key })
    forget(d.id)
  }
  return true
}

/** The upload page for this: the one that's open already (moved on to this question), or a new one. */
export function openDrop(f: HandInFor): Promise<{ link: string }> {
  return alone(`${f.kind}:${f.id}`, async () => {
    const title = titleOf(f)
    const have = dropFor(f)
    if (have) {
      try {
        if (have.block !== f.block || have.title !== title) {
          // Something sent for the last question is brought in under that one first.
          await collect(have)
          const d = dropFor(f)
          if (d) await moveOn(d, f.block, title)
        }
        if (dropFor(f)) {
          watch()
          return { link: dropLink(have.url, have.id) }
        }
      } catch (e) {
        // Gone from the server: a new one. Anything else (offline) is worth saying.
        if (!(e instanceof DropError) || (e.status !== 404 && e.status !== 403)) throw e
        forget(have.id)
      }
    }
    const url = uploadsUrl()
    const r = (await (await ask(url, '', { method: 'POST', body: { title } })).json()) as { id: string; key: string; expires: string }
    getDb().prepare('INSERT INTO drops (id, key, url, kind, target, block, title, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(r.id, r.key, url, f.kind, f.id, f.block, title, r.expires)
    watch()
    return { link: dropLink(url, r.id) }
  })
}

/** Put the handout's PDF on its upload page, to open on the iPad that scans it. */
export async function sendSheet(f: HandInFor, pdf: Uint8Array): Promise<{ link: string }> {
  const { link } = await openDrop(f)
  const d = dropFor(f)
  if (!d) throw new Error('That link has finished. Try again.')
  await ask(d.url, `/${d.id}/sheet`, { method: 'PUT', key: d.key, body: pdf, timeoutMs: 120_000 })
  return { link }
}

// ---------------------------------------------------------------------------
// Printed handouts: a code by every question, which outlasts a link

interface PrintRow {
  id: string
  key: string
  url: string
  topic_id: string
  written_at: string
}

/** The codes for a handout's PDF: each question's link, by its place. Made once for each handout. */
export async function printCodes(topicId: string): Promise<Record<string, string>> {
  const t = getTopic(topicId)
  if (!t.handout) throw new Error('This topic has no handout any more.')
  const names = questionLabels(t.handout.blocks)
  // Questions only: a worked example has nothing to hand in.
  const labels = new Map(markable(t.handout).map(({ block }) => [block, names.get(block)!]))
  const url = uploadsUrl()
  let p = getDb().prepare('SELECT * FROM prints WHERE topic_id = ? AND written_at = ? AND url = ?').get(topicId, t.handout.written_at, url) as PrintRow | undefined
  // The server may have forgotten one that's sat unused for months.
  if (p) {
    const r = (await (await ask(url, '/prints/sent', { method: 'POST', body: { prints: [{ id: p.id, key: p.key }] } })).json()) as { gone: string[] }
    if (r.gone.includes(p.id)) p = undefined
  }
  if (!p) {
    const questions = Object.fromEntries([...labels].map(([i, l]) => [i, `${l}: ${topicTitle(t)}`]))
    const r = (await (await ask(url, '/prints', { method: 'POST', body: { questions } })).json()) as { id: string; key: string }
    p = { ...r, url, topic_id: topicId, written_at: t.handout.written_at }
    getDb().prepare('INSERT INTO prints (id, key, url, topic_id, written_at) VALUES (@id, @key, @url, @topic_id, @written_at)').run(p)
  }
  watch()
  const { id } = p
  return Object.fromEntries([...labels.keys()].map((i) => [i, printLink(url, id, i)]))
}

let printsAsked = 0
/** Bring in answers sent from printed codes. Asking is also how the server knows this computer is here. */
async function collectPrints(): Promise<void> {
  if (isOffline() || Date.now() - printsAsked < FAST_MS * 2) return
  printsAsked = Date.now()
  const d = getDb()
  const all = d.prepare('SELECT p.*, t.handout FROM prints p LEFT JOIN topics t ON t.id = p.topic_id').all() as (PrintRow & { handout: string | null })[]
  // Written again or deleted: the paper's questions aren't there to mark against, so its codes stop working.
  const live: PrintRow[] = []
  for (const p of all) {
    const at = p.handout ? (JSON.parse(p.handout) as { written_at?: string }).written_at : null
    if (at === p.written_at) {
      live.push(p)
      continue
    }
    try {
      await ask(p.url, `/prints/${p.id}`, { method: 'DELETE', key: p.key })
    } catch (e) {
      if (!(e instanceof DropError) || (e.status !== 404 && e.status !== 403)) continue
    }
    d.prepare('DELETE FROM prints WHERE id = ?').run(p.id)
  }
  for (const url of new Set(live.map((p) => p.url))) {
    const mine = live.filter((p) => p.url === url).slice(-500)
    try {
      const r = (await (await ask(url, '/prints/sent', { method: 'POST', body: { prints: mine.map(({ id, key }) => ({ id, key })) } })).json()) as { sent: { print: string; id: string; q: number }[]; gone: string[] }
      for (const id of r.gone) d.prepare('DELETE FROM prints WHERE id = ?').run(id)
      for (const s of r.sent) {
        const p = mine.find((x) => x.id === s.print)
        if (!p) continue
        // One that can't be brought in doesn't hold up the others.
        await alone(`print:${s.id}`, () => collectPrinted(p, s)).catch((e) => console.warn(`[handins] ${(e as Error).message}`))
      }
    } catch (e) {
      // Offline, or the server's away: asked again next time.
      if (!(e instanceof DropError)) console.error('[handins]', e)
    }
  }
}

/** Stored here but maybe not taken off the server yet, so they aren't brought in twice. */
const printed = new Set<string>()
async function collectPrinted(p: PrintRow, s: { id: string; q: number }): Promise<void> {
  const drop = { id: s.id, url: p.url, key: p.key }
  if (!printed.has(s.id)) {
    const got = (await (await ask(p.url, `/${s.id}/files`, { key: p.key })).json()) as { note: string; files: { n: number; type: string }[] }
    const id = storeHandIn({ kind: 'handout', id: p.topic_id, block: s.q }, { pages: await fetchPages(drop, got.files), note: got.note })
    printed.add(s.id)
    startMarkingHandIn(id)
  }
  await ask(p.url, `/${s.id}`, { method: 'DELETE', key: p.key })
  printed.delete(s.id)
}

export function handInState(f: HandInFor): HandInState {
  const d = dropFor(f)
  const waiting = getDb()
    .prepare('SELECT h.id, h.block, h.error, h.created_at, (SELECT COUNT(*) FROM handin_pages p WHERE p.handin_id = h.id) AS pages FROM handins h WHERE h.kind = ? AND h.target = ? ORDER BY h.created_at DESC')
    .all(f.kind, f.id) as HandInWaiting[]
  return { link: d ? dropLink(d.url, d.id) : null, problem: d ? (problems.get(d.id) ?? null) : null, waiting }
}

/** Why each open link isn't being answered right now. */
const problems = new Map<string, string>()
/** Every few seconds while someone's likely to be sending something, then less often (the server takes 50 seconds of quiet to mean this computer isn't there). */
const FAST_MS = Number(process.env.STUDYWISE_HANDIN_POLL_MS) || 2_500
const SLOW_MS = 15_000
const FAST_FOR_MS = 30 * 60_000
let fastUntil = 0
let timer: NodeJS.Timeout | null = null
let stopped = false

function watch(): void {
  fastUntil = Date.now() + FAST_FOR_MS
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void tick(), FAST_MS)
}

let ticking = false
async function tick(): Promise<void> {
  // One at a time: the one running sets the next.
  if (ticking) return
  ticking = true
  try {
    await look()
  } catch (e) {
    console.error('[handins]', e)
  } finally {
    ticking = false
  }
  if (stopped) return
  if (timer) clearTimeout(timer)
  timer = null
  if (getDb().prepare('SELECT 1 FROM drops UNION ALL SELECT 1 FROM prints LIMIT 1').get()) {
    timer = setTimeout(() => void tick(), Date.now() < fastUntil ? FAST_MS : SLOW_MS)
    timer.unref?.()
  }
}

/** Bring in whatever's been sent, from every open link and printed code. */
async function look(): Promise<void> {
  const d = getDb()
  await collectPrints()
  const drops = d.prepare('SELECT * FROM drops').all() as DropRow[]
  for (const x of drops) {
    if (Date.parse(x.expires) <= Date.now()) {
      forget(x.id)
      problems.delete(x.id)
      continue
    }
    if (isOffline()) continue
    try {
      const came = await alone(`${x.kind}:${x.target}`, async () => {
        // As it is now: it may have moved on while this waited.
        const row = d.prepare('SELECT * FROM drops WHERE id = ?').get(x.id) as DropRow | undefined
        return row ? collect(row) : false
      })
      problems.delete(x.id)
      if (came) fastUntil = Date.now() + FAST_FOR_MS
    } catch (e) {
      if (e instanceof DropError && (e.status === 404 || e.status === 403)) forget(x.id)
      else problems.set(x.id, (e as Error).message)
    }
  }
}

/** Old pages go, whether or not they were ever marked. */
const purge = () => getDb().prepare('DELETE FROM handins WHERE created_at < ?').run(new Date(Date.now() - DAY_MS).toISOString())

/** At launch: carry on with links still open and anything not marked, and clear out what's over a day old. */
export function startHandIns(): void {
  stopped = false
  purge()
  setInterval(purge, 60 * 60_000).unref()
  markHandIns()
  void tick()
}

export function stopHandIns(): void {
  stopped = true
  if (timer) clearTimeout(timer)
  timer = null
}
