/// <reference lib="dom" />
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The marketplace's terms of use, against the real studywise-server (next to this
// repo, as ../studywise-server): off until an admin switches them on; then, connected
// with an account that hasn't accepted them, the whole app waits behind them,
// keyboard shortcuts too, until you agree or disconnect.

const SERVER = join(__dirname, '../../../studywise-server')
test.skip(!existsSync(join(SERVER, 'server.js')), 'needs ../studywise-server')

let app: ElectronApplication
let win: Page
let dir: string
let data: string
let server: ChildProcess
const port = 39000 + Math.floor(Math.random() * 900)
const url = `http://127.0.0.1:${port}`
let key = ''

const forget = () => {
  const file = join(data, 'db.json')
  const d = JSON.parse(readFileSync(file, 'utf8'))
  delete d.users.find((u: { name: string }) => u.name === 'gatetest').termsAccepted
  writeFileSync(file, JSON.stringify(d))
}
/** Admin → Settings → Terms of use (the server reads its file on every request). */
const requireTerms = (on: boolean) => {
  const file = join(data, 'db.json')
  const d = JSON.parse(readFileSync(file, 'utf8'))
  d.settings = { ...(d.settings ?? {}), requireTerms: on }
  writeFileSync(file, JSON.stringify(d))
}
const accepted = () => JSON.parse(readFileSync(join(data, 'db.json'), 'utf8')).users.find((u: { name: string }) => u.name === 'gatetest').termsAccepted

test.beforeAll(async () => {
  data = mkdtempSync(join(tmpdir(), 'sw-e2e-terms-srv-'))
  server = spawn(process.execPath, ['server.js'], { cwd: SERVER, env: { ...process.env, PORT: String(port), DATA_DIR: data, TRUST_PROXY: '0' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((ok) => server.stdout!.once('data', ok))
  // An account made before the terms existed, with a key for the app.
  const signup = await fetch(`${url}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'gatetest', password: 'correct horse', acceptTerms: true }) })
  const cookie = signup.headers.get('set-cookie')!.split(';')[0]
  key = ((await (await fetch(`${url}/api/keys`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{}' })).json()) as { key: string }).key
  forget()

  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-terms-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
})

test.afterAll(async () => {
  await app?.close()
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
  rmSync(data, { recursive: true, force: true })
})

test('terms switched on and not accepted: the app waits behind them until you agree or disconnect; switched off, nothing', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 12; i++) {
    const start = win.getByRole('button', { name: 'Start', exact: true })
    const next = win.getByRole('button', { name: /^(Continue|Skip for now)$/ })
    if (await start.isVisible()) await start.click()
    else if (await next.isVisible()) await next.click()
    else if (!(await win.getByText('Welcome to Studywise.').isVisible())) break
    await win.waitForTimeout(300)
  }
  const gate = win.getByRole('dialog', { name: 'Terms of use' })
  await expect(gate).toHaveCount(0)

  // Connecting works (who you are is allowed), and then the terms are asked for.
  const who = await win.evaluate(async ([u, k]) => (globalThis as unknown as { studywise: { market: { configure: (i: unknown) => Promise<{ user: string }> } } }).studywise.market.configure({ url: u, key: k }), [url, key] as const)
  expect(who.user).toBe('gatetest')
  // Off (the server's default): nothing in the way, even never having accepted them.
  await win.reload()
  await expect(win.getByRole('navigation').first()).toBeVisible()
  await win.waitForTimeout(1500)
  await expect(gate).toHaveCount(0)
  // An admin switches them on: the app waits behind them.
  requireTerms(true)
  await win.reload()
  await expect(gate).toBeVisible()
  await expect(gate.getByRole('button', { name: 'Read the terms of use' })).toBeVisible()
  if (process.env.TERMS_SHOTS) await win.screenshot({ path: join(process.env.TERMS_SHOTS, 'desktop-gate.png') })

  // Shortcuts wait too: ⌘K / Ctrl+K doesn't open the command palette.
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  await win.waitForTimeout(300)
  await expect(win.getByPlaceholder(/command|search/i)).toHaveCount(0)

  // "I agree" only once the box is ticked; then it's gone, and the server has it, from the app.
  const agree = gate.getByRole('button', { name: 'I agree' })
  await expect(agree).toBeDisabled()
  await gate.getByRole('checkbox').check()
  await agree.click()
  await expect(gate).toHaveCount(0)
  expect(accepted()).toMatchObject({ via: 'key' })
  await win.reload()
  await expect(win.getByRole('navigation').first()).toBeVisible()
  await win.waitForTimeout(1500)
  await expect(gate).toHaveCount(0)

  // Not agreeing: disconnecting (asked twice) lets you carry on without the marketplace.
  forget()
  await win.reload()
  await expect(gate).toBeVisible()
  await gate.getByRole('button', { name: 'Disconnect from the marketplace' }).click()
  await gate.getByRole('button', { name: /^Disconnect \(/ }).click()
  await expect(gate).toHaveCount(0)
  const status = await win.evaluate(() => (globalThis as unknown as { studywise: { market: { status: () => Promise<{ connected?: boolean; hasKey?: boolean }> } } }).studywise.market.status())
  expect(JSON.stringify(status)).not.toMatch(/"(connected|hasKey)":true/)
})
