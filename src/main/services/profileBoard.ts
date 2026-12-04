// The leaderboards, on the marketplace server: your level and experience (all
// time, and this week's), with your picture, banner and name style. Whoever
// earns the most experience in a week gets bonus coins the next time they look.
// Desktop only: the phone asks the computer (it isn't in the phone's local channels).
//
// A picture you uploaded goes up to the server too (up to 5 MB), so others see
// it on the leaderboards; pick a built-in one or leave the leaderboards and
// it's taken down again. A banner you uploaded stays on your devices: the
// server only knows the built-in ones, so the leaderboards show Plain for it.

import { readFileSync, existsSync } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { marketAuth, request, send, json, test, mine, MarketError } from './market'
import { AVATARS, MAX_PICTURE_BYTES, publicBanner, weekKey, weekStart, type Leaderboard, type LeaderboardPerson, type PlayerProfile, type PublicStats } from '@shared/profile'
import { claimWeekly, getPrefs, getState, getStats, payDownloads, rememberName, xpBetween } from './profile'
import { getSetting, setSetting } from '../db/repo'
import { getDb } from '../db'
import { paths } from '../paths'

/** This device: which uploaded picture is on which server (so it's only sent once). */
const UPLOADED_SETTING = 'profile.uploadedPicture'
const PICTURE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }

/** Your marketplace name (and it's kept, for the profile when offline). */
export async function whoami(): Promise<string | null> {
  if (!marketAuth()) return getPrefs().marketName
  const { user } = await test()
  rememberName(user)
  return user
}

/** What others see of you: a built-in picture or pet ('upload' when your own picture is on the server). */
function publicAvatar(avatar: string): string {
  if (AVATARS.some((a) => a.id === avatar)) return avatar
  if (avatar.startsWith('pet:')) {
    const r = getDb().prepare('SELECT species FROM profile_items WHERE id = ?').get(avatar.slice(4)) as { species: string } | undefined
    if (r) return `pet:${r.species}`
  }
  return 'owl'
}

/**
 * Puts your uploaded picture on the server if it isn't there yet, or takes it
 * down when you've stopped using it (or left the leaderboards). True when the
 * server has the picture you're using.
 */
async function syncPicture(visible: boolean): Promise<boolean> {
  const server = marketAuth()?.url
  if (!server) return false
  const avatar = getPrefs().avatar
  const sent = getSetting<{ url: string; server: string } | null>(UPLOADED_SETTING, null)
  const mine = avatar.startsWith('studywise-file://attachments/') && visible
  if (!mine) {
    if (sent?.server === server) {
      await send('/api/app/avatar', { method: 'DELETE' }).catch(() => {})
      setSetting(UPLOADED_SETTING, null)
    }
    return false
  }
  if (sent?.url === avatar && sent.server === server) return true
  // An uploaded picture made on the phone gets here when it syncs; until then, a built-in one shows.
  const file = join(paths.attachments, basename(avatar.slice('studywise-file://attachments/'.length)))
  const type = PICTURE_TYPES[extname(file).toLowerCase()]
  if (!type || !existsSync(file)) return false
  const bytes = readFileSync(file)
  if (bytes.length > MAX_PICTURE_BYTES) return false
  try {
    await send('/api/app/avatar', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bytes) })
  } catch (e) {
    // An older server, or a picture it won't take: carry on with a built-in one.
    console.error('[profile] picture upload failed:', (e as Error).message)
    return false
  }
  setSetting(UPLOADED_SETTING, { url: avatar, server })
  return true
}

function payload(uploaded: boolean) {
  const s = getState()
  const now = new Date()
  const thisStart = weekStart(now)
  const lastStart = new Date(thisStart.getTime() - 7 * 86_400_000)
  const pet = s.prefs.activePet ? s.pets.find((p) => p.id === s.prefs.activePet) : undefined
  return {
    visible: s.prefs.leaderboard && s.prefs.enabled,
    xp: s.xp,
    level: s.level,
    // This week and last, so a week that ended before you synced still counts.
    weeks: { [weekKey(now)]: s.weekXp, [weekKey(lastStart)]: xpBetween(lastStart, thisStart) },
    avatar: uploaded ? 'upload' : publicAvatar(s.prefs.avatar),
    banner: publicBanner(s.prefs.banner),
    nameStyle: s.prefs.nameStyle,
    pet: pet ? { species: pet.species, rarity: pet.rarity } : null,
    stats: publicStats()
  }
}

