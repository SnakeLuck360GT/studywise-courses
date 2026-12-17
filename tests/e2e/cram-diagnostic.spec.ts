import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Cram mode's diagnostic (one question a topic), saying how sure you are of
// an answer, the topic map, and coding questions in a cram paper.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.TESTS_SHOTS

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const headings = ['What a loop is', 'For loops']
  const content = { title: 'Loops', goal: 'Repeat code with loops', sections: headings.map((heading) => ({ heading, notes: `Notes about ${heading.toLowerCase()}.`, figure: null, questions: [] })), check: [] }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Programming 1', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-diag-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1360, height: 900 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a diagnostic, sureness, the topic map and a coding question in a cram paper', async () => {
  test.setTimeout(120_000)
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'prog.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)

  const nav = win.getByRole('navigation')
  await nav.locator('.goo-links').getByRole('button', { name: 'Tests', exact: true }).click()
  await win.getByRole('heading', { name: 'Programming 1', level: 3 }).click()
  await win.getByRole('button', { name: /Cram mode/ }).click()

  // Nothing marked yet: it offers a diagnostic first, and every topic is untested.
  await expect(win.getByText('Start with a quick diagnostic')).toBeVisible()
  await expect(win.getByRole('region', { name: 'Topic map' }).getByText('Not tested', { exact: true })).toBeVisible()
  await win.getByRole('button', { name: 'Run the diagnostic' }).click()
  await expect(win.getByText('Your diagnostic is ready')).toBeVisible({ timeout: 30000 })
  await expect(win.getByText(/Why these questions: A quick diagnostic/)).toBeVisible()
  await shot('diag-ready')
  await win.getByRole('button', { name: /Start the paper/ }).click()
  await expect(win.getByRole('heading', { name: 'A quick diagnostic' })).toBeVisible()
  await win.getByRole('button', { name: /Start the clock/ }).click()

  // Answer it, and say it was a guess (G).
  const sure = win.getByRole('radiogroup', { name: 'How sure are you?' })
  await expect(sure.getByRole('radio', { name: /^Sure/ })).toHaveAttribute('aria-checked', 'true')
  await win.getByRole('button', { name: /One photon|^A/ }).first().click()
  await win.keyboard.press('g')
  await expect(sure.getByRole('radio', { name: /^Guessed/ })).toHaveAttribute('aria-checked', 'true')
  await shot('diag-taking')
  await win.getByRole('button', { name: 'Hand it in' }).click()
  const confirm = win.locator('[data-modal]').getByRole('button', { name: 'Hand it in' })
  if (await confirm.isVisible().catch(() => false)) await confirm.click()

  // Gone over: the guess is marked as one (it was right, so it's with the full marks).
  await win.getByText(/you got full marks on/).click({ timeout: 20000 })
  await expect(win.getByText('Guessed', { exact: true }).first()).toBeVisible()
  await shot('diag-review')
  await win.getByRole('button', { name: /Back to cram/ }).click()

  // The map now has the topic marked, with the guess due back.
  const map = win.getByRole('region', { name: 'Topic map' })
  await expect(map.getByText(/due to come back/)).toBeVisible()
  await expect(win.getByText('Start with a quick diagnostic')).toHaveCount(0)

  // Coding questions in a paper, with coding examples of their own.
  await win.getByRole('button', { name: 'Coding questions', exact: true }).click()
  await expect(win.getByRole('heading', { name: 'Coding questions to copy' })).toBeVisible()
  await win.getByRole('button', { name: /^Write a \d+-minute paper/ }).click()
  await expect(win.getByText('Your paper is ready')).toBeVisible({ timeout: 30000 })
  await expect(win.getByText(/Why these questions:.*re-check/)).toBeVisible()
  await shot('paper-ready')
  await win.getByRole('button', { name: /Start the paper/ }).click()
  await win.getByRole('button', { name: /Start the clock/ }).click()
  const code = win.locator('[data-code-editor][aria-label="Your code"]')
  for (let i = 0; i < 60 && !(await code.isVisible().catch(() => false)); i++) await win.keyboard.press('ArrowRight')
  await expect(code).toBeVisible()
  await shot('paper-code')
  await code.locator('.cm-content').click()
  await win.keyboard.press('ControlOrMeta+a')
  await win.keyboard.type('def double(n):\n    return n * 2')
  await win.getByRole('button', { name: 'Hand it in' }).click()
  await win.locator('[data-modal]').getByRole('button', { name: 'Hand it in' }).click()
  await expect(win.getByText('You put').first()).toBeVisible({ timeout: 30000 })
  await expect(win.getByText(/return n \* 2/).first()).toBeVisible()
  await shot('paper-review')
})
