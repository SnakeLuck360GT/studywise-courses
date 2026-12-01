import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Coding walkthroughs: turn on Coding course, write a week's walkthrough, and
// go through it: whichever exercise each step picks at random, answer it,
// check it, and have Claude review code you wrote.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.WALKTHROUGH_SHOTS

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const headings = ['What a loop is', 'For loops', 'Adding up with a loop']
  const content = {
    title: 'Loops',
    goal: 'Repeat code with loops',
    sections: headings.map((heading) => ({ heading, notes: `Notes about ${heading.toLowerCase()}.`, figure: null, questions: [] })),
    check: []
  }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Programming 1', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-walk-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 900 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Answer the exercise on screen correctly (it's random which of the step's two it is), and check it. */
async function answer(): Promise<string> {
  const ex = win.locator('[data-exercise]')
  const kind = (await ex.getAttribute('data-exercise')) ?? ''
  if (kind === 'predict') await ex.getByPlaceholder('Type the output exactly').fill('0 2 4')
  if (kind === 'fill') {
    await ex.getByLabel('Blank 1').fill('<=')
    await ex.getByLabel('Blank 2').fill('++i')
  }
  if (kind === 'write' || kind === 'fix') {
    const code =
      kind === 'write'
        ? 'int sumTo(int n) {\n    int total = 0;\n    for (int i = 1; i <= n; i++) {\n        total += i;\n    }\n    return total;\n}'
        : '#include <iostream>\nusing namespace std;\n\nint main() {\n    int total = 0;\n    for (int i = 1; i <= 4; i++) {\n        total += i;\n    }\n    cout << total << endl;\n    return 0;\n}'
    await ex.locator('.cm-content').first().fill(code)
  }
  await ex.getByRole('button', { name: /^Check/ }).click()
  await expect(ex.locator('[data-quick-check="ok"]')).toBeVisible()
  return kind
}

test('turn on Coding course, write a walkthrough and go through it', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  const file = join(dir, 'prog.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)

  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByText('Programming 1').first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Programming 1')

  // Not a coding course yet: the week has no walkthrough section.
  await win.getByText('Week 1').first().click()
  await expect(win.getByRole('heading', { name: 'Files' })).toBeVisible()
  await expect(win.getByRole('heading', { name: 'Coding walkthrough' })).toHaveCount(0)
  await win.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Programming 1')

  // ⋯ → Coding course…, in C++.
  await win.getByRole('button', { name: 'More' }).click()
  await win.getByRole('menuitem', { name: /Coding course/ }).or(win.getByText('Coding course…')).first().click()
  await win.getByPlaceholder('e.g. C++').fill('C++')
  await shot('1-coding-course')
  await win.getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect(win.getByText(/Coding course on/)).toBeVisible()

  // The week now offers one.
  await win.getByText('Week 1').first().click()
  await expect(win.getByRole('heading', { name: 'Coding walkthrough' })).toBeVisible()
  await win.getByRole('button', { name: 'Coding walkthrough…' }).click()
  await win.getByPlaceholder('Leave empty for the usual walkthrough').fill('Keep it to loops')
  await win.getByRole('button', { name: 'Write walkthrough', exact: true }).click()
  const card = win.locator('[data-walkthrough-card]')
  await expect(card).toBeVisible({ timeout: 20000 })
  await expect(card).toContainText('2 steps')
  await shot('2-week')
  await card.getByRole('button', { name: 'Start', exact: true }).click()

  // The intro, then step 1: the example with its output, and a random exercise.
  await expect(win.getByRole('heading', { name: 'Week 1: loops' })).toBeVisible()
  await win.getByRole('button', { name: /^Start/ }).click()
  await expect(win.getByRole('heading', { name: 'For loops' })).toBeVisible()
  await expect(win.getByText('Output', { exact: true })).toBeVisible()
  // The example code is highlighted as C++ once the language loads.
  await expect(win.locator('[data-code-editor] .cm-content').first()).toContainText('cout')
  const first = await answer()
  expect(['predict', 'fill']).toContain(first)
  await shot('3-step-1')
  // The other exercise of the step is there too.
  await win.getByRole('button', { name: /Try a different one/ }).click()
  expect(await win.locator('[data-exercise]').getAttribute('data-exercise')).not.toBe(first)
  await win.getByRole('button', { name: 'Next step', exact: true }).click()

  // Step 2: code you write; the quick check, then Claude's review.
  await expect(win.getByRole('heading', { name: 'Adding up with a loop' })).toBeVisible()
  const second = await answer()
  expect(['write', 'fix']).toContain(second)
  await win.getByRole('button', { name: /Ask Claude to review/ }).click()
  await expect(win.locator('[data-review="pass"]')).toBeVisible({ timeout: 20000 })
  await expect(win.getByText('Claude says it works.')).toBeVisible()
  await shot('4-review')
  await win.getByRole('button', { name: /Finish/ }).click()
  await expect(win.getByText('Walkthrough done. Nice.')).toBeVisible()
  await shot('5-done')

  // Back on the week, where you got to is saved.
  await win.getByRole('button', { name: 'Back to the week' }).click()
  await expect(card).toContainText('All 2 steps done')
})
