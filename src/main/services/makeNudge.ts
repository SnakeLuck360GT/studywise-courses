// A nudge near the end of your 5-hour Claude window, when you've used little of
// it: a wanted week of one of your own courses, to make and share if you
// like. Nothing is made unless you press Make it; this only suggests.
//
// It goes by the usage Claude Code last reported to the app (every AI call
// reports it). It never calls Claude just to find out, so if you've been using
// Claude elsewhere the figure can be behind. That's harmless: making stops
// cleanly when you run out, and what's written still goes up.

import { getDb } from '../db'
import { getSetting, setSetting } from '../db/repo'
import { getUsage, onUsage } from '../usage'
import { runningJobCount } from '../jobs'
import { marketAuth } from './market'
import { listRequests } from './marketTasks'
import { MAKE_NUDGE_SETTING, sameCourse, type MakeNudge, type WeekRequest } from '@shared/market'

/** How close to the window's reset it can come. */
export const NUDGE_BEFORE_RESET_MS = 45 * 60_000
/** Not when more than this of the window is used. */
export const NUDGE_MAX_USED = 0.6
/** When it was last shown: { window: resetsAt, day }. Once a window and once a day at most. */
const SHOWN_SETTING = 'market.makeNudgeShown'
const CHECK_EVERY_MS = 5 * 60_000

export const makeNudgeOn = () => getSetting<boolean>(MAKE_NUDGE_SETTING, true) !== false

const localDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A wanted week of one of your (public) courses that can be made now: the most wanted first. */
async function wantedOfYours(): Promise<WeekRequest | null> {
  const mine = getDb().prepare('SELECT name, module FROM courses WHERE private = 0').all() as { name: string; module: string }[]
  if (!mine.length) return null
  const requests = await listRequests()
  const fits = requests.filter(
    (r) => r.status === 'open' && r.ready && (!r.inProgress || r.yours) && mine.some((c) => sameCourse({ name: c.name, module: c.module }, { name: r.course, module: r.module }))
  )
  fits.sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt))
  return fits[0] ?? null
}

/**
 * The nudge to show now, or null: on, connected, nothing being made, the
 * window ending soon with little of it used, not shown this window or today,
 * and a week of yours to make. Showing it is remembered.
 */
export async function makeNudgeDue(now = Date.now()): Promise<MakeNudge | null> {
  if (!makeNudgeOn() || !marketAuth() || runningJobCount() > 0) return null
  const w = getUsage()?.fiveHour
  if (!w?.resetsAt || w.status === 'rejected') return null
  const left = w.resetsAt * 1000 - now
  if (left <= 0 || left > NUDGE_BEFORE_RESET_MS || w.utilization >= NUDGE_MAX_USED) return null
  const shown = getSetting<{ window?: number; day?: string }>(SHOWN_SETTING, {})
  if (shown.window === w.resetsAt || shown.day === localDay(now)) return null
  const request = await wantedOfYours()
  if (!request) return null
  setSetting(SHOWN_SETTING, { window: w.resetsAt, day: localDay(now) })
  return { request, used: w.utilization, resetsAt: w.resetsAt }
}

let timer: ReturnType<typeof setInterval> | null = null
let checking = false

/** Check every few minutes, and whenever Claude reports usage. */
export function startMakeNudges(show: (n: MakeNudge) => void): void {
  if (timer) return
  const check = () => {
    if (checking) return
    checking = true
    void makeNudgeDue()
      .then((n) => n && show(n))
      .catch((e) => console.warn('Checking for a week to suggest failed:', (e as Error).message))
      .finally(() => (checking = false))
  }
  timer = setInterval(check, CHECK_EVERY_MS)
  timer.unref?.()
  onUsage(check)
}
