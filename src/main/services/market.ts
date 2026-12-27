// Talking to the course marketplace: a site (studywise-market) where people
// publish weeks they've generated, so others can add them instead of spending
// their own tokens. You give the app the site's address and an API key made
// on the site's account page; the key is kept encrypted, like the Ollama key.

import { HANDOUTS_DELETED_SETTING, sharedHandout } from '@shared/handout'
import JSZip from 'jszip'
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteNote, getSetting, setSetting } from '../db/repo'
import { getSecret, setSecret } from '../secrets'
import { getDb } from '../db'
import { deleteWeek, getCourse as localCourse, setCoursePrivate, setWeekPrivate, updateWeekFrom, weekFingerprint } from './course'
import { dropHeldWeek, holdWeek, importWeek, weekContentHash, weekFilesOnDisk, weekZip } from './weekShare'
import { mergeWeekZips } from './weekMerge'
import { planMerge } from './contentCombine'
import { startJob, type JobContext } from '../jobs'
import { weekShared } from './profile'
import { librarySyncs, syncedFirst } from './catchUp'
import { addSharedTests, addedCourseTests, courseTestsOn, recordTestCopy, setTestsKeptOnCourse, testsForWeek, testsHash, testsKeptOnCourse, wholeCourseTests } from './marketCourseTests'
import { AUTO_PUBLISH_SETTING, AUTO_TESTS_DONE_SETTING, AUTO_TESTS_SETTING, AUTO_WALKTHROUGHS_SETTING, WALKTHROUGHS_SHARED_SETTING, PUBLISHED_COURSES_SETTING, type SharedTest, AUTO_UPDATE_SETTING, IMPORTED_WEEKS_SETTING, NEWS_SEEN_SETTING, isOutdated, planAdd, type MarketNews, sameCourse, weekNumber, type AddMode, type MarketCopy, type MarketCourse, type MarketCourseFull, type MarketCourseTest, type MarketMatch, type MarketSort, type MarketStatus, type MarketTerms, type MarketWeek, type PublishableWeek } from '@shared/market'

const URL_SETTING = 'market.url'
const KEY_SETTING = 'secret.marketKey' as const
/** Which marketplace week each of your weeks was published as: {localWeekId: remoteWeekId}. */
const PUBLISHED_SETTING = 'market.published'
/** What each of your weeks had in it when it was last published (weekContentHash): {localWeekId: hash}. */
const PUBLISHED_HASH_SETTING = 'market.publishedHash'
/** Marketplace weeks added to this library: {remoteWeekId: {weekId, at}}. */
const ADDED_SETTING = 'market.added'
/** Which of your courses each marketplace course's weeks go into: {marketCourseId: courseId}. */
const LINKS_SETTING = 'market.courseLinks'
const TIMEOUT_MS = 30_000
/** The "already made" check runs before planning, so it mustn't hold planning up for long. */
const SIMILAR_TIMEOUT_MS = 8_000

export function marketUrl(): string {
  return getSetting<string>(URL_SETTING, '').trim().replace(/\/+$/, '')
}

export function marketStatus(): MarketStatus {
  return { url: marketUrl(), hasKey: !!getSecret(KEY_SETTING) }
}

const isReady = () => !!marketUrl() && !!getSecret(KEY_SETTING)

/** The marketplace's address and key, for cloud sync (it uses the same account). */
export function marketAuth(): { url: string; key: string } | null {
  const url = marketUrl()
  const key = getSecret(KEY_SETTING)
  return url && key ? { url, key } : null
}

