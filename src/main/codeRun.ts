import { BrowserWindow, session } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addonFile, addonInstalled } from './services/codeAddons'
import { CODE_ADDONS, RUN_LIMITS, addonFiles, addonFor, isCodeAddonId, type CodeAddonId, type RunRequest, type RunResult } from '@shared/codeAddons'

// Runs code from walkthroughs in a locked box: a hidden window with its own
// in-memory session, no preload (so no way to call the app), Chromium's
// sandbox on, every permission refused, and every request blocked except
// studywise-run://, which serves two pages of ours and an installed add-on's
// files. Each run gets a fresh worker in it, and a window that stops answering
// is thrown away.

export const RUN_SCHEME = 'studywise-run'
const PARTITION = 'studywise-code-run'
const CSP = "default-src 'none'; script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'"
const page = (name: string) => {
  const f = [join(__dirname, '../../resources/coderun', name), join(process.resourcesPath ?? '', 'app.asar.unpacked/resources/coderun', name)].find((p) => existsSync(p))
  if (!f) throw new Error('Studywise is missing the files that run code.')
  return readFileSync(f)
}

let win: BrowserWindow | null = null
let ready = false
let queue: Promise<unknown> = Promise.resolve()

function setup(): void {
  if (ready) return
  ready = true
  const s = session.fromPartition(PARTITION)
  s.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  s.setPermissionCheckHandler(() => false)
  s.on('will-download', (e) => e.preventDefault())
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith(`${RUN_SCHEME}://`) && !d.url.startsWith('blob:') }))
  s.protocol.handle(RUN_SCHEME, (req) => {
    const u = new URL(req.url)
    const path = decodeURIComponent(u.pathname).slice(1)
    const headers = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' }
    if (u.hostname === 'box' && (path === 'index.html' || path === 'host.js')) return new Response(new Uint8Array(page(path)), { headers: { ...headers, 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/html' } })
    const [kind, id, name] = path.split('/')
    const file = u.hostname === 'box' && kind === 'addon' && isCodeAddonId(id) ? addonFile(id, name) : null
    return file ? new Response(new Uint8Array(file), { headers: { ...headers, 'Content-Type': 'application/octet-stream' } }) : new Response('', { status: 404, headers })
  })
}

async function box(): Promise<BrowserWindow> {
  setup()
  if (win && !win.isDestroyed()) return win
  win = new BrowserWindow({
    show: false,
    width: 200,
    height: 100,
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false, webgl: false }
  })
  const wc = win.webContents
  // Nothing in here talks to other machines, WebRTC included.
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => (win = null))
  await win.loadURL(`${RUN_SCHEME}://box/index.html`)
  return win
}

export const isCodeBox = (w: BrowserWindow): boolean => w === win

export function closeCodeBox(): void {
  if (win && !win.isDestroyed()) win.destroy()
  win = null
}

export function runCode(req: RunRequest): Promise<RunResult> {
  const id = addonFor(req.language)
  if (!id) return Promise.reject(new Error(`Studywise can’t run ${req.language || 'this language'} yet.`))
  if (!addonInstalled(id)) return Promise.reject(new Error(`Download the ${CODE_ADDONS[id].label} add-on first (Settings → General → Code add-ons).`))
  const next = queue.then(() => run(id, req))
  queue = next.catch(() => {})
  return next
}

let idle: ReturnType<typeof setTimeout> | null = null
async function run(id: CodeAddonId, req: RunRequest): Promise<RunResult> {
  if (idle) clearTimeout(idle)
  const limits = { ...RUN_LIMITS, loadMs: id === 'cpp' ? RUN_LIMITS.loadMs + RUN_LIMITS.compileMs : RUN_LIMITS.loadMs }
  const w = await box()
  const wc = w.webContents
  let t: ReturnType<typeof setTimeout> | undefined
  let crashed = (): void => {}
  const gone = new Promise<RunResult>((resolve) => {
    const stop = (error: string) => {
      closeCodeBox()
      resolve({ ok: false, output: '', error, timedOut: true, ms: 0 })
    }
    t = setTimeout(() => stop('It stopped answering, so it was closed.'), limits.loadMs + limits.runMs + 15_000)
    crashed = () => stop('It used too much memory or crashed, so it was closed.')
    wc.once('render-process-gone', crashed)
  })
  const js = `(async () => {
    const bytes = {}
    for (const n of ${JSON.stringify(addonFiles(id))}) { const r = await fetch('/addon/${id}/' + n); if (!r.ok) throw new Error('An add-on file is missing.'); bytes[n] = await r.arrayBuffer() }
    return window.__run(${JSON.stringify(page('worker.js').toString('utf8'))}, ${JSON.stringify(id)}, ${JSON.stringify(req)}, bytes, ${JSON.stringify(limits)})
  })()`
  try {
    return await Promise.race([w.webContents.executeJavaScript(js) as Promise<RunResult>, gone])
  } finally {
    // This run's watchdog must not outlive it, or it closes the box under a later run.
    clearTimeout(t)
    wc.off('render-process-gone', crashed)
    // Closed when it hasn't been used for a while: the compiler holds a lot of memory.
    idle = setTimeout(closeCodeBox, 2 * 60_000)
  }
}
