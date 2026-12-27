import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// "How cooked am I" from an exam date, then a worksheet: written, handed in as a photo, marked, and a mark corrected.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.WORKSHEET_SHOTS

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const titles = ['Light as particles', 'The photoelectric effect', 'The work function', 'Threshold frequency', 'Stopping potential', 'De Broglie waves']
  const topics = titles.map((title, i) => {
    const plan = { id: `w1t${i + 1}`, title, goal: title, sections: ['Basics'], needs: [], sources: [] }
    const content = { title, goal: title, sections: [{ heading: 'Basics', notes: `Notes about ${title.toLowerCase()}.`, figure: null, questions: [] }], check: [] }
    return { id: randomUUID(), course_id: courseId, week_id: weekId, key: plan.id, position: i, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  })
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const shot = async (name: string) => {
  if (!shots) return
  await win.waitForTimeout(800)
  await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-worksheet-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir, STUDYWISE_DROPS_URL: 'http://127.0.0.1:9' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('the meter, and a worksheet handed in as a photo and marked', async () => {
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
  const nav = win.getByRole('navigation')
  const to = (name: string) => nav.getByRole('link', { name, exact: true }).or(nav.getByRole('button', { name, exact: true })).first().click()
  await to('Courses')
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await win.getByRole('button', { name: 'Start cramming…' }).click()

  // No exam yet: set one six days off, four of them to revise, and the meter says how many topics a day.
  await win.getByLabel('Exam date').fill(new Date(Date.now() + 6 * 86_400_000).toLocaleDateString('en-CA'))
  await win.getByRole('button', { name: 'Set exam date' }).click()
  await expect(win.getByRole('meter', { name: 'How cooked you are' })).toBeVisible()
  await expect(win.getByText('3 topics a day')).toBeVisible()
  await shot('1-cram')
  await win.getByLabel('The mark you’re aiming for').selectOption('40')
  await expect(win.getByText('1 topic a day')).toBeVisible()
  await win.getByLabel('The mark you’re aiming for').selectOption('70')
  await to('Courses')
  await expect(win.getByRole('group', { name: 'Exams, soonest first' })).toBeVisible()
  await to('Home')
  await expect(win.getByRole('meter')).toHaveCount(1)
  await shot('2-home')
  const exam = win.getByRole('article', { name: 'How cooked: Optics 101' })
  await exam.getByRole('button', { name: /Optics 101/ }).click()
  await expect(exam.getByText('Light as particles')).toBeVisible()
  await shot('2b-home-open')
  await exam.getByRole('button', { name: 'Cram mode' }).click()

  // A worksheet.
  await win.getByRole('button', { name: /^Worksheets/ }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Worksheets')
  await win.getByRole('spinbutton', { name: 'Questions' }).fill('3')
  // A past paper as a PDF: its pages are kept as example pictures.
  await win.locator('input[type=file]').setInputFiles('tests/fixtures/photoelectric-lecture.pdf')
  await expect(win.getByRole('list', { name: 'Example screenshots' }).getByRole('listitem')).toHaveCount(12, { timeout: 30000 })
  await shot('3-new')
  await win.getByRole('button', { name: 'Write the worksheet' }).click()
  await win.getByRole('list', { name: 'Your worksheets' }).getByRole('button', { name: 'Open' }).click({ timeout: 20000 })
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Photon energy practice')
  await expect(win.getByRole('list', { name: 'Questions' }).locator('> li')).toHaveCount(3)
  await shot('4-worksheet')
  // At the bottom, by where you'd add photos (it's at the top too).
  await win.getByRole('region', { name: 'Hand in your answers' }).getByRole('button', { name: 'Send from my phone or iPad' }).click()
  // No upload server here: it says so, rather than showing a code that goes nowhere.
  await expect(win.getByText(/Couldn’t reach 127\.0\.0\.1/)).toBeVisible()
  await expect(win.getByRole('img', { name: /QR code/ })).toHaveCount(0)
  await shot('5-qr')
  await win.keyboard.press('Escape')

  // Handed in, and marked by itself.
  await win.locator('input[type=file][multiple]').setInputFiles({ name: 'page-1.png', mimeType: 'image/png', buffer: PNG })
  await expect(win.getByRole('list', { name: 'Pages' }).getByRole('listitem')).toHaveCount(1)
  await win.getByRole('button', { name: 'Hand it in' }).click()
  await expect(win.getByText('6 of 9 marks')).toBeInViewport({ timeout: 20000 })
  await shot('6-marked')
  // The marker got one wrong.
  await win.getByRole('list', { name: 'Marks for question 1' }).getByRole('checkbox', { checked: false }).click()
  await expect(win.getByText('7 of 9 marks')).toBeVisible()

  if (shots) {
    await win.evaluate(() => {
      window.print = () => {}
    })
    await win.getByRole('button', { name: 'Print' }).click()
    await win.waitForTimeout(400)
    await win.emulateMedia({ media: 'print' })
    await shot('7-print')
    await win.emulateMedia({ media: null })
    await win.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await win.emulateMedia({ colorScheme: 'dark' })
    await shot('8-dark')
    await win.setViewportSize({ width: 800, height: 860 })
    await shot('9-narrow')
    await win.setViewportSize({ width: 1280, height: 860 })
    await win.emulateMedia({ colorScheme: null })
  }
  // And on the Tests page.
  await to('Tests')
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await expect(win.getByText('Photon energy practice', { exact: true })).toBeVisible()
  await shot('10-tests')
  // One for a whole week, from its page: a question on each of its six topics, listed there once written.
  await win.getByRole('button', { name: 'Open the course' }).click()
  await win.getByText('Week 1', { exact: true }).first().click()
  await shot('11-week')
  // The one written above was for every week, so it isn't this week's.
  await expect(win.getByRole('region', { name: 'Worksheets' })).toHaveCount(0)
  await win.getByRole('button', { name: 'Add a worksheet' }).click()
  const mine = win.getByRole('region', { name: 'Worksheets' }).getByRole('button', { name: /Week 1 worksheet/ })
  await expect(mine).toContainText('6 questions', { timeout: 20000 })
  await mine.scrollIntoViewIfNeeded()
  await shot('12-week-sheet')
  await mine.click()
  await expect(win.getByRole('list', { name: 'Questions' }).locator('> li')).toHaveCount(6)
  for (const t of ['Light as particles', 'De Broglie waves']) await expect(win.getByText(t)).toHaveCount(1)
  // And under its week in the course's list, a click away.
  await to('Courses')
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  const listed = win.getByRole('list', { name: 'Week 1 worksheets' }).getByRole('button', { name: /Week 1 worksheet/ })
  await expect(listed).toContainText('Not done yet')
  await expect(win.getByRole('list', { name: 'Week 1 worksheets' }).getByRole('listitem')).toHaveCount(1)
  await shot('13-course')
  await listed.click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Week 1 worksheet')
})
