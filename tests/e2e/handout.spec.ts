import { test, expect, _electron as electron, chromium, type Browser, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// A topic's handout from start to finish: written, done a step at a time with
// answers sent from a "phone" (a browser on the upload page), marked, tried
// again, the tutor, the PDFs, and a printed question's code. Uses the real
// studywise-server when it's checked out next to this repo.

const SERVER = resolve('../studywise-server')
const hasServer = existsSync(join(SERVER, 'lib/drops.js')) && existsSync(join(SERVER, 'node_modules'))
let app: ElectronApplication
let win: Page
let phone: Browser
let dir: string
let server: ChildProcess
let base: string
const shots = process.env.HANDOUT_SHOTS
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const topics = ['The photoelectric effect', 'De Broglie waves'].map((title, i) => {
    const plan = { id: `w1t${i + 1}`, title, goal: title, sections: ['Basics'], needs: [], sources: [] }
    const content = { title, goal: title, sections: ['Photon energy', 'The formula', 'The work function'].map((heading) => ({ heading, notes: `${heading} and ${title.toLowerCase()}.`, figure: null, questions: [] })), check: [] }
    return { id: randomUUID(), course_id: courseId, week_id: weekId, key: plan.id, position: i, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  })
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week: { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}
const shot = async (name: string, page: Page = win, fullPage = true) => {
  if (!shots) return
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage })
}
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })

test.skip(!hasServer, 'needs studywise-server next to this repo')
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-handout-'))
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  server = spawn('node', ['server.js'], { cwd: SERVER, env: { PATH: process.env.PATH, HOME: dir, PORT: String(port), DATA_DIR: join(dir, 'server'), PUBLIC_URL: base, DROP_AWAY_MS: '3000' }, stdio: 'ignore' })
  await expect.poll(() => fetch(`${base}/send`).then((r) => r.status, () => 0)).toBe(200)
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: join(dir, 'app'), STUDYWISE_DROPS_URL: base, STUDYWISE_HANDIN_POLL_MS: '400' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
  phone = await chromium.launch({ channel: 'chrome' })
})
test.afterAll(async () => {
  await phone?.close()
  await app?.close()
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
})

/** Save a PDF from the menu, and where it went. */
async function pdf(item: string): Promise<string> {
  const file = join(dir, `${item.replace(/\W+/g, '-')}.pdf`)
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as unknown as typeof dialog.showSaveDialog
  }, file)
  await win.getByRole('button', { name: 'PDF', exact: true }).click()
  await win.getByRole('menuitem', { name: item }).or(win.getByRole('button', { name: item })).last().click()
  await expect.poll(() => existsSync(file) && statSync(file).size, { timeout: 20_000 }).toBeGreaterThan(5000)
  if (shots) copyFileSync(file, join(shots, `${item.replace(/\W+/g, '-')}.pdf`))
  await expect(win.locator('.print-sheet')).toHaveCount(0)
  return file
}

