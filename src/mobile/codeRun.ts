// Code add-ons on the phone: kept in IndexedDB, recorded in code_addons under
// this device, and run in a locked frame. The frame has its own empty origin
// and a policy with no network, so code in it can't reach the library, and the
// code itself only runs in a worker inside it.

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { CODE_ADDONS, CODE_ADDON_IDS, RUN_LIMITS, addonFiles, addonFor, downloadBytes, unpackSource, type AddonState, type CodeAddonId, type RunRequest, type RunResult } from '@shared/codeAddons'
import { getDb, now, saveNow } from './db'
import { idb } from './idb'
import { deviceId, type SqlDb } from '../main/sync/engine'
import workerSource from '../../resources/coderun/worker.js?raw'
import hostSource from '../../resources/coderun/host.js?raw'

type Row = { version: string; bytes: number; installed_at: string }
type Files = Record<string, Uint8Array>
const device = () => deviceId(getDb() as unknown as SqlDb)
const key = (id: CodeAddonId) => `code-addon:${id}`
const kept = new Map<CodeAddonId, boolean>()

async function here(id: CodeAddonId): Promise<boolean> {
  if (!kept.has(id)) {
    const f = await idb.get<Files>('kv', key(id)).catch(() => undefined)
    kept.set(id, !!f && addonFiles(id).every((n) => n in f))
  }
  return kept.get(id)!
}

export async function addonStates(): Promise<AddonState[]> {
  const out: AddonState[] = []
  for (const id of CODE_ADDON_IDS) {
    const r = getDb().prepare('SELECT version, bytes, installed_at FROM code_addons WHERE device_id = ? AND addon = ?').get(device(), id) as Row | undefined
    const ok = !!r && (await here(id))
    const current = ok && r.version === CODE_ADDONS[id].version
    out.push({ id, installed: current, outdated: ok && !current, bytes: ok ? r.bytes : 0, installedAt: ok ? r.installed_at : null })
  }
  return out
}

export function addonsWanted(): CodeAddonId[] {
  const rows = getDb().prepare('SELECT walkthrough AS w FROM weeks WHERE walkthrough IS NOT NULL UNION ALL SELECT walkthrough FROM topics WHERE walkthrough IS NOT NULL').all() as { w: string }[]
  const ids = rows.map((r) => {
    try {
      return addonFor(String((JSON.parse(r.w) as { language?: string }).language ?? ''))
    } catch {
      return null
    }
  })
  return [...new Set(ids.filter((x): x is CodeAddonId => !!x))]
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  if (!Capacitor.isNativePlatform()) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`The download didn’t work (${res.status}). Try again.`)
    return new Uint8Array(await res.arrayBuffer())
  }
  const r = await CapacitorHttp.request({ method: 'GET', url, responseType: 'arraybuffer', connectTimeout: 15_000, readTimeout: 15 * 60_000 })
  if (r.status !== 200) throw new Error(`The download didn’t work (${r.status}). Try again.`)
  return typeof r.data === 'string' ? Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)) : new Uint8Array(r.data as ArrayBuffer)
}

export async function installAddon(id: CodeAddonId, onProgress: (fraction: number) => void): Promise<AddonState[]> {
  const total = downloadBytes(id)
  const files: Files = {}
  let got = 0
  let size = 0
  for (const s of CODE_ADDONS[id].sources) {
    const bytes = await fetchBytes(s.url)
    for (const [name, b] of await unpackSource(s, bytes)) {
      files[name] = b
      size += b.length
    }
    onProgress(Math.min(0.99, (got += s.bytes) / total))
  }
  await idb.set('kv', key(id), files)
  kept.set(id, true)
  getDb().prepare('INSERT OR REPLACE INTO code_addons (device_id, addon, version, bytes, installed_at) VALUES (?, ?, ?, ?, ?)').run(device(), id, CODE_ADDONS[id].version, size, now())
  await saveNow()
  return addonStates()
}

export async function removeAddon(id: CodeAddonId): Promise<AddonState[]> {
  await idb.del('kv', key(id))
  kept.set(id, false)
  getDb().prepare('DELETE FROM code_addons WHERE device_id = ? AND addon = ?').run(device(), id)
  await saveNow()
  return addonStates()
}

const CSP = "default-src 'none'; script-src 'unsafe-inline' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"
const LISTEN = `addEventListener('message', async (e) => { if (e.source !== parent) return; const m = e.data; parent.postMessage({ run: m.run, result: await window.__run(m.source, m.addon, m.request, m.bytes, m.limits) }, '*') }); parent.postMessage({ ready: true }, '*')`

let queue: Promise<unknown> = Promise.resolve()
let seq = 0

export function runCode(req: RunRequest): Promise<RunResult> {
  const next = queue.then(() => run(req))
  queue = next.catch(() => {})
  return next
}

async function run(request: RunRequest): Promise<RunResult> {
  const id = addonFor(request.language)
  if (!id) throw new Error(`Studywise can’t run ${request.language || 'this language'} yet.`)
  if (!(await addonStates()).find((a) => a.id === id)?.installed) throw new Error(`Download the ${CODE_ADDONS[id].label} add-on first (Settings → General → Code add-ons).`)
  const bytes = (await idb.get<Files>('kv', key(id)))!
  const limits = { ...RUN_LIMITS, loadMs: RUN_LIMITS.loadMs + (id === 'cpp' ? RUN_LIMITS.compileMs : 0) }
  const n = ++seq
  const frame = document.createElement('iframe')
  // Scripts only, and not as this app's origin.
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.style.display = 'none'
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${hostSource}\n${LISTEN}</script>`
  return new Promise<RunResult>((resolve) => {
    const finish = (r: RunResult) => {
      clearTimeout(timer)
      removeEventListener('message', onMessage)
      frame.remove()
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, output: '', error: 'It stopped answering, so it was closed.', timedOut: true, ms: 0 }), limits.loadMs + limits.runMs + 15_000)
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return
      if (e.data?.ready) frame.contentWindow!.postMessage({ run: n, source: workerSource, addon: id, request, bytes, limits }, '*')
      else if (e.data?.run === n) finish(e.data.result as RunResult)
    }
    addEventListener('message', onMessage)
    document.body.appendChild(frame)
  })
}