/** The summary others see when they open your profile from the leaderboard. Time studied and coins stay on your devices. */
function publicStats(): PublicStats {
  const s = getState()
  const pets = new Map<string, { species: string; rarity: PublicStats['pets'][number]['rarity']; count: number }>()
  for (const p of s.pets) {
    const cur = pets.get(p.species)
    pets.set(p.species, { species: p.species, rarity: p.rarity, count: (cur?.count ?? 0) + 1 })
  }
  return {
    topics: s.stats.topics,
    weeks: s.stats.weeks,
    decks: s.stats.decks,
    reviews: s.stats.reviews,
    bestStreak: s.stats.bestStreak,
    weeklyWins: s.stats.weeklyWins,
    shares: s.stats.shares,
    downloads: s.stats.downloads,
    achievements: s.achievements.map((a) => a.id),
    pets: [...pets.values()],
    history: getStats().weeks.map((w) => ({ week: w.week, start: w.start, xp: w.xp, reviews: w.reviews }))
  }
}

const OLD_SERVER = (host: string) => `${host} needs updating to the latest studywise-server for leaderboards.`

async function push(): Promise<void> {
  const p = getPrefs()
  const uploaded = await syncPicture(p.leaderboard && p.enabled)
  await request('/api/app/profile', json(payload(uploaded)))
}

/** People's uploaded pictures, as data URLs the page can show (by name and version, so a new one is fetched). */
const pictures = new Map<string, string | null>()
async function pictureOf(name: string, version: string | null | undefined): Promise<string | null> {
  if (!version) return null
  const key = `${name}:${version}`
  if (!pictures.has(key)) {
    try {
      const res = await send(`/api/app/avatars/${encodeURIComponent(name)}?v=${encodeURIComponent(version)}`)
      const type = res.headers.get('content-type') ?? ''
      const bytes = Buffer.from(await res.arrayBuffer())
      pictures.set(key, /^image\/(png|jpeg|webp|gif)$/.test(type) && bytes.length <= MAX_PICTURE_BYTES ? `data:${type};base64,${bytes.toString('base64')}` : null)
    } catch {
      pictures.set(key, null)
    }
  }
  return pictures.get(key) ?? null
}
async function withPictures(people: LeaderboardPerson[]): Promise<LeaderboardPerson[]> {
  return Promise.all(people.map(async (p) => ({ ...p, picture: await pictureOf(p.name, p.picture) })))
}

/** Someone's profile, opened from the leaderboard. */
export async function player(name: string): Promise<PlayerProfile> {
  if (!marketAuth()) throw new Error('Connect to a marketplace to see people’s profiles.')
  try {
    const { player: p } = await request<{ player: PlayerProfile }>(`/api/app/players/${encodeURIComponent(name)}`)
    return { ...p, picture: await pictureOf(p.name, p.picture) }
  } catch (e) {
    if (e instanceof MarketError && e.status === 404 && /^not found$/i.test(e.message)) throw new Error(OLD_SERVER(new URL(marketAuth()!.url).host))
    throw e
  }
}

/** Coins for each new time someone added a week you shared (the marketplace counts them). */
export async function checkDownloads(): Promise<void> {
  if (!marketAuth() || !getPrefs().enabled) return
  const weeks = await mine()
  payDownloads(weeks.map((w) => ({ id: w.id, label: w.label, course: w.courseName, downloads: w.downloads ?? 0 })))
}

/** Sends your numbers, then fetches both leaderboards (and any bonus for topping last week). */
export async function leaderboard(): Promise<Leaderboard> {
  if (!marketAuth()) throw new Error('Connect to a marketplace (Marketplace → Connect) to see the leaderboards.')
  try {
    await checkDownloads().catch(() => {})
    await push()
    const r = await request<{ week: string; all: LeaderboardPerson[]; weekly: LeaderboardPerson[]; lastWeek: { week: string; winners: string[] } | null; me: string }>('/api/app/leaderboard')
    rememberName(r.me)
    let claimed = 0
    if (r.lastWeek?.winners.includes(r.me)) claimed = claimWeekly(r.lastWeek.week)
    const [all, weekly] = await Promise.all([withPictures(r.all), withPictures(r.weekly)])
    return { week: r.week, all, weekly, lastWeek: r.lastWeek, claimed }
  } catch (e) {
    if (e instanceof MarketError && e.status === 404) throw new Error(OLD_SERVER(new URL(marketAuth()!.url).host))
    throw e
  }
}

/** Your picture changed: tell the server now (quietly; the leaderboard tab says if something's wrong). */
export function pushNow(): void {
  if (marketAuth()) push().catch(() => {})
}

let timer: ReturnType<typeof setTimeout> | null = null
/** After you earn something, tell the server (a couple of minutes later, once, however much you earn meanwhile). */
export function pushSoon(): void {
  if (timer || !marketAuth() || !getPrefs().enabled) return
  timer = setTimeout(() => {
    timer = null
    push().catch(() => {})
  }, 120_000)
  timer.unref?.()
}