/** https only, except a server on this computer while developing. */
export function cleanUrl(raw: string): string {
  let s = raw.trim()
  if (!s) return ''
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`
  let u: URL
  try {
    u = new URL(s)
  } catch {
    throw new Error('That isn’t a web address. It looks like https://courses.example.com')
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('The marketplace address has to start with https://')
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
}

/** Save the address and key (a null key keeps the one you have), then check them. */
export async function configure(input: { url: string; key?: string | null }): Promise<{ user: string }> {
  setSetting(URL_SETTING, cleanUrl(input.url))
  if (input.key !== undefined && input.key !== null) setSecret(KEY_SETTING, input.key)
  return test()
}

export function disconnect(): void {
  setSecret(KEY_SETTING, null)
}

/** Who the key belongs to. */
/** owner: a marketplace admin (they can mark weeks of a course as having no content). */
export async function test(): Promise<{ user: string; owner: boolean }> {
  const r = await request<{ user: { name: string; owner?: boolean } }>('/api/app/me')
  return { user: r.user.name, owner: !!r.user.owner }
}

/** Admins: mark a week number of a marketplace course as having no content (no lectures), or not. */
export async function setNoContent(courseId: string, number: number, on: boolean): Promise<number[]> {
  try {
    return (await request<{ noContent: number[] }>(`/api/courses/${encodeURIComponent(courseId)}/no-content`, json({ number, on }))).noContent
  } catch (e) {
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message)) throw new Error(`${new URL(marketUrl()).host} needs updating to the latest studywise-server for this.`)
    throw e
  }
}

/** Admins: whether every topic of a marketplace course should have a handout, so writing them is given out as tasks. */
export async function setHandouts(courseId: string, on: boolean): Promise<boolean> {
  try {
    return (await request<{ handouts: boolean }>(`/api/courses/${encodeURIComponent(courseId)}/handouts`, json({ on }))).handouts
  } catch (e) {
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message)) throw new Error(`${new URL(marketUrl()).host} needs updating to the latest studywise-server for this.`)
    throw e
  }
}

export class MarketError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The rest of the server's answer (e.g. mergedInto). */
    readonly data: Record<string, unknown> | null = null
  ) {
    super(message)
  }
}

export /**
 * Sends a body in pieces with node's http, so how much has gone up can be
 * reported (fetch can't say). Answers like fetch does.
 */
async function uploadWithProgress(url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal; onUpload: (fraction: number) => void }): Promise<Response> {
  const u = new URL(url)
  const mod = u.protocol === 'https:' ? await import('node:https') : await import('node:http')
  const body = init.body
  return new Promise<Response>((resolve, reject) => {
    const req = mod.request(u, { method: init.method, headers: { ...init.headers, 'content-length': String(body.length) }, signal: init.signal }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('error', reject)
      res.on('end', () => {
        const headers = Object.fromEntries(Object.entries(res.headers).filter((e): e is [string, string] => typeof e[1] === 'string'))
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers }))
      })
    })
    req.on('error', reject)
    const CHUNK = 64 * 1024
    let sent = 0
    init.onUpload(0)
    const write = (): void => {
      while (sent < body.length) {
        const end = Math.min(sent + CHUNK, body.length)
        const more = req.write(body.subarray(sent, end))
        sent = end
        init.onUpload(sent / body.length)
        // Wait for the network to take it before sending more, so the progress is real.
        if (!more) {
          req.once('drain', write)
          return
        }
      }
      req.end()
    }
    write()
  })
}

/** onUpload: for a body of bytes, how much of it has been sent (0–1), for a progress bar. */
export async function send(path: string, init: RequestInit & { timeoutMs?: number; onUpload?: (fraction: number) => void } = {}): Promise<Response> {
  const url = marketUrl()
  const key = getSecret(KEY_SETTING)
  if (!url) throw new MarketError('Add the marketplace’s address in Settings → Marketplace first.', 0)
  if (!key) throw new MarketError(`Make an API key on ${url} (Account → API keys) and paste it in Settings → Marketplace.`, 0)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? TIMEOUT_MS)
  let res: Response
  try {
    const headers = { ...(init.headers as Record<string, string>), authorization: `Bearer ${key}`, 'user-agent': 'Studywise' }
    res =
      init.onUpload && init.body instanceof Uint8Array
        ? await uploadWithProgress(`${url}${path}`, { method: init.method ?? 'POST', headers, body: init.body, signal: ctrl.signal, onUpload: init.onUpload })
        : await fetch(`${url}${path}`, { ...init, signal: ctrl.signal, headers })
  } catch (e) {
    throw new MarketError(ctrl.signal.aborted ? 'The marketplace took too long to answer.' : `Couldn’t reach the marketplace at ${url}. ${(e as Error).message}`, 0)
  } finally {
    clearTimeout(timer)
  }
  if (res.ok) return res
  const body = (await res.json().catch(() => null)) as ({ error?: string } & Record<string, unknown>) | null
  if (res.status === 401) throw new MarketError(`The marketplace didn’t accept your API key. Make a new one on ${url} and paste it in Settings → Marketplace.`, 401)
  throw new MarketError(body?.error || `The marketplace answered ${res.status}.`, res.status, body)
}

export async function request<T>(path: string, init: RequestInit & { timeoutMs?: number; onUpload?: (fraction: number) => void } = {}): Promise<T> {
  return (await (await send(path, init)).json()) as T
}

export const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export async function listCourses(input: { q?: string; sort?: MarketSort } = {}): Promise<MarketCourse[]> {
  const qs = new URLSearchParams()
  if (input.q?.trim()) qs.set('q', input.q.trim())
  if (input.sort) qs.set('sort', input.sort)
  return (await request<{ courses: MarketCourse[] }>(`/api/courses?${qs}`)).courses
}

export async function getCourse(id: string): Promise<MarketCourseFull> {
  const { course } = await request<{ course: MarketCourseFull }>(`/api/courses/${encodeURIComponent(id)}`)
  // Listed apart there, for versions of the app that would take them for tests: here they go with the tests.
  const all = (tests?: MarketCourseTest[], worksheets?: MarketCourseTest[]) => (worksheets?.length ? [...(tests ?? []), ...worksheets] : tests)
  return { ...course, tests: all(course.tests, course.worksheets), weeks: course.weeks.map((w) => ({ ...w, courseTests: all(w.courseTests, w.worksheets) })) }
}

export async function mine(): Promise<(MarketWeek & { courseName: string })[]> {
  return (await request<{ weeks: (MarketWeek & { courseName: string })[] }>('/api/mine')).weeks
}

const published = () => getSetting<Record<string, string>>(PUBLISHED_SETTING, {})
const publishedHashes = () => getSetting<Record<string, string>>(PUBLISHED_HASH_SETTING, {})
function setPublishedHash(weekId: string, hash: string | null): void {
  const rest = Object.fromEntries(Object.entries(publishedHashes()).filter(([k]) => k !== weekId))
  setSetting(PUBLISHED_HASH_SETTING, hash ? { ...rest, [weekId]: hash } : rest)
}
/** Forget a remote week (taken down, or gone from the site): the local week isn't published any more. */
function forgetRemote(remoteWeekId: string): void {
  const on = published()
  setSetting(PUBLISHED_SETTING, Object.fromEntries(Object.entries(on).filter(([, v]) => v !== remoteWeekId)))
  for (const [local, remote] of Object.entries(on)) if (remote === remoteWeekId) setPublishedHash(local, null)
}

/** A week stays off the marketplace when it, or its course, is private. */
export function isWeekPrivate(weekId: string): boolean {
  const r = getDb().prepare('SELECT w.private wp, c.private cp FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { wp: number; cp: number } | undefined
  return !!r && (!!r.wp || !!r.cp)
}

/** Why a private week can't be published: which of the two is private. */
function privateWhy(weekId: string): string {
  const r = getDb().prepare('SELECT c.private cp FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { cp: number } | undefined
  return r?.cp
    ? 'This course is private, so its weeks stay off the marketplace. Make the course public (its ⋯ menu) to publish them.'
    : 'This week is private, so it stays off the marketplace. Make it public (its ⋯ menu) to publish it.'
}

/** Which of your weeks are on the marketplace: {localWeekId: remoteWeekId}. */
export const publishedWeeks = published

/**
 * Publish a week (its topics, cards, slides and transcripts). Publishing the
 * same week again replaces what you published before.
 */
/** "4.2 MB". */
const mbText = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`

/**
 * With a job's ctx, publishing shows its progress: packing the week, then
 * uploading it (how much has gone up), as a progress bar.
 */
export async function publish(weekId: string, ctx?: JobContext): Promise<{ week: MarketWeek; replaced: boolean }> {
  const written = getDb().prepare("SELECT COUNT(*) n FROM topics WHERE week_id = ? AND status = 'ready'").get(weekId) as { n: number }
  if (!written.n) throw new Error('Write at least one of this week’s topics before publishing it.')
  if (isWeekPrivate(weekId)) throw new Error(privateWhy(weekId))
  ctx?.meta({ weekId, publishing: true })
  ctx?.live?.({ stage: 'Packing the week…', percent: 0 })
  // The course's end-of-course tests go with it when it's the week that carries them.
  const tests = testsForWeek(weekId, weekId)
  const hash = weekContentHash(weekId, tests)
  const { bytes } = await weekZip(weekId, ctx && ((f) => ctx.live?.({ percent: 0.15 * f })), tests)
  const total = mbText(bytes.length)
  let lastPct = -1
  const onUpload = ctx
    ? (f: number) => {
        const pct = Math.floor(f * 100)
        if (pct === lastPct) return
        lastPct = pct
        ctx.live?.({ stage: f < 1 ? `Uploading ${mbText(bytes.length * f)} of ${total}…` : 'Saving it on the marketplace…', percent: 0.15 + 0.83 * f })
      }
    : undefined
  const before = published()[weekId]
  const post = (replace?: string) =>
    request<{ week: MarketWeek }>(`/api/weeks${replace ? `?replace=${encodeURIComponent(replace)}` : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: new Uint8Array(bytes),
      timeoutMs: 10 * 60_000,
      onUpload
    })
  let r: { week: MarketWeek }
  let replaced = !!before
  try {
    try {
      r = await post(before)
    } catch (e) {
      // Deleted on the site since: publish it as new.
      if (!(before && e instanceof MarketError && e.status === 404)) throw e
      r = await post()
      replaced = false
    }
  } catch (e) {
    // Merged with other people's copies on the marketplace: add yours to the merged week instead of a new copy.
    const into = e instanceof MarketError && e.status === 409 ? e.data?.mergedInto : null
    if (typeof into !== 'string') throw e
    r = await mergeInto([into], [bytes], ctx)
    replaced = true
  }
  ctx?.live?.({ stage: 'Published', percent: 1 })
  setSetting(PUBLISHED_SETTING, { ...published(), [weekId]: r.week.id })
  setPublishedHash(weekId, hash)
  setPublishedTests(weekId, testsHash(tests))
  linkCourse(r.week.courseId, weekId)
  // Its course's whole-course tests go to the marketplace course it went into.
  const local = getDb().prepare('SELECT course_id FROM weeks WHERE id = ?').get(weekId) as { course_id: string } | undefined
  if (local) {
    const pc = getSetting<Record<string, string>>(PUBLISHED_COURSES_SETTING, {})
    if (pc[local.course_id] !== r.week.courseId) setSetting(PUBLISHED_COURSES_SETTING, { ...pc, [local.course_id]: r.week.courseId })
    await putCourseTests(local.course_id).catch((e) => console.error('[market] course tests', (e as Error).message))
  }
  // Sharing a week earns coins and experience (once per week, not for each update).
  try {
    weekShared(weekId)
  } catch (e) {
    console.error('[profile]', e)
  }
  return { week: r.week, replaced }
}

/** Public weeks with at least one written topic, in course and week order: everything that can be published (or just one course's). */
export function publishableWeeks(courseId?: string): { weekId: string; course: string; label: string }[] {
  return getDb()
    .prepare(
      `SELECT w.id weekId, c.name course, w.label label FROM weeks w JOIN courses c ON c.id = w.course_id
       WHERE w.private = 0 AND c.private = 0
         AND EXISTS (SELECT 1 FROM topics t WHERE t.week_id = w.id AND t.status = 'ready') ${courseId ? 'AND c.id = ?' : ''}
       ORDER BY c.name COLLATE NOCASE, w.position`
    )
    .all(...(courseId ? [courseId] : [])) as { weekId: string; course: string; label: string }[]
}

/**
 * The server's summary of a week (what /api/mine shows), worked out from your
 * copy and compared: for weeks published before their content hash was kept.
 */
function sameAsPublished(weekId: string, remote: MarketWeek): boolean {
  const d = getDb()
  const label = (d.prepare('SELECT label FROM weeks WHERE id = ?').get(weekId) as { label: string }).label.replace(/\s+/g, ' ').trim()
  const topics = d.prepare("SELECT COUNT(*) n, COALESCE(SUM(status = 'ready'), 0) ready FROM topics WHERE week_id = ?").get(weekId) as { n: number; ready: number }
  const cards = d.prepare('SELECT COUNT(*) n FROM cards c JOIN weeks w ON w.deck_id = c.deck_id WHERE w.id = ?').get(weekId) as { n: number }
  const files = (d.prepare('SELECT name, path FROM course_files WHERE week_id = ? ORDER BY position').all(weekId) as { name: string; path: string }[]).map((f) => {
    let size = -1
    try {
      size = statSync(f.path).size
    } catch {
      /* missing: never the same */
    }
    return `${f.name}|${size}`
  })
  return (
    label === remote.label &&
    topics.n === remote.topicCount &&
    topics.ready === remote.writtenCount &&
    cards.n === remote.cardCount &&
    files.join('\n') === remote.files.map((f) => `${f.name}|${f.size}`).join('\n')
  )
}

/**
 * Every week that can be published (or one course's), and whether it needs
 * uploading: 'new' (not on the marketplace, or taken down there since),
 * 'changed' since you published it, or 'same' (up to date, so it's skipped).
 */
export async function publishPlan(courseId?: string): Promise<PublishableWeek[]> {
  const plan = await ownState(publishableWeeks(courseId))
  // Weeks that came from the marketplace, and weeks someone else has already published: picked out so they aren't uploaded twice.
  const imported = new Set([...getSetting<string[]>(IMPORTED_WEEKS_SETTING, []), ...Object.values(added()).map((a) => a.weekId)])
  const others = await othersOnMarket(plan.map((w) => w.weekId)).catch(() => new Map<string, PublishableWeek['onMarket']>())
  return plan.map((w) => ({ ...w, added: imported.has(w.weekId), onMarket: others.get(w.weekId) ?? null }))
}

/**
 * For each of these weeks, the best copy of the same week number of the same
 * course that someone else has published (not one published from here).
 */
async function othersOnMarket(weekIds: string[]): Promise<Map<string, PublishableWeek['onMarket']>> {
  const out = new Map<string, PublishableWeek['onMarket']>()
  if (!weekIds.length) return out
  const d = getDb()
  const info = d.prepare('SELECT w.id, w.label, c.id courseId, c.name, c.module FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?')
  const weeks = weekIds.map((id) => info.get(id) as { id: string; label: string; courseId: string; name: string; module: string })
  const fromHere = new Set(Object.values(published()))
  const all = await listCourses()
  const full = new Map<string, MarketWeek[]>()
  for (const w of weeks) {
    const n = weekNumber(w.label)
    if (n === null) continue
    const courses = all.filter((m) => sameCourse({ name: w.name, module: w.module }, { name: m.name, module: m.module }))
    let best: MarketWeek | null = null
    for (const m of courses) {
      if (!full.has(m.id)) full.set(m.id, (await getCourse(m.id)).weeks)
      for (const r of full.get(m.id)!) {
        if (r.mine || fromHere.has(r.id) || weekNumber(r.label) !== n) continue
        if (!best || r.writtenCount > best.writtenCount) best = r
      }
    }
    if (best) out.set(w.id, { by: best.authors?.length ? best.authors.join(', ') : best.author, written: best.writtenCount, topics: best.topicCount })
  }
  return out
}

/** New, changed or the same as what you published. */
async function ownState(weeks: { weekId: string; course: string; label: string }[]): Promise<PublishableWeek[]> {
  const on = published()
  if (!weeks.some((w) => on[w.weekId])) return weeks.map((w) => ({ ...w, state: 'new' as const }))
  // What's actually on the site now: a week taken down there needs publishing again.
  const remote = new Map((await mine()).map((w) => [w.id, w]))
  const hashes = publishedHashes()
  return weeks.map((w): PublishableWeek => {
    const r = on[w.weekId] ? remote.get(on[w.weekId]) : undefined
    if (!r) return { ...w, state: 'new' }
    const hash = weekContentHash(w.weekId, testsForWeek(w.weekId))
    if (hashes[w.weekId]) return { ...w, state: hashes[w.weekId] === hash ? 'same' : 'changed' }
    // Published before hashes were kept: compare with what the site has, and remember it from now on.
    if (!sameAsPublished(w.weekId, r)) return { ...w, state: 'changed' }
    setPublishedHash(w.weekId, hash)
    return { ...w, state: 'same' }
  })
}

/** Publish several weeks one after another. One failing doesn't stop the rest. */
export async function publishMany(weeks: { weekId: string; course: string; label: string }[], ctx: JobContext): Promise<{ published: number; failed: string[] }> {
  const failed: string[] = []
  let published = 0
  for (const [i, w] of weeks.entries()) {
    if (ctx.signal.aborted) throw new Error('Cancelled')
    const name = `${w.course} · ${w.label}`
    ctx.progress(`Publishing ${i + 1} of ${weeks.length}: ${name}`)
    ctx.live?.({ stage: `Publishing ${name}…`, percent: i / weeks.length })
    try {
      await publish(w.weekId)
      published++
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message}`)
    }
  }
  if (!published && failed.length) throw new Error(failed[0])
  ctx.progress(`Published ${published} week${published === 1 ? '' : 's'}${failed.length ? `; ${failed.length} didn’t go: ${failed.join('; ')}` : ''}`)
  return { published, failed }
}

