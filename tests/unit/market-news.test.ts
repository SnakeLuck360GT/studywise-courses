// The marketplace badge: a refresh asked for while one is running isn't answered with the older one's news.
import { describe, it, expect, vi } from 'vitest'
import type { MarketNews } from '@shared/market'

const calls: ((n: MarketNews) => void)[] = []
vi.mock('../../src/renderer/src/lib/api', () => ({
  api: { market: { news: () => new Promise<MarketNews>((resolve) => calls.push(resolve)) } }
}))

const news = (count: number): MarketNews => ({ courses: [], count })

describe('market news refresh', () => {
  it('runs again after the one in flight, so changes made meanwhile show', async () => {
    const { refreshMarketNews, useMarketNews } = await import('../../src/renderer/src/lib/marketNews')
    const first = refreshMarketNews()
    // Something changed (a course seen): asked again, twice, while the first is still out.
    const second = refreshMarketNews()
    const third = refreshMarketNews()
    expect(calls).toHaveLength(1)
    calls[0](news(3))
    await first
    expect(useMarketNews.getState().news?.count).toBe(3)
    // One more request for both later asks, answered with what's true now.
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    calls[1](news(0))
    await Promise.all([second, third])
    expect(useMarketNews.getState().news?.count).toBe(0)
    expect(calls).toHaveLength(2)
  })
})
