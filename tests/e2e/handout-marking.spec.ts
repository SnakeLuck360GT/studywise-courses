import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Doing a handout in the app: typing answers, ticking the marks yourself or
// having the AI marker check them, and ticking a section you already know.
// Needs no upload server (sending photos from a phone is in handout.spec.ts).

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.HANDOUT_SHOTS

async function studyweek(): Promise<Buffer> {
  const [courseId, weekId] = [randomUUID(), randomUUID()]
  const title = 'The photoelectric effect'
  const plan = { id: 'w1t1', title, goal: title, sections: ['Basics'], needs: [], sources: [] }
  const content = { title, goal: title, sections: ['Photon energy', 'The formula', 'The work function'].map((heading) => ({ heading, notes: `${heading} and ${title.toLowerCase()}.`, figure: null, questions: [] })), check: [] }
  const topics = [{ id: randomUUID(), course_id: courseId, week_id: weekId, key: plan.id, position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }]
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week: { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}
const shot = async (name: string) => {
  if (!shots) return
  await win.waitForTimeout(500)
  await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-marking-'))
  // No uploads: nothing here should need them.
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: join(dir, 'app'), STUDYWISE_DROPS_URL: 'http://127.0.0.1:9' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', ...(process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : [])], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a handout done in the app: tick your marks, ask the AI marker, skip what you know', async () => {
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
  await win.getByRole('button', { name: 'Add a handout' }).first().click()
  await win.getByRole('button', { name: 'Write handout' }).click()
  await win.getByRole('button', { name: 'Open the handout' }).click({ timeout: 20_000 })
  await shot('m1-step')

  // All on one page, to do where it is.
  await win.getByText('Whole handout', { exact: true }).click()
  const one = win.getByRole('region', { name: 'Practice 1.1' })
  const two = win.getByRole('region', { name: 'Practice 1.2' })
  const exam = win.getByRole('region', { name: 'Exam question 2.1' })
  await expect(one.getByRole('textbox')).toHaveCount(2)
  await one.getByRole('textbox').first().fill('3.3 x 10^-19 J')
  // Short answers: nothing for the AI marker to do.
  await expect(one.getByRole('button', { name: 'Mark it with AI' })).toHaveCount(0)
  await shot('m2-whole')
  await one.getByRole('button', { name: 'Check my answer' }).click()
  await expect(one.getByText('3.3 x 10^-19 J')).toBeVisible()
  // Nothing's marked wrong until you say you're done.
  await one.getByRole('checkbox').first().click()
  await expect(one.getByText('1 of 2')).toBeVisible()
  await expect(one.getByText('Not quite yet')).toHaveCount(0)
  await shot('m3-ticking')
  await one.getByRole('button', { name: 'Save my marks' }).click()
  await expect(one.getByText(/1 of 2 marks · marked by you/)).toBeVisible()
  await expect(win.getByText('0 of 2 questions right · 1 still to try')).toBeVisible()

  // Correcting it: two quick clicks both count.
  await one.getByRole('button', { name: 'Show the full answer' }).click()
  await one.getByRole('list', { name: 'Marks' }).getByRole('checkbox').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
  await expect(one.getByText(/1 of 2 marks/)).toBeVisible()
  await expect(one.getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'false')
  await expect(one.getByRole('checkbox').last()).toHaveAttribute('aria-checked', 'true')

  // Another go starts from what you typed.
  await one.getByRole('button', { name: 'Have another go' }).click()
  await expect(one.getByRole('textbox').first()).toHaveValue('3.3 x 10^-19 J')
  await one.getByRole('button', { name: 'Check my answer' }).click()
  for (const b of await one.getByRole('checkbox').all()) await b.click()
  await one.getByRole('button', { name: 'Save my marks' }).click()
  await expect(one.getByText('That’s right')).toBeVisible()
  await expect(one.getByText(/go 2 · marked by you/)).toBeVisible()

  // A longer answer can go to the AI marker, once there's something to mark.
  const ask = exam.getByRole('button', { name: 'Mark it with AI' })
  await expect(ask).toBeDisabled()
  await exam.getByRole('textbox').fill('E = hf, so I multiplied the frequency by Planck’s constant.')
  await expect(exam.getByRole('button', { name: 'Mark it myself' })).toBeVisible()
  await ask.click()
  await expect(exam.getByText('Not quite yet')).toBeVisible({ timeout: 20_000 })
  await expect(exam.getByText('Look at your second line again')).toBeVisible()
  await expect(exam.getByText('Answer:')).toHaveCount(0)
  await shot('m4-ai')
  await exam.getByRole('button', { name: 'Have another go' }).click()
  await expect(exam.getByRole('textbox')).toHaveValue(/Planck/)
  await exam.getByRole('button', { name: 'Mark it with AI' }).click()
  await expect(exam.getByText('That’s right')).toBeVisible({ timeout: 20_000 })

  // Already know a section: its questions stop being waited for, and the topic's ticked off with it.
  const know = win.getByRole('checkbox', { name: 'I already know this section' })
  await know.first().check()
  await expect(two).toHaveCount(0)
  await expect(win.getByText('1 of 1 questions right · 1 extension · topic ticked off')).toBeVisible()
  await shot('m5-known')
  await win.getByRole('button', { name: 'Show it anyway' }).click()
  await expect(two).toBeVisible()
  await know.first().uncheck()
  await expect(win.getByText('1 of 2 questions right · 1 still to try · 1 extension')).toBeVisible()
  await expect(win.getByText(/topic ticked off/)).toHaveCount(0)

  // The same, a step at a time.
  await win.getByText('Step by step', { exact: true }).click()
  await know.check()
  await expect(win.getByRole('button', { name: 'Step 2: Practice 1.2, already known' })).toBeVisible()
  await shot('m6-step-known')
  await win.getByRole('button', { name: 'Next section' }).click()
  await expect(exam).toBeVisible()
  await win.setViewportSize({ width: 760, height: 860 })
  await win.emulateMedia({ colorScheme: 'dark' })
  await win.getByText('Whole handout', { exact: true }).click()
  await shot('m7-narrow-dark')
})
