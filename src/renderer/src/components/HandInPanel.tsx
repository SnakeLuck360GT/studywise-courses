import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, Monitor, QrCode, RefreshCw } from 'lucide-react'
import type { HandInFor, HandInState } from '@shared/drops'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { useJobWhere } from '../lib/jobs'
import type { JobInfo } from '@shared/types'
import { HandIn } from './WorksheetHandIn'
import { JobLive } from './JobLive'
import { Qr } from './Qr'
import { Button, Dots, Spinner } from './ui'

// Handing in: a QR code that opens a plain upload page on a phone or iPad (no
// account, nothing synced; see @shared/drops), or files added on this computer.

const key = (of: HandInFor) => (of.kind === 'handout' ? 'topicId' : 'worksheetId')
/** The job marking this right now. Every question of a handout when `any`. */
export const useMarkingJob = (of: HandInFor, any = false): JobInfo | null =>
  useJobWhere((jobs) => jobs.find((j) => j.status === 'running' && !!j.meta?.handinId && j.meta[key(of)] === of.id && (any || of.kind === 'worksheet' || j.meta.block === of.block)))

/** What's been handed in here and not marked, and whether its link is working. */
export function useHandIns(of: HandInFor): [HandInState | null, () => void] {
  const [state, setState] = useState<HandInState | null>(null)
  const version = useStore((s) => s.version)
  const load = useCallback(() => void api.courses.handInState({ kind: of.kind, id: of.id, block: of.block }).then(setState).catch(() => {}), [of.kind, of.id, of.block])
  useEffect(() => {
    load()
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [load, version])
  return [state, load]
}

/** The code to scan, its link, and what's wrong when it can't be used. */
export function HandInCode({ of, size = 176, help }: { of: HandInFor; size?: number; help?: React.ReactNode }) {
  const [link, setLink] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [state] = useHandIns(of)
  const latest = useRef(0)
  const open = useCallback(() => {
    const n = ++latest.current
    setError(null)
    api.courses
      .openHandIn(of)
      .then((r) => n === latest.current && setLink(r.link))
      .catch((e) => n === latest.current && (setLink(null), setError(errorText(e))))
  }, [of.kind, of.id, of.block])
  useEffect(() => {
    open()
    return () => void latest.current++
  }, [open])
  // It lasts a day: left open longer than that, a new one takes its place.
  const gone = !!link && !!state && !state.link
  useEffect(() => {
    if (!gone || of.kind !== 'handout') return
    const t = setTimeout(open, 5000)
    return () => clearTimeout(t)
  }, [gone, open])
  const problem = error ?? state?.problem
  return (
    <div className="flex flex-col items-center gap-2.5 text-center" data-hand-in-code>
      {link && !error ? (
        <Qr text={link} size={size} label="QR code to hand it in from your phone or iPad" />
      ) : error ? null : (
        <div className="grid place-items-center rounded-lg bg-surface-2" style={{ width: size, height: size }}>
          <Spinner />
        </div>
      )}
      {problem ? (
        <div role="alert" className="max-w-xs text-[0.88rem] text-bad">
          {problem}
          {error && (
            <Button size="sm" className="mx-auto mt-2" onClick={open}>
              <RefreshCw className="size-3.5" /> Try again
            </Button>
          )}
        </div>
      ) : (
        <div className="max-w-xs text-[0.86rem] text-muted">{help ?? 'Scan it with your phone or iPad, then send photos or a PDF.'}</div>
      )}
      {link && !error && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void navigator.clipboard
              .writeText(link)
              .then(() => toast('Link copied', 'good'))
              .catch(() => toast('Couldn’t copy the link', 'bad'))
          }
        >
          <Copy className="size-3.5" /> Copy the link
        </Button>
      )}
    </div>
  )
}

/** Something being marked, or that couldn't be (kept a day to try again). */
export function HandInStatus({ of, any }: { of: HandInFor; any?: boolean }) {
  const job = useMarkingJob(of, any)
  const [state, reload] = useHandIns(of)
  const stuck = state?.waiting.filter((w) => any || of.kind === 'worksheet' || w.block === of.block) ?? []
  const act = async (f: () => Promise<unknown>) => {
    try {
      await f()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
    reload()
  }
  if (job)
    return (
      <section className="rounded-xl border border-accent/30 bg-accent-soft/40 p-4" aria-label="Being marked">
        <div className="mb-3 font-semibold">
          Marking your answers <Dots />
        </div>
        <JobLive job={job} />
      </section>
    )
  const w = stuck[0]
  if (!w) return null
  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Waiting to be marked">
      <div className="font-semibold">{w.error ? 'It couldn’t be marked' : 'Waiting to be marked'}</div>
      <p className="mt-1 text-[0.9rem] text-muted">{w.error ?? 'It’s marked as soon as this computer can reach Claude.'}{w.error && of.kind === 'handout' && ' You can also mark it yourself: check it against the answer and tick the marks you got.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => void act(() => api.courses.markHandIn({ id: w.id }))}>
          {w.error ? 'Try again' : 'Mark it now'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void act(() => api.courses.deleteHandIn({ id: w.id }))}>
          Delete what I sent
        </Button>
      </div>
    </section>
  )
}

/** A question's hand-in box: scan the code, or do it on this computer. */
export function HandInPanel({ of }: { of: HandInFor }) {
  const [here, setHere] = useState(false)
  if (here)
    return (
      <div className="flex flex-col gap-2">
        <HandIn of={of} onDone={() => setHere(false)} />
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setHere(false)}>
          <QrCode className="size-4" /> Scan the code instead
        </Button>
      </div>
    )
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface p-4">
      <HandInCode of={of} />
      <Button size="sm" onClick={() => setHere(true)}>
        <Monitor className="size-4" /> Use this computer instead
      </Button>
    </div>
  )
}
