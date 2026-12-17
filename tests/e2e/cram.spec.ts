import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Cram mode: add past-paper screenshots, say how long you have, get a timed paper, do it under
// exam conditions, hand it in, go over the mistakes; then a plan of daily papers until the exam.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.CRAM_SHOTS

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const headings = ['Photons carry energy', 'The work function', 'Threshold frequency']
  const content = {
    title: 'Light as particles',
    goal: 'Why light behaves like particles',
    sections: headings.map((heading) => ({ heading, notes: `Notes about ${heading.toLowerCase()}.`, figure: null, questions: [] })),
    check: []
  }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-cram-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

// A 1x1 PNG, standing in for a screenshot of a past paper.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('cram: a timed paper in the style of past-paper screenshots, marked, then gone over; and a plan until the exam', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  // Today's login celebration.
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'optics.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)

  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Optics 101')

  await win.getByRole('button', { name: 'Start cramming…' }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Cram mode')

  // Examples: the box to type them in is shut; text pasted anywhere on the page goes in it. And a screenshot of a past paper.
  await expect(win.getByPlaceholder(/Paste or type example questions/)).toHaveCount(0)
  await win.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', '1. Explain why X happens. [4 marks]')
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(win.getByPlaceholder(/Paste or type example questions/)).toHaveValue('1. Explain why X happens. [4 marks]')
  await win.locator('input[type=file]').setInputFiles({ name: 'paper-2023.png', mimeType: 'image/png', buffer: PNG })
  await expect(win.getByRole('img', { name: 'paper-2023.png' })).toBeVisible()

  // 20 minutes, all of it on the clock: 8 multiple choice and two essays.
  await win.getByRole('button', { name: '20 min' }).click()
  await expect(win.getByText('8 multiple choice and 2 essays (12 marks) · 20 marks')).toBeVisible()
  // Leaving time to go over it: 14 on the clock, 6 multiple choice and an 8-mark essay.
  await win.getByRole('button', { name: 'Leave time to go over it' }).click()
  await expect(win.getByText('6 multiple choice and 1 essay (8 marks) · 14 marks')).toBeVisible()
  // Opus or Sonnet, for this paper.
  await win.getByRole('button', { name: 'Sonnet' }).click()
  await shot('1-setup')
  await win.getByRole('button', { name: /Write a 20-minute paper/ }).click()
  await expect(win.getByRole('button', { name: /Start the paper/ })).toBeVisible({ timeout: 20000 })
  await shot('2-ready')
  await win.getByRole('button', { name: /Start the paper/ }).click()
  await expect(win.getByRole('heading', { name: 'Exam conditions' })).toBeVisible()
  await win.getByRole('button', { name: /Start the clock/ }).click()
  await expect(win.getByRole('timer')).toContainText(/1[34]:\d\d/)

  // Nothing is marked as you go: pick the right one for three, a wrong one for the rest.
  for (let i = 0; i < 6; i++) {
    await win.getByRole('button', { name: i < 3 ? /One photon with enough energy/ : /Heating the metal slowly/ }).click()
    await win.getByRole('button', { name: /^Next/ }).click()
  }
  await win.getByPlaceholder(/Write your answer/).fill('One photon frees one electron, and red photons have too little energy each, so brightness does not help.')
  await expect(win.getByText('7/7 answered')).toBeVisible()
  await shot('3-essay')
  await win.getByRole('button', { name: 'Hand it in' }).click()

  // Gone over: the score, and the mistakes laid out.
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Go over it', { timeout: 20000 })
  await expect(win.getByRole('heading', { name: 'Your mistakes' })).toBeVisible()
  await expect(win.getByText('You picked: Heating the metal slowly').first()).toBeVisible()
  await expect(win.getByText(/3 you got full marks on|4 you got full marks on/)).toBeVisible()
  await shot('4-review')
  await win.getByRole('button', { name: /Back to cram/ }).click()
  await expect(win.getByRole('heading', { name: 'Papers you’ve done' })).toBeVisible()
  await expect(win.getByRole('heading', { name: 'Your topic map' })).toBeVisible()

  // Take it again: every one right this time, and the first score is kept beside it.
  await win.getByRole('button', { name: /Take it again/ }).click()
  await expect(win.getByText(/You’ve done this one before: \d+% last time/)).toBeVisible()
  await shot('4b-again')
  await win.getByRole('button', { name: /Start the clock/ }).click()
  for (let i = 0; i < 6; i++) {
    await win.getByRole('button', { name: /One photon with enough energy/ }).click()
    await win.getByRole('button', { name: /^Next/ }).click()
  }
  await win.getByRole('button', { name: 'Hand it in' }).click()
  await win.getByRole('button', { name: 'Hand it in' }).last().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Go over it', { timeout: 20000 })
  await win.getByRole('button', { name: /Back to cram/ }).click()
  await expect(win.getByText(/before: \d+%/)).toBeVisible()
  await win.getByRole('heading', { name: 'Papers you’ve done' }).scrollIntoViewIfNeeded()
  await shot('4c-done-again')

  // Until the exam: 3 days of 30 minutes, today's paper written when you start it.
  await win.getByRole('button', { name: 'Until the exam' }).click()
  await win.getByLabel('Days until the exam').fill('3')
  await win.getByRole('button', { name: '30 min' }).click()
  await win.getByRole('button', { name: 'Make my plan' }).click()
  await expect(win.getByText('0 of 3 done')).toBeVisible()
  await shot('5-plan')
  await win.getByRole('button', { name: /Write today’s paper/ }).click()
  await expect(win.getByRole('button', { name: /^Start$/ })).toBeVisible({ timeout: 20000 })

  // The screenshot is kept with the course: the end-of-course test has it too.
  await win.getByRole('button', { name: 'Optics 101' }).click()
  await expect(win.getByText(/1 paper done · last \d+%/)).toBeVisible()
  await win.getByRole('button', { name: 'Set up a test…' }).click()
  await expect(win.getByRole('img', { name: 'paper-2023.png' })).toBeVisible()
})