/** Report someone's week to the marketplace's admins. */
export async function report(remoteWeekId: string, reason: string, note: string): Promise<void> {
  await request(`/api/weeks/${remoteWeekId}/report`, json({ reason, note }))
}

/** The marketplace admin's message for everyone, if there is one (no key needed). */
export async function announcement(): Promise<{ id: string; text: string; level: 'info' | 'warn'; link: string | null } | null> {
  const url = marketUrl()
  if (!url) return null
  try {
    const res = await fetch(`${url}/api/announcement`, { signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'Studywise' } })
    if (!res.ok) return null
    return ((await res.json()) as { announcement: Awaited<ReturnType<typeof announcement>> }).announcement ?? null
  } catch {
    return null
  }
}

/**
 * The server's terms of use and whether this account has accepted them; null when
 * the marketplace isn't connected, can't be reached, or has no terms (an older server).
 */
export async function terms(): Promise<MarketTerms | null> {
  const a = marketAuth()
  if (!a) return null
  try {
    const res = await fetch(`${a.url}/api/terms`, { signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${a.key}`, 'user-agent': 'Studywise' } })
    if (!res.ok) return null
    const d = (await res.json()) as { version?: string; url?: string; accepted?: boolean | null }
    return d.version && d.url ? { needed: d.accepted === false, version: d.version, url: d.url } : null
  } catch {
    return null
  }
}

/** Accept the version of the terms you were shown. */
export async function acceptTerms(version: string): Promise<void> {
  await request('/api/terms', json({ accept: true, version }))
}

export async function remove(remoteWeekId: string): Promise<void> {
  await request(`/api/weeks/${encodeURIComponent(remoteWeekId)}`, { method: 'DELETE' })
  forgetRemote(remoteWeekId)
}

/**
 * Take down whichever of these weeks are on the marketplace. Not connected, or
 * nothing published: nothing to do. One failing doesn't stop the rest.
 */
async function takeDown(weekIds: string[]): Promise<{ removed: number; failed: string[] }> {
  const on = published()
  const remote = weekIds.filter((w) => on[w]).map((w) => on[w])
  const failed: string[] = []
  let removed = 0
  if (!remote.length || !isReady()) return { removed, failed: remote.length ? ['Not connected to the marketplace'] : [] }
  for (const id of remote) {
    try {
      await remove(id)
      removed++
    } catch (e) {
      // Already gone from the site: just forget it.
      if (e instanceof MarketError && e.status === 404) {
        forgetRemote(id)
        removed++
      } else failed.push((e as Error).message)
    }
  }
  return { removed, failed }
}

export interface VisibilityResult {
  /** Weeks taken down from the marketplace because they're now private. */
  removed: number
  /** Why some couldn't be taken down (they're still on the marketplace). */
  failed: string[]
}

/** Make a week public or private. Going private takes it down if it's published. */
export async function setWeekVisibility(weekId: string, isPrivate: boolean): Promise<VisibilityResult> {
  setWeekPrivate(weekId, isPrivate)
  if (isPrivate) {
    clearTimeout(pending.get(weekId))
    pending.delete(weekId)
    return takeDown([weekId])
  }
  queueAutoPublish(weekId)
  return { removed: 0, failed: [] }
}

/** Make a course public or private. Going private takes down every week of it that's published. */
export async function setCourseVisibility(courseId: string, isPrivate: boolean): Promise<VisibilityResult> {
  setCoursePrivate(courseId, isPrivate)
  const weekIds = (getDb().prepare('SELECT id FROM weeks WHERE course_id = ?').all(courseId) as { id: string }[]).map((r) => r.id)
  if (isPrivate) {
    for (const w of weekIds) {
      clearTimeout(pending.get(w))
      pending.delete(w)
    }
    return takeDown(weekIds)
  }
  for (const w of weekIds) queueAutoPublish(w)
  return { removed: 0, failed: [] }
}

/** A published week's .studyweek bytes. */
async function downloadBytes(remoteWeekId: string): Promise<Buffer> {
  const res = await send(`/api/weeks/${encodeURIComponent(remoteWeekId)}/file`, { timeoutMs: 10 * 60_000 })
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Merges published weeks (and any extra copies you have) into one and sends it
 * to the marketplace, which swaps those weeks for it for everyone. One id with
 * extra copies merges them into that (already merged) week.
 */
async function mergeInto(remoteIds: string[], extra: Buffer[] = [], ctx?: JobContext): Promise<{ week: MarketWeek; replaced: string[] }> {
  const copies: Buffer[] = []
  for (const [i, id] of remoteIds.entries()) {
    if (ctx?.signal.aborted) throw new Error('Cancelled')
    ctx?.progress(`Downloading copy ${i + 1} of ${remoteIds.length}`)
    ctx?.live?.({ stage: `Downloading copy ${i + 1} of ${remoteIds.length}…`, percent: (i / remoteIds.length) * 0.6 })
    copies.push(await downloadBytes(id))
  }
  ctx?.progress('Merging')
  const all = [...copies, ...extra]
  // Dry runs first: the AI combines the copies' notes (everything from each, repeats taken out), then spots
  // questions that ask the same thing in other words. Without AI it merges as before.
  ctx?.live?.({ stage: 'Combining notes…', percent: 0.62 })
  const first = await mergeWeekZips(all, { dryRun: true })
  const plan = await planMerge((planner, judge) => mergeWeekZips(all, { planner, judge, dryRun: true }), {
    module: first.json.course.module || first.json.course.name,
    signal: ctx?.signal,
    onProgress: (stage) => ctx?.live?.({ stage, percent: 0.66 })
  })
  if (plan.combined) ctx?.progress(`Combined the notes of ${plan.combined} section${plan.combined === 1 ? '' : 's'} both copies had`)
  if (plan.repeats) ctx?.progress(`${plan.repeats} question${plan.repeats === 1 ? '' : 's'} asked the same thing; the fuller one of each is kept`)
  ctx?.live?.({ stage: 'Merging topics, questions and flashcards…', percent: 0.74 })
  const { bytes } = await mergeWeekZips(all, { judge: plan.judge, planner: plan.planner })
  ctx?.progress('Uploading the merged week')
  ctx?.live?.({ stage: 'Uploading the merged week…', percent: 0.8 })
  try {
    return await request<{ week: MarketWeek; replaced: string[] }>(`/api/weeks/merge?ids=${remoteIds.map(encodeURIComponent).join(',')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: new Uint8Array(bytes),
      timeoutMs: 10 * 60_000,
      onUpload: ctx && ((f) => ctx.live?.({ stage: f < 1 ? `Uploading the merged week (${Math.round(f * 100)}%)…` : 'Saving it on the marketplace…', percent: 0.8 + 0.18 * f }))
    })
  } catch (e) {
    // An older marketplace without merging answers its plain "Not found".
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message))
      throw new Error(`${new URL(marketUrl()).host} can’t merge weeks yet: it needs updating to the latest studywise-server. Ask whoever runs it.`)
    throw e
  }
}

