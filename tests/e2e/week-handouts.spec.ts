import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'
import { PDFParse } from 'pdf-parse'

// All of a week's handouts as one PDF: a cover with the course and the week, then
// each topic's handout, leaving out topics without one. No server to give out
// codes here, so the blank one is made without them.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.HANDOUT_SHOTS

const handout = (title: string) => ({
  title,
  aims: [`Explain ${title.toLowerCase()}`],
  blocks: [
    { type: 'heading', text: 'The idea' },
    { type: 'notes', md: `Notes on ${title.toLowerCase()}: $E = hf$.` },
    { type: 'question', kind: 'practice', stem: '', parts: [{ q: `What is ${title.toLowerCase()}?`, working: `Working for ${title}`, answer: `Answer for ${title}`, points: ['Says what it is'] }] }
  ],
  written_at: '2026-12-01T10:00:00.000Z'
})

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const topics = ['Photons', 'Electron waves', 'No sheet'].map((title, i) => {
    const plan = { id: `w1t${i + 1}`, title, goal: title, sections: ['Basics'], needs: [], sources: [] }
    const content = { title, goal: title, sections: [{ heading: 'Basics', notes: `${title}.`, figure: null, questions: [] }], check: [] }
    return { id: randomUUID(), course_id: courseId, week_id: weekId, key: plan.id, position: i, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}', ...(i < 2 ? { handout: JSON.stringify(handout(title)) } : {}) }
  })
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week: { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-week-handouts-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: join(dir, 'app'), STUDYWISE_DROPS_URL: 'http://127.0.0.1:9' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Save the week's PDF from its menu: the name it suggested, and each page's text. */
async function weekPdf(item: string): Promise<{ name: string; pages: string[] }> {
  const file = join(dir, `${item.replace(/\W+/g, '-')}.pdf`)
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async (...a: unknown[]) => {
      ;(globalThis as Record<string, unknown>).suggested = (a.at(-1) as { defaultPath: string }).defaultPath
      return { canceled: false, filePath }
    }) as unknown as typeof dialog.showSaveDialog
  }, file)
  await win.getByRole('button', { name: 'Handouts PDF' }).click()
  await win.getByRole('button', { name: item }).click()
  await expect.poll(() => existsSync(file), { timeout: 20_000 }).toBe(true)
  await expect(win.locator('.print-sheet')).toHaveCount(0)
  if (shots) copyFileSync(file, join(shots, basename(file)))
  const parser = new PDFParse({ data: readFileSync(file) })
  const pages = (await parser.getText()).pages.map((p) => p.text)
  await parser.destroy()
  return { name: basename(await app.evaluate(() => (globalThis as Record<string, unknown>).suggested as string)), pages }
}

test('a week’s handouts in one PDF', async () => {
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
  await win.getByRole('navigation').getByRole('link', { name: 'Courses', exact: true }).or(win.getByRole('navigation').getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await win.getByText('Week 1', { exact: true }).first().click()

  await expect(win.getByRole('button', { name: 'Handouts PDF' })).toBeVisible()
  if (shots) await win.screenshot({ path: join(shots, 'week.png') })
  const blank = await weekPdf('Blank, answers at the back of each')
  expect(blank.name).toBe('Optics 101 – Week 1 handouts.pdf')
  // The cover, then each handout and its answers, from a new page each.
  expect(blank.pages).toHaveLength(5)
  for (const text of ['Optics 101', 'Week 1', 'Photons', 'Electron waves']) expect(blank.pages[0]).toContain(text)
  expect(blank.pages.join('\n')).not.toContain('No sheet')
  expect(blank.pages[1]).toContain('What is photons?')
  expect(blank.pages[1]).not.toContain('Answer for Photons')
  expect(blank.pages[2]).toContain('Answer for Photons')
  expect(blank.pages[3]).toContain('What is electron waves?')
  expect(blank.pages[4]).toContain('Answer for Electron waves')
  for (const p of blank.pages) expect(p).toContain('Optics 101 – Week 1 handouts')

  const filled = await weekPdf('Filled in, full working')
  expect(filled.name).toBe('Optics 101 – Week 1 handouts (filled in).pdf')
  expect(filled.pages).toHaveLength(3)
  expect(filled.pages[1]).toContain('Working for Photons')

  // One topic's own still saves by itself.
  const one = join(dir, 'one.pdf')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as unknown as typeof dialog.showSaveDialog
  }, one)
  await win.getByRole('button', { name: 'Open the handout' }).first().click()
  await win.getByRole('button', { name: 'PDF', exact: true }).click()
  await win.getByRole('button', { name: 'Filled in, full working' }).click()
  await expect.poll(() => existsSync(one), { timeout: 20_000 }).toBe(true)
})
