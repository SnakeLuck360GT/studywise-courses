import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// "Already know this topic?": four harder questions. You get one go: miss too many
// and it's the real topic from there; get enough right and it's ticked off.

let app: ElectronApplication
let win: Page
let dir: string

const tf = (q: string) => ({ type: 'true_false', q, answer: true, hint: '', why: '' })

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const content = {
    title: 'Known topic',
    goal: 'g',
    sections: [
      { heading: 'Alpha', notes: 'Notes alpha.', figure: null, questions: [tf('A1 is true'), tf('A2 is true'), tf('A3 is true'), tf('A4 is true')] },
      { heading: 'Beta', notes: 'Notes beta.', figure: null, questions: [tf('B1 is true'), tf('B2 is true'), tf('B3 is true')] },
      { heading: 'Gamma', notes: 'Notes gamma.', figure: null, questions: [tf('C1 is true'), tf('C2 is true')] }
    ],
    check: [tf('Alpha one'), tf('Beta two'), tf('Gamma three'), tf('Alpha four'), tf('Beta five')]
  }
  const topic = {
    id: randomUUID(),
    course_id: courseId,
    week_id: weekId,
    key: 'w1t1',
    position: 0,
    plan: JSON.stringify({ id: 'w1t1', title: content.title, goal: 'g', sections: content.sections.map((s) => s.heading), needs: [], sources: [] }),
    status: 'ready',
    error: null,
    content: JSON.stringify(content),
    level: 'standard',
    versions: '{}',
    progress: '{}',
    written_with: '{}'
  }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Known 101', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-known-'))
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

async function openWeek() {
  for (let i = 0; i < 5 && (await win.locator('[data-modal]').count()); i++) {
    await win.keyboard.press('Escape')
    await win.waitForTimeout(400)
  }
  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.waitForTimeout(800)
  if (await win.getByRole('button', { name: 'Nice!' }).isVisible()) await win.getByRole('button', { name: 'Nice!' }).click()
  await win.getByText('Known 101').first().click()
  await win.getByText('Week 1', { exact: true }).first().click()
}

/** Answers the four questions, the first `wrong` of them wrongly. */
async function answer(wrong: number) {
  await expect(win.getByRole('heading', { name: 'Already know this?' })).toBeVisible()
  await win.getByRole('button', { name: /^Check me/ }).click()
  for (let i = 0; i < 4; i++) {
    await expect(win.getByText(`${i + 1} of 4`)).toBeVisible()
    await expect(win.getByRole('button', { name: 'Hint' })).toHaveCount(0)
    await win.keyboard.press(i < wrong ? 'f' : 't')
    await win.getByRole('button', { name: /^Continue/ }).click()
  }
}

test('a topic you already know is ticked off with a few harder questions', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'r.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)


  const shot = async (name: string) => {
    if (process.env.SHOTS) await win.waitForTimeout(900).then(() => win.screenshot({ path: join(process.env.SHOTS!, `${name}.png`) }))
  }

  // Two wrong: not ticked off, nothing asked again, and it's the real topic from there.
  await openWeek()
  await shot('known-week')
  await win.getByRole('button', { name: 'Already know it?' }).click()
  await shot('known-intro')
  await answer(2)
  await expect(win.getByRole('heading', { name: 'Not quite yet.' })).toBeVisible()
  await expect(win.getByText('2/4')).toBeVisible()
  await shot('known-fail')
  await win.getByRole('button', { name: 'Back to the week' }).click()
  await expect(win.getByText(/1 topic · .* · 0 done/)).toBeVisible()
  await expect(win.getByText('Test 2/4')).toBeVisible()
  await expect(win.getByRole('button', { name: 'Already know it?' })).toHaveCount(0)
  await expect(win.getByRole('button', { name: 'Test', exact: true })).toBeVisible()
  await win.getByRole('button', { name: /^Start/ }).last().click()
  await expect(win.getByRole('heading', { name: 'Alpha' })).toBeVisible()
  await expect(win.getByRole('button', { name: 'Already know this topic?' })).toHaveCount(0)

  // Reset, then from the topic's first notes, one wrong: ticked off.
  await openWeek()
  await win.getByRole('button', { name: 'Topic options' }).click()
  await win.getByText('Reset progress').click()
  await expect(win.getByRole('button', { name: 'Already know it?' })).toBeVisible()
  await win.getByRole('button', { name: /^Start/ }).last().click()
  await shot('known-notes')
  await win.getByRole('button', { name: 'Already know this topic?' }).click()
  await answer(1)
  await expect(win.getByRole('heading', { name: 'You know this one. Ticked off.' })).toBeVisible()
  await shot('known-pass')
  await openWeek()
  await expect(win.getByText(/1 topic · .* · 1 done/)).toBeVisible()
  await expect(win.getByRole('button', { name: 'Already know it?' })).toHaveCount(0)
})
