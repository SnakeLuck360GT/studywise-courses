import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// The Tests tab (every course's tests in one place), a coding test Claude writes
// from a week (sat, left, carried on, kept with its score), and the top bar: designing a button of your own and
// changing the links.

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
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-tests-'))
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

test('the Tests tab, a coding test, and designing the top bar', async () => {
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
  const link = (name: string) => nav.locator('.goo-links').getByRole('button', { name, exact: true })

  // Tests is in the bar, and the course can have a coding test written from its weeks.
  await link('Tests').click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Tests')
  await expect(link('Tests')).toHaveAttribute('aria-current', 'page')
  // A card per module; opening it shows its tests.
  await shot('1-tests')
  await win.getByRole('heading', { name: 'Programming 1', level: 3 }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Programming 1')
  await expect(win.getByRole('heading', { name: 'Topic map', exact: true })).toBeVisible()
  await shot('1b-tests-module')
  await win.getByRole('button', { name: 'New coding test' }).click()
  await expect(win.getByRole('heading', { name: 'Coding tests · Programming 1' })).toBeVisible()
  // How many, no time limit, hard, and like my examples (there are none yet, so it can't be written until there are).
  await win.getByRole('button', { name: '5', exact: true }).click()
  await win.getByRole('button', { name: 'No limit' }).click()
  await win.getByRole('button', { name: /^Hard/ }).click()
  await win.getByText('Like my example questions').click()
  await expect(win.getByRole('button', { name: 'Write the test' })).toBeDisabled()
  await win.getByRole('button', { name: 'Type some' }).click()
  await win.getByPlaceholder(/Paste or type example coding questions/).fill('1. Write a function evens(xs) returning the even numbers. [4 marks]')
  await expect(win.getByRole('button', { name: 'Write the test' })).toBeEnabled({ timeout: 10000 })
  await shot('2-code-setup')
  await win.getByRole('button', { name: 'Write the test' }).click()
  // Written (the mock marks its questions with the difficulty and the examples' style), then sat in exam conditions.
  await win.getByRole('button', { name: 'Start', exact: true }).click({ timeout: 20000 })
  await expect(win.getByText(/^Question 1 of 5/)).toBeVisible()
  await expect(win.getByText(/\[Hard\] \(like your examples\)/).first()).toBeVisible()
  await shot('3-code-question')
  // The mock asks write, write, fix, fill, predict. Answer the blank, then leave part way through.
  for (let i = 0; i < 3; i++) await win.getByRole('button', { name: /^Next/ }).click()
  await expect(win.getByText(/^Question 4 of 5/)).toBeVisible()
  await win.getByLabel('Blank 1').fill('+=')
  await win.getByRole('button', { name: 'Save and leave' }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Programming 1')
  // Carry on: back where you were, with your answer kept.
  await win.getByRole('button', { name: 'Carry on' }).first().click()
  await expect(win.getByText(/^Question 4 of 5/)).toBeVisible({ timeout: 10000 })
  await expect(win.getByLabel('Blank 1')).toHaveValue('+=')
  // Check if correct marks this one now; Help asks Claude about it in the side panel, knowing the question.
  await win.getByRole('button', { name: 'Check if correct' }).click()
  await expect(win.locator('[data-code-check]')).toContainText('Correct: 3 of 3 marks.')
  await win.getByRole('button', { name: 'Help', exact: true }).click()
  await expect(win.locator('blockquote', { hasText: 'Add up the list' })).toBeVisible()
  await shot('3b-code-help')
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  await win.getByRole('button', { name: /^Next/ }).click()
  await win.getByPlaceholder('Type the output exactly').fill('3\n1')
  await win.getByRole('button', { name: 'Finish and mark' }).last().click()
  // Code questions left blank are wrong; the blank and the output are right.
  await expect(win.getByText('2 of 5 right')).toBeVisible({ timeout: 20000 })
  await shot('4-code-results')
  // It's kept with its score: on Tests, and in the list of every test and go.
  await win.getByRole('button', { name: 'Tests', exact: true }).first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Tests')
  await win.getByRole('heading', { name: 'Programming 1', level: 3 }).click()
  await win.getByRole('button', { name: 'All coding tests' }).click()
  const history = win.locator('[data-modal]')
  await expect(history.getByText('40%').first()).toBeVisible()
  await shot('4b-code-history')
  // Sit it again: a fresh go at the same test.
  await history.getByRole('button', { name: 'Sit it again' }).first().click()
  await expect(win.getByText(/^Question 1 of 5 · 0 answered/)).toBeVisible({ timeout: 10000 })
  await win.getByRole('button', { name: 'Save and leave' }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Programming 1')

  // The top bar: design a button for the middle, rename a link, change the links' look.
  await link('Settings').click()
  const card = win.locator('section').filter({ has: win.getByRole('heading', { name: 'Links in the middle' }) }).last()
  await card.getByRole('button', { name: 'Design a button' }).click()
  const modal = win.locator('[data-modal]')
  await modal.getByPlaceholder('e.g. My tests').fill('Exam mode')
  await modal.getByRole('button', { name: 'Sunset' }).click()
  await modal.getByRole('button', { name: 'Effects' }).click()
  await modal.getByRole('button', { name: 'Glow' }).last().click()
  await shot('5-designer')
  await modal.getByRole('button', { name: 'Action' }).click()
  await modal.locator('select').selectOption('tests')
  await modal.getByRole('button', { name: 'Add it to the bar' }).click()
  const mine = nav.locator('[data-custom-button]', { hasText: 'Exam mode' })
  await expect(mine).toBeVisible()
  await expect(mine).toHaveCSS('background-image', /linear-gradient/)
  await card.getByRole('button', { name: 'Rename' }).nth(2).click()
  await card.locator('input').first().fill('Exams')
  await card.locator('input').first().press('Enter')
  await expect(link('Exams')).toBeVisible()
  // Settings keeps its link: it can be moved and renamed, never taken away.
  await expect(card.getByRole('button', { name: 'Take away' })).toHaveCount(7)
  await expect(card.getByTitle(/Settings always keeps its link/)).toBeVisible()
  await win.getByRole('button', { name: 'Underline', exact: true }).click()
  await expect(nav.locator('.goo-links')).toHaveAttribute('data-look', 'underline')
  await expect(nav.locator('.goo-layer')).toHaveCount(0)
  await shot('6-top-bar-settings')
  // The button takes you to Tests, and lights up there.
  await mine.click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Tests')
  await expect(mine).toHaveAttribute('aria-current', 'page')
  await shot('7-bar-designed')
})