/**
 * Several published copies of the same week (different people's) become one
 * for everyone: everything from each, repeats taken out (see weekMerge). What
 * this device remembers about the copies (added, published) follows the
 * merged week.
 */
export async function mergeRemote(remoteIds: string[], ctx: JobContext): Promise<{ week: MarketWeek }> {
  const ids = [...new Set(remoteIds)]
  if (ids.length < 2) throw new Error('Pick at least two copies to merge.')
  const r = await mergeInto(ids, [], ctx)
  const gone = new Set(r.replaced ?? ids)
  const a = added()
  const next = { ...a }
  for (const id of gone) if (a[id] && !next[r.week.id]) next[r.week.id] = a[id]
  setSetting(ADDED_SETTING, next)
  // Your own copy now lives in the merged week; publishing that week again merges into it (the site says where).
  const on = published()
  setSetting(PUBLISHED_SETTING, Object.fromEntries(Object.entries(on).map(([w, remote]) => [w, gone.has(remote) ? r.week.id : remote])))
  for (const [w, remote] of Object.entries(on)) if (gone.has(remote)) setPublishedHash(w, null)
  ctx.meta({ marketMerged: r.week.id })
  ctx.progress(`Merged ${ids.length} copies into one week, by ${(r.week.authors ?? [r.week.author]).join(', ')}`)
  return { week: r.week }
}

/**
 * Your writing goes into someone else's published week (a week they asked to
 * have finished): your copy is merged into theirs on the marketplace, credited
 * to both of you, so everyone who added it gets the update.
 */
export async function contributeTo(remoteWeekId: string, weekId: string, ctx?: JobContext): Promise<MarketWeek> {
  const { bytes } = await weekZip(weekId)
  return (await mergeInto([remoteWeekId], [bytes], ctx)).week
}

/** The marketplace week a week of yours is a copy of (you added it, or published it), or null. */
export function linkedRemoteWeek(weekId: string): string | null {
  return Object.entries(copies()).find(([, c]) => c.weekId === weekId)?.[0] ?? null
}

/**
 * Put your week's coding walkthrough on the marketplace: into the marketplace
 * week it's a copy of (or the one given, for a week that isn't linked), when
 * that week has none. A week merged since is followed by the marketplace.
 */
export async function shareWalkthrough(weekId: string, remoteWeekId?: string): Promise<MarketWeek> {
  const remote = remoteWeekId ?? linkedRemoteWeek(weekId)
  if (!remote) throw new Error('This week isn’t on the marketplace. Publish it: its walkthrough goes with it.')
  return addWalkthroughTo(remote, weekId)
}

export const autoWalkthroughsOn = () => getSetting<boolean>(AUTO_WALKTHROUGHS_SETTING, true) !== false
const walksShared = () => getSetting<Record<string, string>>(WALKTHROUGHS_SHARED_SETTING, {})
/** Weeks looked for this session that aren't on the marketplace: not looked for again until the app restarts. */
const walkNoTarget = new Set<string>()
let sharingWalks = false

/**
 * Your public weeks with a coding walkthrough of their own go on the
 * marketplace by themselves: into the marketplace week each is a copy of
 * (added or published), else the same week someone else published, when that
 * week has none. Each week once: one whose marketplace week had a walkthrough
 * already is noted too. Weeks that aren't on the marketplace are left alone.
 */
async function autoShareWalkthroughs(): Promise<number> {
  if (sharingWalks || !autoWalkthroughsOn() || !isReady()) return 0
  const done = walksShared()
  const rows = getDb()
    .prepare('SELECT w.id, w.label, c.name course FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.walkthrough IS NOT NULL AND w.private = 0 AND c.private = 0')
    .all() as { id: string; label: string; course: string }[]
  const todo = rows.filter((r) => !done[r.id] && !walkNoTarget.has(r.id))
  if (!todo.length) return 0
  sharingWalks = true
  let shared = 0
  try {
    for (const r of todo) {
      let remote = linkedRemoteWeek(r.id)
      if (!remote) {
        // The same week someone else published, without a walkthrough (the closest, same week number first).
        const same = (await similar(r.id)).filter((m) => m.sameWeek || m.score >= 0.5)
        const free = same.filter((m) => !m.week.walkthrough?.steps).sort((a, b) => Number(b.sameWeek) - Number(a.sameWeek) || b.score - a.score || b.week.writtenCount - a.week.writtenCount)[0]
        if (!free) {
          if (same.length) setSetting(WALKTHROUGHS_SHARED_SETTING, { ...walksShared(), [r.id]: same[0].week.id })
          else walkNoTarget.add(r.id)
          continue
        }
        remote = free.week.id
      }
      try {
        const w = await addWalkthroughTo(remote, r.id)
        shared++
        console.log(`Put the coding walkthrough of ${r.course} · ${r.label} on the marketplace`)
        setSetting(WALKTHROUGHS_SHARED_SETTING, { ...walksShared(), [r.id]: w.id })
      } catch (e) {
        // Has one already (or the week's gone): noted, so it isn't tried again. Anything else: tried next time.
        if (e instanceof MarketError && (e.status === 409 || e.status === 404)) setSetting(WALKTHROUGHS_SHARED_SETTING, { ...walksShared(), [r.id]: remote })
        else console.warn(`Couldn’t put the coding walkthrough of ${r.course} · ${r.label} on the marketplace: ${(e as Error).message}`)
      }
    }
  } finally {
    sharingWalks = false
  }
  return shared
}

/** Add the coding walkthrough of your copy of a published week to that week on the marketplace (one asked for, or your own week's). */
export async function addWalkthroughTo(remoteWeekId: string, weekId: string): Promise<MarketWeek> {
  const row = getDb().prepare('SELECT walkthrough FROM weeks WHERE id = ?').get(weekId) as { walkthrough: string | null } | undefined
  if (!row?.walkthrough) throw new Error('That week has no coding walkthrough to add.')
  try {
    return (await request<{ week: MarketWeek }>(`/api/weeks/${encodeURIComponent(remoteWeekId)}/walkthrough`, { ...json({ walkthrough: row.walkthrough }), timeoutMs: 5 * 60_000 })).week
  } catch (e) {
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message)) throw new Error(`${new URL(marketUrl()).host} can’t take coding walkthroughs yet: it needs updating to the latest studywise-server.`)
    throw e
  }
}

/** Put a topic's handout into a published week, when that topic there has none (409 when it has). */
export async function addHandoutTo(remoteWeekId: string, topicId: string): Promise<void> {
  const row = getDb().prepare('SELECT handout, content, plan FROM topics WHERE id = ?').get(topicId) as { handout: string | null; content: string | null; plan: string } | undefined
  const handout = sharedHandout(row?.handout)
  if (!row || !handout) throw new Error('That topic has no handout to add.')
  const title = ((row.content && (JSON.parse(row.content) as { title?: string }).title) || (JSON.parse(row.plan) as { title: string }).title).trim()
  try {
    await request(`/api/weeks/${encodeURIComponent(remoteWeekId)}/handout`, { ...json({ topic: title, handout }), timeoutMs: 5 * 60_000 })
  } catch (e) {
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message)) throw new Error(`${new URL(marketUrl()).host} can’t take handouts yet: it needs updating to the latest studywise-server.`)
    throw e
  }
}

/** A handout you've just written goes into the marketplace week yours is a copy of, when that has none (Settings: the same switch as coding walkthroughs). */
export async function shareHandout(topicId: string): Promise<void> {
  if (!autoWalkthroughsOn() || !isReady()) return
  const t = getDb().prepare('SELECT week_id FROM topics WHERE id = ?').get(topicId) as { week_id: string } | undefined
  const remote = t && !isWeekPrivate(t.week_id) && linkedRemoteWeek(t.week_id)
  if (!remote) return
  try {
    await addHandoutTo(remote, topicId)
  } catch (e) {
    // It has one, or the topic (or week) isn't there.
    if (!(e instanceof MarketError && (e.status === 409 || e.status === 404))) throw e
  }
}

