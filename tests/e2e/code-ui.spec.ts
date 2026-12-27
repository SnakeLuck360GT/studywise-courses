import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The whole way through: a SQL walkthrough with its example databases, the
// popup that downloads the add-on, running code and marking it. Downloads the
// SQL add-on, so it only runs when asked: CODE_ADDONS=1 npx playwright test code-ui

test.skip(!process.env.CODE_ADDONS, 'downloads the SQL add-on')
let app: ElectronApplication
let win: Page
let dir: string
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-codeui-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 1000 })
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})
const shot = async (n: string) => process.env.WALKTHROUGH_SHOTS && win.screenshot({ path: join(process.env.WALKTHROUGH_SHOTS, `${n}.png`) })

test('asks to download, then runs and marks SQL on the example databases', async () => {
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  type Api = Record<string, Record<string, (i?: unknown) => Promise<never>>>
  const ids = await win.evaluate(async () => {
    const api = (globalThis as unknown as { studywise: Api }).studywise
    const c = (await api.courses.create({ name: 'Databases' })) as { id: string }
    const w = (await api.courses.addWeek({ courseId: c.id, label: 'SQL week' })) as { id: string }
    await api.courses.addNotes({ weekId: w.id, text: 'SQL notes: WHERE keeps rows.' }).catch(() => {})
    return { courseId: c.id, weekId: w.id }
  })
  await win.evaluate(async (i) => (globalThis as unknown as { studywise: Api }).studywise.courses.writeWalkthrough({ weekId: i.weekId, instructions: 'SQL please' }), ids).catch((e) => console.log('write', e.message))
  await expect.poll(() => win.evaluate(async (i) => ((await (globalThis as unknown as { studywise: Api }).studywise.courses.get({ id: i.courseId })) as unknown as { weeks: { walkthrough: unknown }[] }).weeks.some((w) => !!w.walkthrough), ids), { timeout: 30_000 }).toBe(true)
  const h1 = win.getByRole('heading', { level: 1 })
  await win.getByRole('navigation').getByRole('button', { name: 'Courses', exact: true }).first().click()
  await expect(h1).toHaveText('Courses')
  await win.waitForTimeout(600)
  await win.getByRole('heading', { level: 3, name: 'Databases' }).click()
  await expect(h1).toHaveText('Databases')
  await win.waitForTimeout(600)
  await win.getByText('SQL week').first().click()
  await expect(h1).toHaveText('SQL week')
  await win.locator('[data-walkthrough-card]').getByRole('button').first().click()
  await expect(win.locator('[data-code-addon-ask]')).toBeVisible()
  await shot('1-ask')
  await win.getByRole('button', { name: 'Not now' }).click()
  await expect(win.getByRole('button', { name: /Get the SQL add-on/ })).toBeVisible()
  await win.getByRole('button', { name: /Get the SQL add-on/ }).click()
  await win.getByRole('button', { name: /^Download \(/ }).click()
  await expect(win.locator('[data-code-addon-ask]')).toBeHidden({ timeout: 60_000 })
  await expect(win.getByText('Your code runs on this device.')).toBeVisible()
  await win.getByRole('button', { name: /^Start/ }).click()
  const ex = win.locator('[data-exercise]')
  await win.getByRole('button', { name: 'Run the example' }).click()
  await expect(win.locator('[data-ran="ok"]').first()).toBeVisible()
  await ex.locator('[data-example-data] button').click()
  await expect(ex.locator('[data-example-data] [data-result-table]')).toBeVisible()
  const type = (s: string) => ex.locator('.cm-content').first().fill(s)
  await type('select name from staff where pay > 20')
  await ex.getByRole('button', { name: 'Check' }).click()
  await expect(ex.locator('[data-quick-check="wrong"]')).toBeVisible()
  await shot('2-wrong')
  await type('select nme from staff')
  await ex.getByRole('button', { name: 'Check' }).click()
  await expect(ex.getByText(/no such column/)).toBeVisible()
  // Small letters, and not how the saved answer is written: still right.
  await type('select s.name from staff s where not (s.pay < 20)')
  await ex.getByRole('button', { name: 'Check' }).click()
  await expect(ex.locator('[data-quick-check="ok"]')).toBeVisible()
  await expect(ex.getByText(/works on different data too/)).toBeVisible()
  await shot('3-right')
})
