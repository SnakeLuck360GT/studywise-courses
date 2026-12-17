import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// The end-of-course test: pick the kinds of question and give examples (typed and a .md file),
// Claude plans it, you change the plan, it's written and kept, and you take it (an essay marked by Claude):
// a guess marked, leaving halfway and carrying on, going over it, the list to revise and a revision guide.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.COURSE_TEST_SHOTS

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
  // Its end-of-week test, taken (and revised from) like an end-of-course one.
  const weekTest = {
    difficulty: 'medium',
    questions: [
      { type: 'mcq', q: 'What does one photon free?', options: ['One electron', 'Two protons', 'A whole atom', 'Nothing at all'], answer: 0, hint: '', why: 'One photon gives its energy to one electron.', topic: 'Light as particles' },
      { type: 'mcq', q: 'What sets a photon’s energy?', options: ['Its frequency', 'Its brightness', 'Its direction', 'Its age'], answer: 0, hint: '', why: 'E = hf.', topic: 'Light as particles' }
    ],
    written_at: new Date().toISOString(),
    last: null,
    best: null
  }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null, test: JSON.stringify(weekTest) }
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-coursetest-'))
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

test('set up, plan, change the plan, write and take an end-of-course test', async () => {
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
  await win.getByText('Optics 101').first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Optics 101')

  // The course page offers it.
  await win.getByRole('button', { name: 'Set up a test…' }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('End-of-course tests')

  // Both kinds: 4 multiple choice and 1 essay.
  await win.getByLabel(/Essay questions/).check()
  const counts = win.getByRole('spinbutton')
  await counts.nth(0).fill('4')
  await counts.nth(1).fill('1')
  await win.getByRole('button', { name: 'Type some' }).first().click()
  await win.getByPlaceholder(/Paste or type example questions/).fill('1. Explain why X happens. [4 marks]')
  await win.locator('input[type=file]').setInputFiles({ name: 'past-paper.md', mimeType: 'text/markdown', buffer: Buffer.from('# 2023 paper\n\nWhich of these is a photon? A. … B. … C. … D. …') })
  await expect(win.getByText('past-paper.md')).toBeVisible()
  await shot('1-setup')

  await win.getByRole('button', { name: 'Plan the test' }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Check the plan', { timeout: 20000 })
  await expect(win.getByText('4 multiple choice', { exact: true })).toBeVisible()
  await expect(win.getByLabel('What it asks')).toHaveCount(5)
  await shot('2-plan')

  // Change it: drop the first question, and reword the essay.
  await win.getByRole('button', { name: 'Remove' }).first().click()
  await expect(win.getByLabel('What it asks')).toHaveCount(4)
  await win.getByLabel('What it asks').last().fill('Explain why brighter red light frees no electrons')
  await win.getByRole('button', { name: 'Write the test' }).click()

  // Written: it's kept in your tests. Take it.
  await expect(win.getByRole('button', { name: /Take the test/ })).toBeVisible({ timeout: 20000 })
  await expect(win.getByText(/3 multiple choice and 1 essay · 7 marks/)).toBeVisible()
  await win.getByRole('button', { name: /Take the test/ }).click()
  await expect(win.getByRole('button', { name: /Start the test/ })).toBeVisible()
  await shot('3-intro')
  await win.getByRole('button', { name: /Start the test/ }).click()

  // The first one wrong, the second right but a guess.
  await win.getByText('Heating the metal slowly').click()
  await expect(win.getByText('Not quite')).toBeVisible()
  await win.getByRole('button', { name: /Continue/ }).click()
  await win.getByRole('button', { name: /I’m guessing/ }).click()
  await expect(win.getByRole('button', { name: /Marked as a guess/ })).toBeVisible()
  await win.getByText('One photon with enough energy').click()
  await expect(win.getByText(/A guess, so it’s on your list to revise/)).toBeVisible()
  await win.getByRole('button', { name: /Continue/ }).click()

  // Leave halfway: your place is saved, and you carry on from it.
  await win.getByRole('button', { name: 'Exit test' }).click()
  await expect(win.getByText('Part way through: 2 of 4 answered')).toBeVisible()
  await shot('4-part-way')
  await win.getByRole('button', { name: /Carry on/ }).click()
  await win.getByRole('button', { name: /Carry on · 2 of 4 answered/ }).click()
  await expect(win.getByText('3 of 4')).toBeVisible()
  await win.getByText('One photon with enough energy').click()
  await win.getByRole('button', { name: /Continue/ }).click()

  await expect(win.getByText('Explain why brighter red light frees no electrons')).toBeVisible()
  await win.getByPlaceholder(/Write your answer/).fill('One photon frees one electron, and red photons have too little energy each, so brightness does not help.')
  await shot('5-essay')
  await win.getByRole('button', { name: /Hand it in/ }).click()
  await expect(win.getByText(/\/ 4 marks/).first()).toBeVisible({ timeout: 20000 })
  await win.getByRole('button', { name: /See your score/ }).click()

  // Going over it: the wrong one and the guess are on the list to revise.
  await expect(win.getByRole('heading', { name: /Test done/ })).toBeVisible({ timeout: 20000 })
  await expect(win.getByText(/\/7 marks · \d+ right/)).toBeVisible()
  await expect(win.getByText(/questions? to revise/).first()).toBeVisible()
  await shot('6-summary')

  // The list to revise, by week and topic, then a revision guide from it.
  await win.getByRole('button', { name: /See the list/ }).click()
  await expect(win.getByRole('heading', { name: 'Week 1' })).toBeVisible()
  await expect(win.getByText('Guessed', { exact: true }).first()).toBeVisible()
  await expect(win.getByText('Wrong', { exact: true }).first()).toBeVisible()
  await shot('7-revise')
  await win.getByRole('button', { name: /Write a revision guide/ }).click()
  const guide = win.locator('[data-modal]')
  await expect(guide.getByRole('heading', { name: /What to fix first/ })).toBeVisible({ timeout: 20000 })
  await shot('8-guide')
  await guide.getByRole('button', { name: 'Done' }).click()
  await expect(win.getByText('Your revision guides')).toBeVisible()

  // Back on the course page: the last test, its best score and how many to revise.
  await win.getByRole('button', { name: 'Optics 101' }).first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Optics 101')
  await expect(win.getByText(/Best \d+\/7 marks/)).toBeVisible()
  await expect(win.getByRole('button', { name: /\d+ to revise/ })).toBeVisible()
})

test('an end-of-week test: your place saved, a guess, going over it, and its questions on the course’s list to revise', async () => {
  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByRole('heading', { name: 'Optics 101', level: 3 }).click()
  await win.getByText('Week 1', { exact: true }).first().click()
  await expect(win.getByRole('heading', { name: 'End-of-week test' })).toBeVisible()

  // The first question wrong, then leave: your place is kept.
  await win.getByRole('button', { name: 'Take the test' }).click()
  await win.getByRole('button', { name: /Start the test/ }).click()
  const first = win.getByText('What does one photon free?')
  const wrongFirst = (await first.count()) > 0
  await win.getByText(wrongFirst ? 'Two protons' : 'Its brightness').click()
  await expect(win.getByText('Not quite')).toBeVisible()
  await win.getByRole('button', { name: /Continue/ }).click()
  await win.getByRole('button', { name: 'Exit test' }).click()
  await expect(win.getByText(/Part way through: 1 of 2 answered/)).toBeVisible()
  await shot('w1-part-way')

  // Carry on: the second right, but a guess.
  await win.getByRole('button', { name: 'Carry on' }).click()
  await win.getByRole('button', { name: /Carry on · 1 of 2 answered/ }).click()
  await win.getByRole('button', { name: /I’m guessing/ }).click()
  await win.getByText(wrongFirst ? 'Its frequency' : 'One electron').click()
  await win.getByRole('button', { name: /See your score/ }).click()
  await expect(win.getByRole('heading', { name: /Test done/ })).toBeVisible({ timeout: 20000 })
  await shot('w1-summary')

  // Back on the week: the last go to go over, and two to revise.
  await win.getByRole('button', { name: 'Back to the week' }).click()
  await expect(win.getByRole('button', { name: 'Go over your last go' })).toBeVisible()
  await win.getByRole('button', { name: '2 to revise' }).click()

  // On the course's list, under Week 1, with the end-of-course test's.
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('End-of-course tests')
  await expect(win.getByRole('heading', { name: 'Week 1' })).toBeVisible()
  await expect(win.getByText('What does one photon free?')).toBeVisible()
  await expect(win.getByText('What sets a photon’s energy?')).toBeVisible()
  await expect(win.getByLabel('Which test')).toHaveValue(/^week:/)
  await shot('w1-revise')
})
