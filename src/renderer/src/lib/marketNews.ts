// What's new on the marketplace for courses you've added from it: weeks your
// course doesn't have yet, and newer versions of weeks you added. It's the
// badge on the Marketplace button, and "new" on those courses. Checked when the
// app opens, every 15 minutes, and after you add or update weeks; a course's
// news stops counting once you open it on the marketplace (remembered on every device).

import { create } from 'zustand'
import type { MarketNews } from '@shared/market'
import { api } from './api'

export const useMarketNews = create<{ news: MarketNews | null }>(() => ({ news: null }))

let running: Promise<void> | null = null
let queued: Promise<void> | null = null
export function refreshMarketNews(): Promise<void> {
  // One already going may have started before what changed (a week added, a course seen): another follows it.
  if (running) return (queued ??= running.then(() => ((queued = null), refreshMarketNews())))
  running = api.market
    .news()
    .then((news) => useMarketNews.setState({ news }))
    // No marketplace, or it can't be reached: no badge rather than an error.
    .catch(() => {})
    .finally(() => (running = null))
  return running
}

let started = false
export function startMarketNews(): void {
  if (started) return
  started = true
  void refreshMarketNews()
  setInterval(() => void refreshMarketNews(), 15 * 60_000)
}

/** You opened this marketplace course: its news is seen. */
export async function seeMarketNews(marketCourseId: string): Promise<void> {
  const had = useMarketNews.getState().news?.courses.some((c) => c.marketCourseId === marketCourseId)
  await api.market.seeNews({ id: marketCourseId }).catch(() => {})
  if (had) await refreshMarketNews()
}

/** What's new for one marketplace course (by its id), or for one of your courses (by yours). */
export const newsForMarketCourse = (news: MarketNews | null, id: string) => news?.courses.find((c) => c.marketCourseId === id) ?? null
export const newsForCourse = (news: MarketNews | null, courseId: string) => news?.courses.filter((c) => c.courseId === courseId) ?? []
export const newsCount = (c: { newWeeks: unknown[]; updated: unknown[] }) => c.newWeeks.length + c.updated.length
