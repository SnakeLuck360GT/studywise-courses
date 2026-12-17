import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// When a coding test's time runs out you're told, but it isn't marked: you keep going and finish when you're ready.

let app: ElectronApplication
let win: Page
let dir: string

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-codetime-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1360, height: 900 })
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

test('time’s up: told, not marked, and you can carry on', async () => {
  const call = <T>(d: string, m: string, i?: unknown) => win.evaluate(([d, m, i]) => (globalThis as unknown as { studywise: Record<string, Record<string, (x: unknown) => Promise<unknown>>> }).studywise[d as string][m as string](i), [d, m, i]) as Promise<T>
  const file = join(dir, 'notes.md')
  writeFileSync(file, 'Loops in Python.')
  const c = await call<{ id: string }>('courses', 'create', { name: 'Timed', level: 'first-year', weekLabel: 'Week 1', files: [file] })
  const job = await call<{ id: string }>('courses', 'writeCodeTest', { courseId: c.id, setup: { weekIds: [], kinds: ['predict'], count: 1, minutes: 10, difficulty: 'easy', examples: false, instructions: '' } })
  await expect.poll(async () => (await call<{ status: string }>('jobs', 'get', { id: job.id })).status, { timeout: 15000 }).toBe('done')
  await win.clock.install()
  const nav = win.getByRole('navigation')
  await nav.getByRole('button', { name: 'Tests', exact: true }).click()
  await win.getByRole('heading', { name: 'Timed', level: 3 }).click()
  await win.getByRole('button', { name: /^(Sit it|Take it)$/ }).first().click()
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(win.getByText(/^Question 1 of 1/)).toBeVisible()
  await win.clock.fastForward('10:05')
  await expect(win.getByText(/Time’s up! You can keep going/)).toBeVisible()
  await expect(win.getByText(/Time’s up \+0:0\d/)).toBeVisible()
  // Still sitting it: nothing marked, and the answer can still be put in.
  await expect(win.getByText(/of 1 right/)).toHaveCount(0)
  await win.getByPlaceholder('Type the output exactly').fill('3\n1')
  await win.getByRole('button', { name: 'Finish and mark' }).last().click()
  await expect(win.getByText('1 of 1 right')).toBeVisible({ timeout: 20000 })
})