test('a handout, step by step from a phone, then on paper', async () => {
  test.setTimeout(150_000)
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'optics.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)
  const to = (name: string) => win.getByRole('navigation').getByRole('link', { name, exact: true }).or(win.getByRole('navigation').getByRole('button', { name, exact: true })).first().click()
  await to('Courses')
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await win.getByText('Week 1', { exact: true }).first().click()
  await shot('01-week')
  await expect(win.getByRole('button', { name: 'Handouts', exact: true })).toBeVisible()
  await win.getByRole('button', { name: 'Add a handout' }).first().click()
  await shot('02-write', win, false)
  await win.getByRole('button', { name: 'Write handout' }).click()
  await win.getByRole('button', { name: 'Open the handout' }).click({ timeout: 20_000 })
  await expect(win.getByText('0 of 2 questions right · 1 extension')).toBeVisible()

  // Step one: a worked example to read, with nothing to hand in for it, then a question.
  await expect(win.getByRole('region', { name: 'Worked Example 1.1' })).toContainText('We know the frequency and want the energy')
  // Ticking it off ticks its sections in the topic, which carries on from there in the app, and back.
  await expect(win.getByText('Ticks off in the topic: ')).toBeVisible()
  await win.getByRole('button', { name: 'I’ve done this one' }).click()
  await expect(win.getByRole('button', { name: 'Done', exact: true })).toBeVisible()
  await shot('02a-ticked')
  await win.getByRole('button', { name: /Optics 101 · Week 1/ }).click()
  const list = win.getByRole('listitem').filter({ hasText: 'The photoelectric effect' }).first()
  await expect(list.locator('ol .text-good')).toHaveCount(2)
  await shot('02aa-week-ticked')
  await list.getByRole('button', { name: 'Carry on' }).click()
  await win.getByRole('button', { name: 'Learn in the app' }).click()
  await expect(win.getByText('Section 3 of 3')).toBeVisible()
  await win.getByRole('button', { name: /^Switch to its handout/ }).or(win.getByTitle(/^Switch to its handout/)).first().click()
  await win.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(win.getByRole('button', { name: 'I’ve done this one' })).toBeVisible()
  // With no AI you can mark it yourself, and start again (more in handout-marking.spec.ts).
  await win.getByRole('button', { name: 'Check my answer' }).click()
  await shot('02b-mark-myself')
  await win.getByRole('checkbox', { name: /Method/ }).first().click()
  await win.getByRole('button', { name: 'Save my marks' }).click()
  await expect(win.getByText('0 of 2 questions right · 1 still to try')).toBeVisible()
  await expect(win.getByRole('button', { name: 'Move on' })).toBeVisible()
  await expect(win.getByText(/marked by you/)).toBeVisible()
  await shot('02c-marked-myself')
  await win.getByRole('button', { name: 'Handout options' }).click()
  await win.getByRole('button', { name: 'Start again…' }).or(win.getByRole('menuitem', { name: 'Start again…' })).click()
  await win.getByRole('button', { name: 'Start again', exact: true }).click()
  await expect(win.getByText(/marked by you/)).toBeHidden()
  // Scan the question's code.
  const code = () => win.getByRole('img', { name: 'QR code to hand it in from your phone or iPad' })
  await expect(code()).toBeVisible()
  // Powers are smaller than what they're on.
  const sizes = await win.locator('.katex').filter({ hasText: '10' }).first().evaluate((k) => [parseFloat(getComputedStyle(k).fontSize), parseFloat(getComputedStyle(k.querySelector('.msupsub .mtight')!).fontSize)])
  expect(sizes[1]).toBeLessThan(sizes[0] * 0.8)
  await shot('03-lesson')
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await win.getByRole('button', { name: 'Copy the link' }).click()
  const link = await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toMatch(/\/send#[0-9a-f]{32}$/).then(() => app.evaluate(({ clipboard }) => clipboard.readText()))
  const ph = await phone.newPage({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })
  await ph.goto(link)
  await expect(ph.locator('#title')).toHaveText('Practice 1.1: The photoelectric effect')
  await ph.locator('#file-input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await shot('04-phone', ph)
  await ph.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(win.getByText('Not quite yet')).toBeVisible({ timeout: 20_000 })
  await shot('05-not-yet')
  // The phone's ready for another go, on the same page.
  await expect(ph.locator('#send')).toBeVisible({ timeout: 10_000 })
  await ph.locator('#file-input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await ph.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(win.getByText('That’s right')).toBeVisible({ timeout: 20_000 })
  await expect(win.getByText('1 of 2 questions right')).toBeVisible()
  await shot('06-right')

  // The tutor.
  await win.getByRole('button', { name: 'Next step' }).click()
  await win.getByRole('button', { name: 'Ask the tutor' }).last().click()
  await win.getByRole('button', { name: 'Give me a pointer' }).click()
  await expect(win.getByRole('region', { name: 'Tutor' }).getByText('What does your first line tell you')).toBeVisible()
  await win.getByRole('textbox', { name: 'Ask the tutor' }).fill('Is it Planck’s constant?')
  await win.keyboard.press('Enter')
  await expect(win.getByRole('region', { name: 'Tutor' }).getByText('Is it Planck’s constant?', { exact: true })).toBeVisible()
  await expect(ph.locator('#title')).toHaveText('Practice 1.2: The photoelectric effect', { timeout: 10_000 })
  await shot('07-tutor')

  // On this computer instead.
  await win.getByRole('button', { name: 'Use this computer instead' }).click()
  await win.locator('input[type=file][multiple]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG })
  await shot('08-here')
  await win.getByRole('button', { name: 'Hand it in' }).click()
  await expect(win.getByText('Not quite yet')).toBeVisible({ timeout: 20_000 })
  // Marked too kindly: put right by hand, which leaves half the marks.
  await win.getByRole('button', { name: 'Show the full answer' }).click()
  await win.getByRole('checkbox', { checked: true }).first().click()
  await expect(win.getByText('0 of 2 marks')).toBeVisible()

  // The whole thing, and its PDFs.
  await win.getByText('Whole handout', { exact: true }).click()
  await win.getByText('Blank', { exact: true }).click()
  await shot('09-paper')
  await win.getByText('Filled in', { exact: true }).click()
  await shot('10-filled')
  await win.getByText('With your marks', { exact: true }).click()
  await shot('11-marked')
  const blank = await pdf('Blank, answers at the back')
  await pdf('Filled in, full working')
  await pdf('With your marks')
  // Every question's code is on the blank one, as a link to tap too.
  const codes = [...readFileSync(blank, 'latin1').matchAll(/\/URI \(([^)]*\/send#p[\w-]{22}\.\d+)\)/g)].map((m) => m[1])
  expect(new Set(codes).size).toBe(3)

  // Another question's printed code, straight to it, whatever the computer's showing.
  await ph.goto('about:blank')
  await ph.goto(codes.at(-1)!)
  await expect(ph.locator('#title')).toHaveText('Exam question 2.1: The photoelectric effect')
  await shot('12-printed', ph)
  await ph.locator('#file-input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await ph.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(ph.getByText(/Your computer has it/)).toBeVisible({ timeout: 15_000 })
  await shot('13-phone-done', ph)
  await win.getByText('Step by step', { exact: true }).click()
  await expect(win.getByRole('button', { name: 'Step 3: Exam question 2.1, not right yet' })).toBeVisible({ timeout: 20_000 })
  // Every practice question's been tried: the topic's ticked off, with a warning about the marks.
  await expect(win.getByText('1 of 2 questions right · 1 extension · topic ticked off')).toBeVisible()
  await expect(win.getByRole('status').filter({ hasText: 'of the marks' })).toContainText('tried every practice question')
  await shot('13b-warned')

  // On an iPad: its code opens a page with the PDF on it.
  await win.getByRole('button', { name: 'Open on iPad' }).click()
  await expect(win.locator('[data-modal]').getByRole('img', { name: /QR code/ })).toBeVisible({ timeout: 20_000 })
  await shot('14-ipad', win, false)
  await win.locator('[data-modal]').getByRole('button', { name: 'Copy the link' }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).not.toBe(link)
  const pad = await phone.newPage({ viewport: { width: 820, height: 1100 } })
  await pad.goto(await app.evaluate(({ clipboard }) => clipboard.readText()))
  await expect(pad.getByRole('link', { name: /Open the PDF/ })).toBeVisible()
  await shot('15-ipad-page', pad)
  await win.keyboard.press('Escape')

  await win.emulateMedia({ colorScheme: 'dark' })
  if (shots) await pdf('Filled in, full working')
  await shot('16-dark')
  await win.emulateMedia({ colorScheme: null })
  await win.setViewportSize({ width: 760, height: 860 })
  await shot('17-narrow')
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.getByRole('button', { name: /Optics 101 · Week 1/ }).click()
  await expect(win.locator('[data-topic-handout]')).toContainText(/1 of 2 questions right · \d+% of the marks: worth another go/)
  await shot('18-week-after')

  // The app's closed: the phone says so and won't send.
  await ph.goto('about:blank')
  await ph.goto(codes[0])
  await app.close()
  await expect(ph.getByText(/Your computer isn’t answering/)).toBeVisible({ timeout: 15_000 })
  await ph.locator('#file-input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await expect(ph.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  await shot('19-away', ph)
})