/** Download a published week to a temporary .studyweek file, to import like a shared week. */
export async function download(remoteWeekId: string): Promise<string> {
  const res = await send(`/api/weeks/${encodeURIComponent(remoteWeekId)}/file`, { timeoutMs: 10 * 60_000 })
  // Which version this is, by the marketplace's clock (recordAdded).
  const version = res.headers.get('x-updated-at')
  if (version && !Number.isNaN(Date.parse(version))) downloadedVersions.set(remoteWeekId, version)
  const bytes = new Uint8Array(await res.arrayBuffer())
  // The website has no disk: held in memory under a name that stands for the file.
  if (!weekFilesOnDisk()) return holdWeek(bytes)
  const dir = join(tmpdir(), 'studywise-market')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${remoteWeekId.replace(/[^\w-]/g, '')}.studyweek`)
  writeFileSync(file, bytes)
  return file
}

/** Done with a downloaded week: the temporary file goes (or the bytes held in memory). */
export function discardDownload(file: string): void {
  dropHeldWeek(file)
  rmSync(file, { force: true })
}

const added = () => getSetting<Record<string, { weekId: string; at: string }>>(ADDED_SETTING, {})

/** The version (the marketplace's updatedAt) of each week last downloaded, when the marketplace says. */
const downloadedVersions = new Map<string, string>()

/**
 * Brings a week you added up to date with the marketplace's newer version, in
 * place (course.updateWeekFrom): the new notes, questions, flashcards and
 * files, with your progress and card reviews kept. No AI. `levels`: the levels
 * of detail to bring in (every level when missing).
 */
export async function updateFromMarket(
  remoteWeekId: string,
  opts: { mine: boolean; marketCourseId?: string; levels?: string[]; version?: string }
): Promise<Awaited<ReturnType<typeof updateWeekFrom>> & { week: string; course: string; fellBack: number }> {
  const copy = copies()[remoteWeekId]
  if (!copy) throw new Error('You don’t have this week any more. Add it instead.')
  const file = await download(remoteWeekId)
  try {
    const fresh = await importWeek(file, { courseId: copy.courseId }, { levels: opts.levels })
    let r: Awaited<ReturnType<typeof updateWeekFrom>>
    try {
      r = await updateWeekFrom(copy.weekId, fresh.weekId)
    } catch (e) {
      // Nothing was changed (it checks first): the downloaded copy goes again, with the notes importing it made.
      if (getDb().prepare('SELECT 1 FROM weeks WHERE id = ?').get(fresh.weekId)) {
        for (const n of getDb().prepare('SELECT note_id FROM topics WHERE week_id = ? AND note_id IS NOT NULL').all(fresh.weekId) as { note_id: string }[]) deleteNote(n.note_id)
        deleteWeek(fresh.weekId)
      }
      throw e
    } finally {
      setSetting(IMPORTED_WEEKS_SETTING, getSetting<string[]>(IMPORTED_WEEKS_SETTING, []).filter((id) => id !== fresh.weekId))
    }
    recordAdded(remoteWeekId, copy.weekId, opts.mine, opts.marketCourseId, opts.version)
    return { ...r, week: copy.week, course: copy.course, fellBack: fresh.fellBack }
  } finally {
    discardDownload(file)
  }
}

/**
 * A marketplace week went into one of your weeks. Your own (published from
 * another device or with another key) is linked to what you published: it's
 * yours, so publishing it from here updates the same marketplace week rather
 * than adding a second, and it can be published automatically.
 */
export function recordAdded(remoteWeekId: string, weekId: string, mine: boolean, marketCourseId?: string, version?: string): void {
  // When you added it, but never before the version you got: a computer whose clock is
  // behind the marketplace's would otherwise see the same version as newer, and update
  // to it again on every launch.
  const now = new Date().toISOString()
  const v = version ?? downloadedVersions.get(remoteWeekId)
  downloadedVersions.delete(remoteWeekId)
  const at = v && Date.parse(v) > Date.parse(now) ? new Date(v).toISOString() : now
  setSetting(ADDED_SETTING, { ...added(), [remoteWeekId]: { weekId, at } })
  if (marketCourseId) linkCourse(marketCourseId, weekId)
  if (!mine) return
  setSetting(PUBLISHED_SETTING, { ...published(), [weekId]: remoteWeekId })
  setSetting(IMPORTED_WEEKS_SETTING, getSetting<string[]>(IMPORTED_WEEKS_SETTING, []).filter((id) => id !== weekId))
}

/**
 * Weeks of yours were merged into `targetId` (course.mergeWeeks): what the
 * marketplace remembers about them now points at the merged week. A merged
 * week that wasn't published takes over one of the others' published copy, so
 * publishing it updates that one; it counts as changed, so it goes up again.
 */
/** Copies of a course were merged into `targetId`: marketplace courses that went into a copy go into it now. */
export function recordCoursesMerged(targetId: string, otherIds: string[]): void {
  const gone = new Set(otherIds)
  setSetting(LINKS_SETTING, Object.fromEntries(Object.entries(links()).map(([market, course]) => [market, gone.has(course) ? targetId : course])))
}

export function recordWeeksMerged(targetId: string, otherIds: string[]): void {
  const gone = new Set(otherIds)
  setSetting(ADDED_SETTING, Object.fromEntries(Object.entries(added()).map(([remote, a]) => [remote, gone.has(a.weekId) ? { ...a, weekId: targetId } : a])))
  const on = published()
  const takeOver = on[targetId] ?? otherIds.map((id) => on[id]).find(Boolean)
  const next = Object.fromEntries(Object.entries(on).filter(([w]) => !gone.has(w)))
  if (takeOver) next[targetId] = takeOver
  setSetting(PUBLISHED_SETTING, next)
  setSetting(PUBLISHED_HASH_SETTING, Object.fromEntries(Object.entries(publishedHashes()).filter(([w]) => w !== targetId && !gone.has(w))))
  const imported = getSetting<string[]>(IMPORTED_WEEKS_SETTING, [])
  if (imported.some((id) => gone.has(id))) setSetting(IMPORTED_WEEKS_SETTING, [...new Set([...imported.filter((id) => !gone.has(id)), targetId])])
}

const links = () => getSetting<Record<string, string>>(LINKS_SETTING, {})

/** Remember that this marketplace course's weeks go into the course this week of yours is in. */
function linkCourse(marketCourseId: string, weekId: string): void {
  const w = getDb().prepare('SELECT course_id FROM weeks WHERE id = ?').get(weekId) as { course_id: string } | undefined
  if (w && links()[marketCourseId] !== w.course_id) setSetting(LINKS_SETTING, { ...links(), [marketCourseId]: w.course_id })
}

/**
 * Which of your courses each marketplace course goes into, so adding more of
 * it doesn't ask again: the course you last added (or published) its weeks
 * from, else the course holding a week of it you already have (from before
 * this was remembered). Courses you've since deleted don't count.
 */
export async function linkedCourses(marketCourseIds: string[]): Promise<Record<string, string>> {
  const exists = getDb().prepare('SELECT 1 FROM courses WHERE id = ?')
  const known = links()
  const out: Record<string, string> = {}
  let have: Record<string, MarketCopy> | null = null
  for (const mc of marketCourseIds) {
    if (known[mc] && exists.get(known[mc])) {
      out[mc] = known[mc]
      continue
    }
    have ??= copies()
    if (!Object.keys(have).length) continue
    const remote = await getCourse(mc).catch(() => null)
    const copy = remote?.weeks.map((w) => have![w.id]).find(Boolean)
    if (copy) out[mc] = copy.courseId
  }
  return out
}

/** What's new for one marketplace course you've added from (see MarketNews); null when nothing is. */
function newsFor(remote: MarketCourseFull, courseId: string, have: Record<string, MarketCopy>, seen: Record<string, string>, updating: Set<string>): MarketNews['courses'][number] | null {
  const local = localCourse(courseId)
  const unseen = (w: MarketWeek) => seen[w.id] !== w.updatedAt
  // The weeks "Download missing weeks" would add (one version of each).
  const plan = planAdd(remote.weeks, local.weeks.map((w) => ({ id: w.id, label: w.label, topics: w.topics.length })), have, courseId, 'missing')
  const newWeeks = plan.items.filter((i) => unseen(i.week)).map((i) => ({ id: i.week.id, label: i.week.label }))
  // Ones updating themselves aren't news.
  const updated = remote.weeks.filter((w) => have[w.id]?.courseId === courseId && isOutdated(w, have[w.id]) && unseen(w) && !updating.has(w.id)).map((w) => ({ id: w.id, label: w.label }))
  return newWeeks.length || updated.length ? { marketCourseId: remote.id, name: remote.name, courseId, newWeeks, updated } : null
}

/** What's new on the marketplace for the courses you've added from it. Nothing (rather than an error) when it can't be reached. */
export async function news(): Promise<MarketNews> {
  if (!isReady()) return { courses: [], count: 0 }
  // Before anything's looked at, not just before it's changed: what to update is worked out from the library.
  const upToDate = await syncedFirst()
  const have = copies()
  const seen = getSetting<Record<string, string>>(NEWS_SEEN_SETTING, {})
  const exists = getDb().prepare('SELECT 1 FROM courses WHERE id = ?')
  const out: MarketNews['courses'] = []
  const toUpdate: { w: MarketWeek; copy: MarketCopy }[] = []
  const testsToAdd: NewTest[] = []
  const walksToPull: WalkToPull[] = []
  const seenCourses = new Set<string>()
  for (const [marketCourseId, courseId] of Object.entries(links())) {
    if (!exists.get(courseId)) continue
    const remote = await getCourse(marketCourseId).catch(() => null)
    if (!remote) continue
    seenCourses.add(marketCourseId)
    walksToPull.push(...walksFor(remote, have))
    if (upToDate && autoUpdateOn())
      for (const w of remote.weeks) {
        const copy = have[w.id]
        if (copy?.courseId === courseId && isOutdated(w, copy) && autoTried.get(w.id) !== w.updatedAt && failedTries()[w.id] !== w.updatedAt) toUpdate.push({ w, copy })
      }
    const n = newsFor(remote, courseId, have, seen, new Set(toUpdate.map((u) => u.w.id)))
    if (n) out.push(n)
    if (upToDate && autoTestsOn()) testsToAdd.push(...newTestsOf(remote, courseId))
  }
  // Courses you publish to but haven't added from: only your own weeks' walkthroughs to look for.
  for (const [courseId, marketCourseId] of Object.entries(getSetting<Record<string, string>>(PUBLISHED_COURSES_SETTING, {}))) {
    if (seenCourses.has(marketCourseId) || !exists.get(courseId)) continue
    seenCourses.add(marketCourseId)
    const remote = await getCourse(marketCourseId).catch(() => null)
    if (remote) walksToPull.push(...walksFor(remote, have))
  }
  const result = { courses: out, count: out.reduce((k, c) => k + c.newWeeks.length + c.updated.length, 0) }
  if (!upToDate) return result
  autoUpdate(toUpdate)
  autoAddTests(await notYours(testsToAdd))
  pullWalkthroughs(walksToPull)
  void autoShareWalkthroughs().catch((e) => console.warn(`Couldn’t put coding walkthroughs on the marketplace: ${(e as Error).message}`))
  return result
}

export const autoUpdateOn = () => getSetting<boolean>(AUTO_UPDATE_SETTING, true) !== false
let autoUpdating = false
/** Versions already updated to, or that wouldn't update (by marketplace week): not tried again until there's a newer one (even when this computer's clock is behind). */
const autoTried = new Map<string, string>()
/** Versions that wouldn't update, kept across launches (this device only), so one that fails isn't tried again every time the app opens. */
const AUTO_FAILED_SETTING = 'market.autoUpdateFailed'
const failedTries = () => getSetting<Record<string, string>>(AUTO_FAILED_SETTING, {})

/** The levels of detail a week of yours has, so an update brings in the same ones (every level when it has no topics). */
function levelsOf(weekId: string): string[] | undefined {
  const rows = getDb().prepare('SELECT level, versions FROM topics WHERE week_id = ?').all(weekId) as { level: string | null; versions: string | null }[]
  const out = new Set<string>()
  for (const r of rows) {
    out.add(r.level || 'standard')
    try {
      for (const l of Object.keys((JSON.parse(r.versions ?? '{}') as Record<string, unknown>) ?? {})) out.add(l)
    } catch {
      // Unreadable: its own level is enough.
    }
  }
  return out.size ? [...out] : undefined
}

/**
 * Weeks you added that have a newer version on the marketplace (a test added,
 * topics written, fixes): updated in place, one after another, as a job. Your
 * progress and card reviews stay (updateFromMarket).
 */
function autoUpdate(items: { w: MarketWeek; copy: MarketCopy }[]): void {
  if (autoUpdating || !items.length) return
  autoUpdating = true
  const title = items.length === 1 ? `Update ${items[0].copy.course} · ${items[0].copy.week}` : `Update ${items.length} weeks from the marketplace`
  startJob('other', title, async (ctx) => {
    let updated = 0
    const failed: string[] = []
    try {
      for (const { w, copy } of items) {
        if (ctx.signal.aborted) break
        ctx.progress(`Updating ${copy.course} · ${copy.week}…`)
        autoTried.set(w.id, w.updatedAt)
        try {
          await updateFromMarket(w.id, { mine: w.mine, marketCourseId: w.courseId, levels: levelsOf(copy.weekId), version: w.updatedAt })
          updated++
          ctx.meta({ marketUpdated: updated })
        } catch (e) {
          failed.push(`${copy.week}: ${(e as Error).message}`)
          setSetting(AUTO_FAILED_SETTING, { ...failedTries(), [w.id]: w.updatedAt })
        }
      }
    } finally {
      autoUpdating = false
    }
    if (!updated && failed.length) throw new Error(`Couldn’t update ${failed.join('; ')}`)
    return { updated, failed }
  })
}

export const autoTestsOn = () => getSetting<boolean>(AUTO_TESTS_SETTING, true) !== false
const autoTestsDone = () => getSetting<Record<string, string>>(AUTO_TESTS_DONE_SETTING, {})
const testKey = (marketCourseId: string, testId: string, author: string | null | undefined) => `${marketCourseId}:${testId}:${author ?? ''}`
type NewTest = { marketCourseId: string; courseId: string; id: string; author?: string; name: string; cram: boolean }
let autoAddingTests = false

/**
 * The tests and cram papers kept with a marketplace course that haven't come
 * into your course yet: not added (by hand or automatically) before. One you
 * had already is noted, so deleting it later doesn't bring it back.
 */
function newTestsOf(remote: MarketCourseFull, courseId: string): NewTest[] {
  const tests = remote.tests ?? []
  if (!tests.length) return []
  const done = autoTestsDone()
  const have = addedCourseTests(remote.id)
  const had: Record<string, string> = {}
  const out: NewTest[] = []
  for (const t of tests) {
    const key = testKey(remote.id, t.id, t.author)
    if (done[key]) continue
    if (have[`${t.id}:${t.author ?? ''}`]) had[key] = new Date().toISOString()
    else out.push({ marketCourseId: remote.id, courseId, id: t.id, author: t.author, name: t.name, cram: t.kind === 'cram' })
  }
  if (Object.keys(had).length) setSetting(AUTO_TESTS_DONE_SETTING, { ...done, ...had })
  return out
}

/** Without your own: when your devices share a library they come by syncing, and from the marketplace they'd be second copies. */
async function notYours(items: NewTest[]): Promise<NewTest[]> {
  if (!items.length || !librarySyncs()) return items
  const me = await request<{ user?: { name: string } }>('/api/app/me').then((r) => r.user?.name, () => undefined)
  // Can't tell whose they are: next time.
  return me ? items.filter((t) => t.author !== me) : []
}

/** New tests and cram papers from courses you've added from, into your courses, as a job. Each is tried once: one that can't be added isn't tried again. */
function autoAddTests(items: NewTest[]): void {
  if (autoAddingTests || !items.length) return
  autoAddingTests = true
  const title = items.length === 1 ? `Add ${items[0].name} from the marketplace` : `Add ${items.length} new tests from the marketplace`
  startJob('other', title, async (ctx) => {
    let added = 0
    const failed: string[] = []
    try {
      for (const t of items) {
        if (ctx.signal.aborted) break
        ctx.progress(`Adding ${t.name}…`)
        try {
          added += await addCourseTest(t.marketCourseId, t.id, t.courseId, t.author)
        } catch (e) {
          failed.push(`${t.name}: ${(e as Error).message}`)
        }
        setSetting(AUTO_TESTS_DONE_SETTING, { ...autoTestsDone(), [testKey(t.marketCourseId, t.id, t.author)]: new Date().toISOString() })
      }
    } finally {
      autoAddingTests = false
    }
    if (!added && failed.length) throw new Error(`Couldn’t add ${failed.join('; ')}`)
    return { added, failed }
  })
}

type WalkToPull = { remoteId: string; weekId: string; label: string; version: string }
/** Versions already looked at this session (by marketplace week), so one that can't be brought in isn't fetched every check. */
const walksTried = new Map<string, string>()
let pullingWalks = false

/**
 * Your own published weeks that someone wrote a coding walkthrough for (asked
 * for on the marketplace) while yours has none. Weeks you added come up to
 * date by updating instead.
 */
function walksFor(remote: MarketCourseFull, have: Record<string, MarketCopy>): WalkToPull[] {
  const d = getDb()
  const noWalk = (weekId: string) => !(d.prepare('SELECT walkthrough FROM weeks WHERE id = ?').get(weekId) as { walkthrough: string | null } | undefined)?.walkthrough
  return remote.weeks
    .filter((w) => have[w.id]?.how === 'published' && walksTried.get(w.id) !== w.updatedAt)
    .filter((w) => (w.walkthrough?.steps && noWalk(have[w.id].weekId)) || w.topics.some((t) => t.handout && missingHandouts(have[w.id].weekId, t.title).length))
    .map((w) => ({ remoteId: w.id, weekId: have[w.id].weekId, label: `${have[w.id].course} · ${have[w.id].week}`, version: w.updatedAt }))
}

const topicName = (t: { content?: unknown; plan?: unknown }): string => {
  const title = (v: unknown) => (typeof v === 'string' && v ? ((JSON.parse(v) as { title?: string } | null)?.title ?? '') : '')
  return title(t.content) || title(t.plan)
}
/** A week's topics with this title, and whether they have a handout. */
export function topicsNamed(weekId: string, title: string): { id: string; handout: boolean }[] {
  const same = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
  return (getDb().prepare('SELECT id, content, plan, handout FROM topics WHERE week_id = ?').all(weekId) as { id: string; content: string | null; plan: string; handout: string | null }[]).filter((t) => same(topicName(t)) === same(title)).map((t) => ({ id: t.id, handout: !!t.handout }))
}

/** The ones that could take the marketplace's handout: they have none, and it isn't because you deleted it. */
export function missingHandouts(weekId: string, title: string): string[] {
  const deleted = new Set(getSetting<string[]>(HANDOUTS_DELETED_SETTING, []))
  return topicsNamed(weekId, title).flatMap((t) => (t.handout || deleted.has(t.id) ? [] : [t.id]))
}

/** Bring those walkthroughs into your weeks (just the walkthrough: your notes and progress aren't touched), as a job. */
function pullWalkthroughs(items: WalkToPull[]): void {
  if (pullingWalks || !items.length) return
  pullingWalks = true
  startJob('other', items.length === 1 ? `Add what others wrote for ${items[0].label}` : `Add what others wrote for ${items.length} of your weeks`, async (ctx) => {
    let added = 0
    try {
      for (const it of items) {
        if (ctx.signal.aborted) break
        walksTried.set(it.remoteId, it.version)
        ctx.progress(`Adding what’s new for ${it.label}…`)
        const zip = await JSZip.loadAsync(await downloadBytes(it.remoteId))
        const { week, topics = [] } = JSON.parse((await zip.file('week.json')?.async('string')) ?? '{}') as { week?: { walkthrough?: unknown }; topics?: { handout?: unknown; content?: unknown; plan?: unknown }[] }
        for (const t of topics) {
          const handout = sharedHandout(t.handout)
          if (!handout) continue
          for (const mine of missingHandouts(it.weekId, topicName(t))) added += getDb().prepare('UPDATE topics SET handout = ? WHERE id = ? AND handout IS NULL').run(handout, mine).changes
        }
        const text = walkthroughFromShared(week?.walkthrough)
        if (!text) continue
        added += getDb().prepare('UPDATE weeks SET walkthrough = COALESCE(walkthrough, ?) WHERE id = ?').run(text, it.weekId).changes
      }
    } finally {
      pullingWalks = false
    }
    return { added }
  })
}

/** A shared week's coding walkthrough (JSON text), starting from the beginning; null when it has none. */
function walkthroughFromShared(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null
  try {
    const w = JSON.parse(v) as { steps?: unknown[] }
    return Array.isArray(w.steps) && w.steps.length ? JSON.stringify({ ...w, progress: { step: 0, done: [] } }) : null
  } catch {
    return null
  }
}

/** You've opened this marketplace course: what's on it now stops counting as new. */
export function seeNews(remote: Pick<MarketCourseFull, 'weeks'>): void {
  const seen = getSetting<Record<string, string>>(NEWS_SEEN_SETTING, {})
  const fresh = remote.weeks.filter((w) => seen[w.id] !== w.updatedAt)
  if (fresh.length) setSetting(NEWS_SEEN_SETTING, { ...seen, ...Object.fromEntries(fresh.map((w) => [w.id, w.updatedAt])) })
}

/**
 * Marketplace weeks you already have in this library, by marketplace week id:
 * added here, or published from here. Weeks you've since deleted don't count.
 */
export function copies(): Record<string, MarketCopy> {
  const d = getDb()
  const where = d.prepare('SELECT w.id weekId, w.label week, c.id courseId, c.name course FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?')
  const look = (weekId: string) => where.get(weekId) as { weekId: string; week: string; courseId: string; course: string } | undefined
  const out: Record<string, MarketCopy> = {}
  for (const [weekId, remote] of Object.entries(published())) {
    const w = look(weekId)
    if (w) out[remote] = { ...w, how: 'published', at: null }
  }
  for (const [remote, a] of Object.entries(added())) {
    const w = look(a.weekId)
    // The latest you added wins over one you published (your own, added on another device).
    if (w) out[remote] = { ...w, how: 'added', at: a.at }
  }
  return out
}

// ---------------------------------------------------------------------------
// Downloading a whole course, or the weeks of it you don't have

/** A marketplace course, and which of your courses its weeks go into (null: a new one). */
export interface AddTarget {
  marketCourseId: string
  courseId: string | null
}

/** What downloading a course would add, for the confirm (and then the job). */
export interface AddPlan extends AddTarget {
  name: string
  /** Your course's name (null for a new course). */
  target: string | null
  items: { id: string; label: string; author: string; mine: boolean; into: { id: string; label: string } | null }[]
  /** Weeks left out because you have them already. */
  skipped: number
}

/** Which weeks of each course to add, and where (see planAdd). With `onlyMine`, only weeks you published. */
export async function planAdds(targets: AddTarget[], mode: AddMode, onlyMine = false): Promise<AddPlan[]> {
  const have = copies()
  const out: AddPlan[] = []
  for (const t of targets) {
    const remote = await getCourse(t.marketCourseId)
    const local = t.courseId ? localCourse(t.courseId) : null
    const weeks = onlyMine ? remote.weeks.filter((w) => w.mine) : remote.weeks
    const p = planAdd(weeks, local?.weeks.map((w) => ({ id: w.id, label: w.label, topics: w.topics.length })) ?? [], have, t.courseId, mode)
    out.push({
      ...t,
      name: remote.name,
      target: local?.name ?? null,
      items: p.items.map((i) => ({ id: i.week.id, label: i.week.label, author: i.week.author, mine: i.week.mine, into: i.into })),
      skipped: p.skipped
    })
  }
  return out
}

/**
 * Download and add the planned weeks one after another (a job). One failing
 * doesn't stop the rest. A new course is made by the first week that goes in.
 */
export async function addPlanned(plans: AddPlan[], ctx: JobContext, levels?: string[]): Promise<{ added: number; failed: string[] }> {
  const total = plans.reduce((n, p) => n + p.items.length, 0)
  const failed: string[] = []
  let added = 0
  let done = 0
  for (const p of plans) {
    let courseId = p.courseId
    for (const item of p.items) {
      if (ctx.signal.aborted) throw new Error('Cancelled')
      const name = `${p.name} · ${item.label}`
      ctx.progress(`Downloading ${done + 1} of ${total}: ${name}`)
      ctx.live?.({ stage: `Downloading ${name}…`, percent: done / total })
      done++
      let file: string | null = null
      try {
        file = await download(item.id)
        const r = await importWeek(file, item.into ? { weekId: item.into.id } : courseId ? { courseId } : { newCourse: true }, { levels })
        courseId = r.courseId
        recordAdded(item.id, r.weekId, item.mine, p.marketCourseId)
        added++
        // Tells the window to refresh what it shows.
        ctx.meta({ marketAdded: added, courseId })
      } catch (e) {
        failed.push(`${name}: ${(e as Error).message}`)
      } finally {
        if (file) discardDownload(file)
      }
    }
    // The course's whole-course tests come too.
    if (courseId && !ctx.signal.aborted) await addCourseTestsOf(p.marketCourseId, courseId)
  }
  if (!added && failed.length) throw new Error(failed[0])
  ctx.progress(`Added ${added} week${added === 1 ? '' : 's'}${failed.length ? `; ${failed.length} didn’t: ${failed.join('; ')}` : ''}`)
  return { added, failed }
}

/**
 * Published weeks someone else already made of this week, before you spend
 * tokens on it: made from (nearly) the same material, or the same week number
 * of what looks like the same course. Never throws: no marketplace, no key,
 * or the site being down all just mean no warning.
 */
export async function similar(weekId: string): Promise<MarketMatch[]> {
  if (!isReady()) return []
  try {
    const fp = await weekFingerprint(weekId)
    const w = getDb().prepare('SELECT w.label, c.name, c.module FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { label: string; name: string; module: string } | undefined
    if (!w) return []
    const fromHere = new Set(Object.values(published()))
    const r = await request<{ matches: MarketMatch[] }>('/api/similar', { ...json({ ...fp, course: w.name, module: w.module, week: w.label }), timeoutMs: SIMILAR_TIMEOUT_MS })
    // Not weeks published from this library (you have them already), but your
    // own from another device (or another API key) are offered like anyone's.
    return r.matches.filter((m) => !fromHere.has(m.week.id))
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Publishing automatically (Settings → Marketplace)

/**
 * A moment after a topic finishes, so topics finishing together publish the
 * week once; it goes as soon as nothing in the week is still writing.
 */
export const AUTO_PUBLISH_DELAY_MS = 1_500
const pending = new Map<string, ReturnType<typeof setTimeout>>()

export const autoPublishOn = () => getSetting<boolean>(AUTO_PUBLISH_SETTING, false) === true

/** Weeks waiting to be published automatically (for tests). */
export const pendingAutoPublish = () => [...pending.keys()]

/**
 * A topic in this week finished writing (or failed): publish the week once
 * its other topics are done. Weeks with someone else's work in them never go
 * automatically.
 */
export function queueAutoPublish(weekId: string, opts: { ifPublished?: boolean } = {}): void {
  // ifPublished: a week you've published goes up again even with this off (its end-of-week test changed, say).
  const go = () => autoPublishOn() || (!!opts.ifPublished && !!published()[weekId])
  if (!go() || !isReady()) return
  if (getSetting<string[]>(IMPORTED_WEEKS_SETTING, []).includes(weekId)) return
  if (isWeekPrivate(weekId)) return
  clearTimeout(pending.get(weekId))
  pending.set(
    weekId,
    setTimeout(() => {
      pending.delete(weekId)
      const d = getDb()
      // Still writing: the last topic to finish queues it again.
      if (d.prepare("SELECT 1 FROM topics WHERE week_id = ? AND status = 'writing'").get(weekId)) return
      if (!d.prepare("SELECT 1 FROM topics WHERE week_id = ? AND status = 'ready'").get(weekId)) return
      const w = d.prepare('SELECT w.label, c.name FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { label: string; name: string } | undefined
      if (!w || !go() || !isReady() || isWeekPrivate(weekId)) return
      // Already published as it is now (say a topic failed to write): nothing to upload.
      if (published()[weekId] && publishedHashes()[weekId] === weekContentHash(weekId, testsForWeek(weekId))) return
      startJob('other', `Publish ${w.name} · ${w.label}`, (ctx) => publish(weekId, ctx))
    }, AUTO_PUBLISH_DELAY_MS)
  )
}

/** The marketplace course your course publishes to: the one its weeks went up to (or, from before that was kept, the one linked to it). */
function publishedCourse(courseId: string): string | null {
  const kept = getSetting<Record<string, string>>(PUBLISHED_COURSES_SETTING, {})[courseId]
  if (kept) return kept
  return Object.entries(links()).find(([, local]) => local === courseId)?.[0] ?? null
}

/** The marketplace answered that it has no such call (an older studywise-server), not that the course is gone. */
const noSuchCall = (e: unknown) => e instanceof MarketError && (e.status === 405 || (e.status === 404 && /^not found\.?$/i.test(e.message.trim())))

/**
 * Put the course's whole-course tests on its marketplace course (replacing
 * what you put there before; none takes them down). On a marketplace that
 * can't keep tests with a course they ride in a week instead, and when that
 * changes the weeks it affects go up again. 'kept', 'unsupported', or 'none'
 * (nothing published of the course, or not connected).
 */
export async function putCourseTests(courseId: string): Promise<'kept' | 'unsupported' | 'none'> {
  const mc = publishedCourse(courseId)
  if (!mc || !isReady()) return 'none'
  let r: 'kept' | 'unsupported' = 'kept'
  try {
    await request(`/api/courses/${encodeURIComponent(mc)}/tests`, { ...json({ tests: wholeCourseTests(courseId) }), method: 'PUT' })
  } catch (e) {
    if (!noSuchCall(e)) throw e
    r = 'unsupported'
  }
  // Learnt something new about the marketplace. Now it keeps them: every course's go to their course
  // first, then their weeks go up without them. Now it doesn't: the weeks that carry them go up again.
  if (setTestsKeptOnCourse(r === 'kept')) {
    for (const c of coursesUp()) {
      if (r === 'kept' && c !== courseId) queueCourseTests(c)
      else queueWeeksOf(c)
    }
  }
  return r
}

/** Your courses with a week on the marketplace. */
function coursesUp(): string[] {
  const one = getDb().prepare('SELECT course_id FROM weeks WHERE id = ?')
  return [...new Set(Object.keys(published()).map((w) => (one.get(w) as { course_id: string } | undefined)?.course_id).filter((c): c is string => !!c))]
}

/** Every week of the course that's up: each goes again only if what it would send has changed (its tests, say). */
/** The tests each published week went up with (testsHash), by week. */
const PUBLISHED_TESTS_SETTING = 'market.publishedTests'
function setPublishedTests(weekId: string, hash: string): void {
  const all = getSetting<Record<string, string>>(PUBLISHED_TESTS_SETTING, {})
  if (all[weekId] !== hash) setSetting(PUBLISHED_TESTS_SETTING, { ...all, [weekId]: hash })
}

/**
 * The course's weeks that are up and whose tests have changed since they went
 * up go up again. Nothing else does: a week whose tests are the same isn't
 * touched, even one published before the app kept what it sent.
 */
function queueWeeksOf(courseId: string): void {
  const on = published()
  const sent = getSetting<Record<string, string>>(PUBLISHED_TESTS_SETTING, {})
  for (const { id } of getDb().prepare('SELECT id FROM weeks WHERE course_id = ?').all(courseId) as { id: string }[]) {
    if (!on[id]) continue
    const tests = testsForWeek(id)
    const now = testsHash(tests)
    if (sent[id] === now) continue
    if (sent[id] === undefined) {
      // Published before this was kept: no tests now means none to send; the same as its last upload means they're up already.
      const h = publishedHashes()[id]
      if (!now || (h && h === weekContentHash(id, tests))) {
        setPublishedTests(id, now)
        continue
      }
    }
    queueAutoPublish(id, { ifPublished: true })
  }
}

/**
 * A course's end-of-course tests changed (one written, renamed or deleted, or
 * uploading them turned on or off): whole-course ones go to the marketplace
 * course, and the weeks holding week tests go up again.
 */
export function queueCourseTests(courseId: string): void {
  if (!isReady()) return
  void putCourseTests(courseId)
    .catch((e) => console.error('[market] course tests', (e as Error).message))
    .finally(() => queueWeeksOf(courseId))
}

/** Uploading tests was turned on or off: every course with a week up has its tests put up, or taken off. */
export function queueAllCourseTests(): void {
  for (const c of coursesUp()) queueCourseTests(c)
}

/** Set on this device once tests written before they went where they belong (whole-course ones with the course, week ones in their weeks) have been sent. */
const TESTS_SENT_SETTING = 'market.courseTestsPlaced'
/** Set on this device once cram papers written before they went on the marketplace have been sent. */
const CRAM_SENT_SETTING = 'market.cramPapersPlaced'
/** Set on this device once tests for weeks you didn't publish (which used to have nowhere to go) have been sent with their course. */
const WEEK_TESTS_SENT_SETTING = 'market.weekTestsOnCoursePlaced'

/** Set on this device once worksheets written before they went on the marketplace have been sent. */
const WORKSHEETS_SENT_SETTING = 'market.worksheetsPlaced'

/**
 * On launch, when connected. Once on each device, tests written before this
 * are put where they belong (only courses that have tests and a week on the
 * marketplace send anything). After that, a marketplace that couldn't keep
 * tests with a course is asked again.
 */
export async function sendExistingCourseTests(): Promise<void> {
  if (!isReady() || !courseTestsOn() || !(await syncedFirst())) return
  if (!getSetting<boolean>(TESTS_SENT_SETTING, false) || !getSetting<boolean>(CRAM_SENT_SETTING, false) || !getSetting<boolean>(WEEK_TESTS_SENT_SETTING, false) || !getSetting<boolean>(WORKSHEETS_SENT_SETTING, false)) {
    setSetting(TESTS_SENT_SETTING, true)
    setSetting(CRAM_SENT_SETTING, true)
    setSetting(WEEK_TESTS_SENT_SETTING, true)
    setSetting(WORKSHEETS_SENT_SETTING, true)
    queueAllCourseTests()
    return
  }
  // A marketplace that couldn't keep tests with a course may have been updated since: asking again
  // (a small request) moves whole-course tests out of the week carrying them once it can.
  if (testsKeptOnCourse()) return
  const first = coursesUp().find((c) => publishedCourse(c))
  if (first) void putCourseTests(first).catch(() => 'none')
}

/**
 * Add a whole-course test from the marketplace to one of your courses (it
 * joins your tests, once). Returns how many were added: 0 when you have it.
 */
export async function addCourseTest(marketCourseId: string, testId: string, courseId: string, author?: string): Promise<number> {
  localCourse(courseId)
  const r = await request<{ test: SharedTest }>(`/api/courses/${encodeURIComponent(marketCourseId)}/tests/${encodeURIComponent(testId)}`)
  const n = addSharedTests(courseId, [r.test], author ?? null)
  recordTestCopy(marketCourseId, testId, author, courseId, r.test.questions)
  return n
}

export { addedCourseTests }

/** A downloaded course's whole-course tests join the course they went into (never stops the download). */
async function addCourseTestsOf(marketCourseId: string, courseId: string): Promise<number> {
  try {
    const remote = await getCourse(marketCourseId)
    let n = 0
    for (const t of remote.tests ?? []) n += await addCourseTest(marketCourseId, t.id, courseId, t.author).catch(() => 0)
    return n
  } catch {
    return 0
  }
}
