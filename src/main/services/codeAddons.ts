import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDb, now } from '../db'
import { paths } from '../paths'
import { deviceId, type SqlDb } from '../sync/engine'
import { CODE_ADDONS, CODE_ADDON_IDS, addonFiles, addonFor, downloadBytes, unpackSource, type AddonState, type CodeAddonId } from '@shared/codeAddons'

// Code add-ons on this computer: downloaded when you ask, kept outside the
// library (so they're not backed up or synced), and recorded in code_addons
// under this device.

type Row = { version: string; bytes: number; installed_at: string }
const device = () => deviceId(getDb() as unknown as SqlDb)
const dir = (id: CodeAddonId) => join(paths.codeAddons, id)
const row = (id: CodeAddonId) => getDb().prepare('SELECT version, bytes, installed_at FROM code_addons WHERE device_id = ? AND addon = ?').get(device(), id) as Row | undefined

export function addonStates(): AddonState[] {
  return CODE_ADDON_IDS.map((id) => {
    const r = row(id)
    const here = !!r && addonFiles(id).every((f) => existsSync(join(dir(id), f)))
    const current = here && r.version === CODE_ADDONS[id].version
    return { id, installed: current, outdated: here && !current, bytes: here ? r.bytes : 0, installedAt: here ? r.installed_at : null }
  })
}

/** Add-ons the library's walkthroughs would use. */
export function addonsWanted(): CodeAddonId[] {
  const rows = getDb().prepare("SELECT DISTINCT json_extract(walkthrough, '$.language') AS l FROM (SELECT walkthrough FROM weeks UNION ALL SELECT walkthrough FROM topics) WHERE walkthrough IS NOT NULL AND json_valid(walkthrough)").all() as { l: string | null }[]
  return [...new Set(rows.map((r) => addonFor(r.l ?? '')).filter((x): x is CodeAddonId => !!x))]
}

export const addonInstalled = (id: CodeAddonId): boolean => addonStates().find((a) => a.id === id)!.installed

const installing = new Map<CodeAddonId, Promise<AddonState[]>>()

/** Download an add-on (one download at a time for each). onProgress: 0–1. */
export function installAddon(id: CodeAddonId, onProgress: (fraction: number) => void = () => {}): Promise<AddonState[]> {
  const cur = installing.get(id)
  if (cur) return cur
  const p = download(id, onProgress).finally(() => installing.delete(id))
  installing.set(id, p)
  return p
}

async function download(id: CodeAddonId, onProgress: (fraction: number) => void): Promise<AddonState[]> {
  const a = CODE_ADDONS[id]
  const total = downloadBytes(id)
  const tmp = join(paths.codeAddons, `${id}.part`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  try {
    let got = 0
    let kept = 0
    for (const s of a.sources) {
      const res = await fetch(s.url, { signal: AbortSignal.timeout(15 * 60_000) }).catch(() => null)
      if (!res?.ok || !res.body) throw new Error(res ? `The download didn’t work (${res.status}). Try again.` : 'Can’t reach the download. Check your internet and try again.')
      const buf = new Uint8Array(s.bytes)
      let at = 0
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        if (at + part.length > s.bytes) throw new Error('The download isn’t the file Studywise expected, so it wasn’t installed. Try again.')
        buf.set(part, at)
        at += part.length
        onProgress(Math.min(0.99, (got + at) / total))
      }
      got += s.bytes
      for (const [name, bytes] of await unpackSource(s, buf.subarray(0, at))) {
        writeFileSync(join(tmp, name), bytes)
        kept += bytes.length
      }
    }
    rmSync(dir(id), { recursive: true, force: true })
    renameSync(tmp, dir(id))
    getDb().prepare('INSERT OR REPLACE INTO code_addons (device_id, addon, version, bytes, installed_at) VALUES (?, ?, ?, ?, ?)').run(device(), id, a.version, kept, now())
    onProgress(1)
    return addonStates()
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

export function removeAddon(id: CodeAddonId): AddonState[] {
  rmSync(dir(id), { recursive: true, force: true })
  getDb().prepare('DELETE FROM code_addons WHERE device_id = ? AND addon = ?').run(device(), id)
  return addonStates()
}

/** One of an installed add-on's files (only ever the ones it lists). */
export function addonFile(id: CodeAddonId, name: string): Buffer | null {
  if (!addonFiles(id).includes(name)) return null
  const f = join(dir(id), name)
  return existsSync(f) ? readFileSync(f) : null
}
