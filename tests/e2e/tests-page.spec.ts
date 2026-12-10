import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// The Tests tab (every course's tests in one place), a coding test made from a
// week's walkthrough, and the top bar: designing a button of your own and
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

  // Tests is in the bar; with no walkthrough yet, the course has no coding test.
  await link('Tests').click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Tests')
  await expect(link('Tests')).toHaveAttribute('aria-current', 'page')
  await expect(win.getByRole('button', { name: 'Programming 1' })).toBeVisible()
  await expect(win.getByRole('button', { name: 'Start a coding test' })).toHaveCount(0)

  // Write the week's walkthrough (the mock writes a C++ one about loops).
  await link('Courses').click()
  await win.getByText('Programming 1').first().click()
  await win.getByText('Week 1').first().click()
  await win.getByRole('button', { name: 'Week 1 options' }).click()
  await win.locator('[data-menu]').getByRole('button', { name: 'Write for this week' }).click()
  await win.getByText('Coding walkthrough…').click()
  await win.locator('[data-modal]').getByRole('button', { name: 'Write walkthrough', exact: true }).click()
  await expect(win.locator('[data-walkthrough-card]')).toBeVisible({ timeout: 20000 })

  // Back on Tests: a coding test from it.
  await link('Tests').click()
  await shot('1-tests')
  await win.getByRole('button', { name: 'Start a coding test' }).click()
  await expect(win.getByRole('heading', { name: 'Coding test · Programming 1' })).toBeVisible()
  // It offers the add-on that runs the code; without it, answers are checked without running.
  await expect(win.getByRole('button', { name: 'Get the C and C++ add-on' })).toBeVisible()
  await win.getByRole('button', { name: '5', exact: true }).click()
  await win.getByRole('button', { name: 'No limit' }).click()
  await shot('2-code-setup')
  await win.getByRole('button', { name: 'Start the test' }).click()
  await expect(win.getByText(/^Question 1 of \d+/)).toBeVisible()
  const total = Number((await win.getByText(/^Question 1 of \d+/).textContent())!.match(/of (\d+)/)![1])
  // Answer each: the mock's predict prints "0 2 4", its blanks are <= and ++i; code questions are left blank.
  for (let i = 0; i < total; i++) {
    const predict = win.getByPlaceholder('Type the output exactly')
    if (await predict.isVisible()) await predict.fill('0 2 4')
    if (await win.getByLabel('Blank 1').isVisible()) {
      await win.getByLabel('Blank 1').fill('<=')
      if (await win.getByLabel('Blank 2').isVisible()) await win.getByLabel('Blank 2').fill('++i')
    }
    if (i === 0) await shot('3-code-question')
    if (i < total - 1) await win.getByRole('button', { name: /^Next/ }).click()
  }
  await win.getByRole('button', { name: 'Finish and mark' }).last().click()
  await expect(win.getByText(new RegExp(`of ${total} right`))).toBeVisible({ timeout: 20000 })
  await shot('4-code-results')
  // It's kept, and shows on Tests.
  await win.getByRole('button', { name: 'Tests', exact: true }).first().click()
  await expect(win.getByText(new RegExp(`of ${total} right`))).toBeVisible()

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
