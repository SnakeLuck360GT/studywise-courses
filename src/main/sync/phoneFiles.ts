// Files a phone sends to this computer (slides for a week, cards to import…).
// The phone has no paths of its own, so each file is saved in a temporary
// folder here and the phone is told its path, to use like one picked on the
// computer. A phone can't point a request at any other file: only ones it sent,
// and weeks downloaded from the marketplace.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { PHONE_FILE_EXT } from '@shared/mobile'

const uploads = () => join(tmpdir(), 'studywise-phone')
/** Where services/market.download puts weeks. */
const market = () => join(tmpdir(), 'studywise-market')
const KEEP_MS = 24 * 60 * 60_000
const ALL_EXT = new Set<string>(Object.values(PHONE_FILE_EXT).flat())

/** Just the name, with nothing that could lead out of the folder. */
function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim()
  return base.length > 150 ? base.slice(-150) : base
}

/** Old uploads go: what was made from them keeps its own copy. */
function tidy(): void {
  try {
    for (const d of readdirSync(uploads())) {
      const p = join(uploads(), d)
      if (Date.now() - statSync(p).mtimeMs > KEEP_MS) rmSync(p, { recursive: true, force: true })
    }
  } catch {
    /* nothing there yet */
  }
}

export function saveUpload(name: string, data: Uint8Array): string {
  const safe = safeName(name)
  const ext = /\.[a-z0-9]+$/i.exec(safe)?.[0].toLowerCase() ?? ''
  if (!ALL_EXT.has(ext)) throw new Error(`${safe || 'That file'} can’t be used here.`)
  tidy()
  const dir = join(uploads(), randomUUID())
  mkdirSync(dir, { recursive: true })
  const file = join(dir, safe)
  writeFileSync(file, data)
  return file
}

/** Whether a path is a file a phone sent, or a week from the marketplace. */
export function phoneMayUse(path: string): boolean {
  try {
    const real = realpathSync(path)
    return [uploads(), market()].some((dir) => {
      try {
        return real.startsWith(realpathSync(dir) + sep)
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

/** Every file path in a request (`file` or `files`, at any depth). */
export function pathsIn(input: unknown): string[] {
  if (Array.isArray(input)) return input.flatMap(pathsIn)
  if (!input || typeof input !== 'object') return []
  return Object.entries(input).flatMap(([k, v]) => {
    if (k === 'file' && typeof v === 'string') return [v]
    if (k === 'files' && Array.isArray(v)) return v.flatMap((f) => (typeof f === 'string' ? [f] : pathsIn(f)))
    return pathsIn(v)
  })
}

/** Requests that open a file window on the computer when they come without a file. */
const NEEDS_FILE = new Set(['courses.addFiles', 'courses.previewWeek', 'courses.importWeek', 'io.importCards', 'io.importDeck', 'io.importNotes'])

/** Why a phone's request can't run, or null when it can. */
export function refuseFiles(channel: string, input: unknown): string | null {
  const paths = pathsIn(input)
  if (paths.some((p) => !phoneMayUse(p))) return 'That file isn’t one this phone sent. Pick it again.'
  if (NEEDS_FILE.has(channel) && !paths.length) return 'Pick a file first.'
  return null
}
