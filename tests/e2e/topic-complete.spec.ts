import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// On a week's page, a topic can be marked complete without going through it
// (its number becomes a tick, and the week counts it as done), and back again.

let app: ElectronApplication
let win: Page
let dir: string

/** A shared week with one written topic of three sections. */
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

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-topicdone-'))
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

test('mark a topic complete from its week, then not complete, with Undo', async () => {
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
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByText('Optics 101').first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Optics 101')
  await win.getByText('Week 1', { exact: true }).first().click()
  await expect(win.getByText(/1 topic · .* · 0 done/)).toBeVisible()

  // The number in front of the topic marks it complete.
  await win.getByRole('button', { name: 'Mark as complete' }).click()
  await expect(win.getByText(/1 topic · .* · 1 done/)).toBeVisible()
  await expect(win.getByRole('button', { name: 'Mark as not complete' })).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByRole('button', { name: /Again/ })).toBeVisible()
  // Marking it complete earns nothing: no level-up or reward pops up.
  await win.waitForTimeout(1200)
  await expect(win.locator('[data-modal]')).toHaveCount(0)

  // Undo puts it back as it was.
  await win.getByRole('button', { name: 'Undo' }).click()
  await expect(win.getByText(/1 topic · .* · 0 done/)).toBeVisible()

  // The topic's menu has it too, both ways.
  await win.getByRole('button', { name: 'Topic options' }).click()
  await win.getByRole('menuitem', { name: 'Mark as complete' }).or(win.getByRole('button', { name: 'Mark as complete' }).last()).first().click()
  await expect(win.getByText(/1 topic · .* · 1 done/)).toBeVisible()
  await win.getByRole('button', { name: 'Topic options' }).click()
  await win.getByRole('menuitem', { name: 'Mark as not complete' }).or(win.getByText('Mark as not complete', { exact: true }).last()).first().click()
  await expect(win.getByText(/1 topic · .* · 0 done/)).toBeVisible()
})
