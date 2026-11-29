// Near the end of your 5-hour Claude window, with most of it unused: a wanted
// week of one of your courses, to make and share if you like. It only ever
// suggests; nothing is made until you press Make it. Turned off in the
// marketplace's Wanted weeks tab.

import { useEffect, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { MAKE_NUDGE_SETTING, requestTitle, type MakeNudge, type UsageRate } from '@shared/market'
import { api, errorText, onEvent } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { requestEstimate } from './MarketRequests'
import { Button } from './ui'

export function MakeNudgeCard() {
  const go = useStore((s) => s.go)
  const [nudge, setNudge] = useState<MakeNudge | null>(null)
  const [rate, setRate] = useState<UsageRate | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(
    () =>
      onEvent((ev) => {
        if (ev.type !== 'market:nudge') return
        setNudge(ev.nudge)
        void api.market.usageRate().then(setRate).catch(() => setRate(null))
      }),
    []
  )
  if (!nudge) return null
  const r = nudge.request
  const mins = Math.max(1, Math.round((nudge.resetsAt * 1000 - Date.now()) / 60_000))
  const estimate = requestEstimate(r, rate)
  const make = async () => {
    setBusy(true)
    try {
      await api.market.make({ id: r.id, title: `${r.course} · ${r.kind === 'write' || r.partial ? `the rest of ${r.label}` : r.label}` })
      toast(`Making ${requestTitle(r)}. It goes on the marketplace when it’s done; you can follow it in Jobs.`, 'info', { label: 'Jobs', run: () => go({ name: 'jobs' }) })
      setNudge(null)
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const off = async () => {
    setNudge(null)
    await api.settings.set({ key: MAKE_NUDGE_SETTING, value: false }).catch(() => {})
    toast('No more of these. Turn them back on in Marketplace → Wanted weeks.', 'info')
  }
  const wanted = r.votes > 1 ? `${r.votes} people want it` : 'Someone wants it'
  return (
    <section
      role="status"
      className="pop-in pointer-events-auto flex w-full flex-wrap items-center gap-4 rounded-xl border border-accent/30 bg-accent-soft px-5 py-4 shadow-[0_18px_40px_-18px_rgba(20,40,120,0.45)]"
    >
      <div className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
        <Sparkles className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[0.85rem] text-muted">
          Your Claude limit resets in {mins} min · {Math.round(nudge.used * 100)}% used
        </div>
        <div className="truncate text-[1.1rem] font-semibold tracking-[-0.01em]">
          Make {r.kind === 'write' || r.partial ? `the rest of ${r.label}` : r.label} · {r.course}?
        </div>
        <div className="text-[0.88rem] text-muted">
          {wanted}
          {estimate && ` · ≈ ${estimate.replace(/^about /, '')}`} · it goes into your course and on the marketplace.{' '}
          <button className="underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => void off()}>
            Don’t suggest these
          </button>
        </div>
      </div>
      <Button variant="primary" size="lg" loading={busy} onClick={() => void make()}>
        Make it
      </Button>
      <button onClick={() => setNudge(null)} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-ink" aria-label="Not now" title="Not now">
        <X className="size-4" />
      </button>
    </section>
  )
}
