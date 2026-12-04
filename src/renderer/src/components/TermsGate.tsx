import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { ExternalLink, ScrollText } from 'lucide-react'
import type { MarketTerms } from '@shared/market'
import { api, errorText, onEvent } from '../lib/api'
import { IS_MOBILE, IS_SITE, mobile } from '../lib/platform'
import { Button } from './ui'

// The marketplace server's terms of use. They're off until the server's admin
// switches them on (studywise-server: Admin → Settings); until then this never
// shows. Then, connected to it (the marketplace on a computer, cloud sync on a
// phone, or signed in on the website) without having accepted the current version,
// the whole app waits behind this until you agree, or disconnect from it. The
// server refuses everything else until then anyway.

const useTerms = create<{ terms: MarketTerms | null }>(() => ({ terms: null }))

let checking: Promise<void> | null = null
/** Ask the server again (after connecting, signing in, or a refused sync). */
export function checkTerms(): Promise<void> {
  checking ??= api.market
    .terms()
    .then((t) => useTerms.setState({ terms: t?.needed ? t : null }))
    .catch(() => {})
    .finally(() => (checking = null))
  return checking
}

/** While it's up, the app's keyboard shortcuts wait too (lib/commands.ts, lib/arrowNav.ts). */
export const termsGateUp = (): boolean => document.documentElement.hasAttribute('data-terms-gate')

export function TermsGate() {
  const terms = useTerms((s) => s.terms)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  // On start, every few minutes, coming back to the window, and whenever syncing is refused.
  useEffect(() => {
    void checkTerms()
    let last = Date.now()
    const onFocus = () => {
      if (Date.now() - last < 60_000) return
      last = Date.now()
      void checkTerms()
    }
    window.addEventListener('focus', onFocus)
    const timer = setInterval(() => void checkTerms(), 5 * 60_000)
    const offEvent = onEvent((ev) => {
      if (ev.type === 'cloud' && ev.status.state === 'error') void checkTerms()
    })
    const offPhone = IS_MOBILE ? mobile().sync.onStatus((s) => s.error && void checkTerms()) : undefined
    return () => {
      window.removeEventListener('focus', onFocus)
      clearInterval(timer)
      offEvent()
      offPhone?.()
    }
  }, [])

  const up = !!terms
  useEffect(() => {
    if (!up) return
    document.documentElement.setAttribute('data-terms-gate', '')
    return () => document.documentElement.removeAttribute('data-terms-gate')
  }, [up])

  if (!terms) return null

  const host = (() => {
    try {
      return new URL(terms.url).host
    } catch {
      return terms.url
    }
  })()
  const accept = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.market.acceptTerms({ version: terms.version })
      setAgree(false)
      useTerms.setState({ terms: null })
    } catch (e) {
      setError(errorText(e))
      // The terms may have changed while they were open: show the new version.
      void checkTerms()
    } finally {
      setBusy(false)
    }
  }
  const leave = async () => {
    if (!leaving) return setLeaving(true)
    setBusy(true)
    try {
      if (IS_SITE) {
        await mobile().sync.stopCloud()
        await mobile().resetLibrary()
      } else if (IS_MOBILE) await mobile().sync.stopCloud()
      else await api.market.disconnect()
      useTerms.setState({ terms: null })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      setLeaving(false)
    }
  }
  const leaveLabel = IS_SITE ? 'Sign out' : IS_MOBILE ? 'Stop syncing through the cloud' : 'Disconnect from the marketplace'
  const leaveSure = IS_SITE
    ? 'Sign out and remove your library from this browser'
    : IS_MOBILE
      ? 'Stop syncing (your library stays on this phone)'
      : 'Disconnect (your library stays here; the marketplace, cloud sync and leaderboards stop)'

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="terms-title" className="fade-in fixed inset-0 z-[200] grid place-items-center overflow-y-auto bg-bg/95 p-4 backdrop-blur-sm">
      <div className="pop-in flex w-full max-w-[520px] flex-col gap-4 rounded-2xl border border-line bg-surface p-6 shadow-xl">
        <ScrollText className="size-8 text-accent" />
        <h2 id="terms-title" className="text-xl font-semibold">
          Terms of use
        </h2>
        <p className="text-muted">
          {IS_SITE ? 'Studywise courses' : `The marketplace you’re connected to (${host})`} has terms of use. Read them and accept them to keep using Studywise. Until you do, the marketplace, cloud sync and the leaderboards don’t work.
        </p>
        <Button className="self-start" icon={<ExternalLink className="size-4" />} onClick={() => void api.app.openExternal({ url: terms.url })}>
          Read the terms of use
        </Button>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>I’ve read the terms of use and agree to them, including that I’m responsible for everything I upload and share.</span>
        </label>
        {error && <p className="text-[0.88rem] text-bad">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!agree} loading={busy && !leaving} onClick={() => void accept()}>
            I agree
          </Button>
          <Button variant={leaving ? 'danger' : 'ghost'} disabled={busy} onClick={() => void leave()}>
            {leaving ? leaveSure : leaveLabel}
          </Button>
        </div>
        <p className="text-[0.78rem] text-muted">Version {terms.version}</p>
      </div>
    </div>
  )
}
