import { useEffect } from 'react'
import { create } from 'zustand'
import { Download, Loader2, Terminal, Trash2 } from 'lucide-react'
import { CODE_ADDONS, CODE_ADDON_IDS, downloadBytes, sizeText, type AddonState, type CodeAddonId } from '@shared/codeAddons'
import { api, errorText, onEvent } from '../lib/api'
import { toast } from '../lib/store'
import { Button, Card, Modal, Pill, ProgressBar } from './ui'

// Code add-ons: what runs walkthrough code on this device. They're downloaded
// only when you say so, and kept on this device only.

interface S {
  states: AddonState[] | null
  /** Downloads going on now, 0–1. */
  busy: Partial<Record<CodeAddonId, number>>
  ask: { ids: CodeAddonId[]; why: string } | null
  error: string | null
}
export const useCodeAddons = create<S>(() => ({ states: null, busy: {}, ask: null, error: null }))
const set = useCodeAddons.setState

export async function loadCodeAddons(): Promise<AddonState[]> {
  const states = await api.code.addons().catch(() => [] as AddonState[])
  set({ states })
  return states
}

const has = (states: AddonState[] | null, id: CodeAddonId) => !!states?.find((s) => s.id === id)?.installed
export const useAddonInstalled = (id: CodeAddonId | null): boolean => useCodeAddons((s) => !!id && has(s.states, id))

/** Offer the add-ons that aren't on this device yet (asked each time; nothing downloads without a yes). */
export async function offerAddons(ids: CodeAddonId[], why: string): Promise<void> {
  const states = await loadCodeAddons()
  if (!states.length) return
  const missing = ids.filter((id) => !has(states, id) && useCodeAddons.getState().busy[id] === undefined)
  if (missing.length) set({ ask: { ids: missing, why }, error: null })
}

/** After weeks are added: offer what their walkthroughs need. */
export async function offerForLibrary(): Promise<void> {
  const ids = await api.code.wanted().catch(() => [] as CodeAddonId[])
  if (ids.length) await offerAddons(ids, 'Your weeks have coding walkthroughs that can run code.')
}

export async function installAddon(id: CodeAddonId): Promise<boolean> {
  if (useCodeAddons.getState().busy[id] !== undefined) return false
  const busy = (f: number | undefined) =>
    set((s) => {
      const b = { ...s.busy }
      if (f === undefined) delete b[id]
      else b[id] = f
      return { busy: b }
    })
  busy(0)
  const off = onEvent((ev) => ev.type === 'code:install' && ev.addon === id && busy(ev.fraction))
  try {
    set({ states: await api.code.install({ addon: id }) })
    toast(`${CODE_ADDONS[id].label} is ready on this device.`, 'good')
    return true
  } catch (e) {
    set({ error: errorText(e) })
    toast(errorText(e), 'bad')
    return false
  } finally {
    off()
    busy(undefined)
  }
}

/** The popup asking to download what runs the code. */
export function CodeAddonDialog() {
  const ask = useCodeAddons((s) => s.ask)
  const busy = useCodeAddons((s) => s.busy)
  const error = useCodeAddons((s) => s.error)
  const close = () => set({ ask: null })
  const going = !!ask?.ids.some((id) => busy[id] !== undefined)
  const go = async () => {
    set({ error: null })
    for (const id of ask!.ids) if (!(await installAddon(id))) return
    close()
  }
  const total = (ask?.ids ?? []).reduce((n, id) => n + downloadBytes(id), 0)
  return (
    <Modal
      open={!!ask}
      onClose={close}
      title={ask?.ids.length === 1 ? `Download the ${CODE_ADDONS[ask.ids[0]].label} add-on?` : 'Download code add-ons?'}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {going ? 'Hide' : 'Not now'}
          </Button>
          <Button variant="primary" onClick={() => void go()} disabled={going}>
            {going ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {going ? 'Downloading…' : `Download (${sizeText(total)})`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-code-addon-ask>
        <p className="text-[0.95rem] text-muted">{ask?.why} With this, your code really runs on this device and is marked on what it does. Without it, you can still do everything: answers are checked without running.</p>
        {ask?.ids.map((id) => (
          <div key={id} className="flex flex-col gap-1.5 rounded-lg bg-surface-2/60 px-4 py-3">
            <div className="flex items-center gap-2 font-semibold">
              <Terminal className="size-4 text-accent" /> {CODE_ADDONS[id].label} <span className="font-normal text-muted">{sizeText(downloadBytes(id))}</span>
            </div>
            <p className="text-[0.88rem] text-muted">{CODE_ADDONS[id].about}</p>
            {busy[id] !== undefined && <ProgressBar value={busy[id]!} />}
          </div>
        ))}
        <p className="text-[0.85rem] text-muted">It runs in a locked box that can’t use the internet or see your files. You can remove it in Settings.</p>
        {error && <p className="text-[0.9rem] text-bad">{error}</p>}
      </div>
    </Modal>
  )
}

/** Settings: every add-on, and whether it's on this device. */
export function CodeAddonsCard() {
  const states = useCodeAddons((s) => s.states)
  const busy = useCodeAddons((s) => s.busy)
  useEffect(() => void loadCodeAddons(), [])
  const remove = async (id: CodeAddonId) => {
    try {
      set({ states: await api.code.remove({ addon: id }) })
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <Card className="flex flex-col gap-3 lg:col-span-2" data-code-addons>
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <Terminal className="size-5" /> Code add-ons
      </h3>
      <p className="text-[0.9rem] text-muted">These run the code in coding walkthroughs. They’re on this device only: they don’t sync and aren’t in your backups.</p>
      <ul className="flex flex-col divide-y divide-line">
        {CODE_ADDON_IDS.map((id) => {
          const st = states?.find((s) => s.id === id)
          return (
            <li key={id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  {CODE_ADDONS[id].label} {st?.installed && <Pill tone="good">On this device</Pill>} {st?.outdated && <Pill tone="warn">Update available</Pill>}
                </div>
                <p className="text-[0.86rem] text-muted">
                  {CODE_ADDONS[id].about} {CODE_ADDONS[id].limits}
                </p>
                {busy[id] !== undefined && <ProgressBar value={busy[id]!} className="mt-2" />}
              </div>
              {st?.installed ? (
                <Button size="sm" variant="ghost" onClick={() => void remove(id)}>
                  <Trash2 className="size-4" /> Remove ({sizeText(st.bytes)})
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy[id] !== undefined || !states} onClick={() => void installAddon(id)}>
                  {busy[id] !== undefined ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {st?.outdated ? 'Update' : 'Download'} ({sizeText(downloadBytes(id))})
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
