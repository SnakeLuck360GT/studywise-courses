// The newest Android version, for phones paired with this computer. A phone
// asks here first (GET /android-update), then GitHub itself if this computer
// can't say. Kept for a while, so several phones don't each ask GitHub.

import { ANDROID_FEED_URL, parseAndroidRelease, type AndroidRelease } from '@shared/androidUpdate'

const KEEP_MS = 10 * 60_000
let last: { at: number; release: AndroidRelease | null } | null = null

export async function latestAndroid(get: (url: string) => Promise<unknown> = fetchJson): Promise<AndroidRelease | null> {
  if (last && Date.now() - last.at < KEEP_MS) return last.release
  const release = parseAndroidRelease(await get(ANDROID_FEED_URL))
  last = { at: Date.now(), release }
  return release
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  // No Android app in the newest release.
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  return res.json()
}
