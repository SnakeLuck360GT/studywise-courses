import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// A week merged from a quick-revision version and a standard one: topics are numbered by
// their place in the week (not their keys), and the depth picker shows the topics at that depth.

let app: ElectronApplication
let win: Page
let dir: string

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  // [key, level, title]: keys out of order, as after a merge.
  const topics = [
    ['w1t9', 'quick', 'Search trees and the frontier'],
    ['w1t10', 'quick', 'Greedy best-first search'],
    ['w1t1', 'standard', 'What is AI?'],
    ['w1t2', 'standard', 'Planning as search']
  ].map(([key, level, title], position) => {
    const headings = [`${title}: the idea`, `${title}: an example`]
    const content = { title, goal: `About ${title}`, sections: headings.map((heading) => ({ heading, notes: `Notes on ${heading}.`, figure: null, questions: [] })), check: [] }
    return {
      id: randomUUID(),
      course_id: courseId,
      week_id: weekId,
      key,
      position,
      plan: JSON.stringify({ id: key, title, goal: content.goal, sections: headings, needs: [], sources: [] }),
      status: 'ready',
      error: null,
      content: JSON.stringify(content),
      level,
      versions: '{}',
      progress: '{}',
      written_with: '{}'
    }
  })
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'AI 101', module: '', level: '' }, week, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-depth-'))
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

test('a mixed-depth week: numbered in order, and the depth picker filters', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'ai.studyweek')
  writeFileSync(file, await studyweek())
  await win.evaluate((f) => (globalThis as unknown as { studywise: { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<unknown> } } }).studywise.courses.importWeek({ file: f, courseId: null }), file)

  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByText('AI 101').first().click()
  await win.getByText('Week 1', { exact: true }).first().click()
  const rows = win.locator('section:has(> h2:text-is("Topics")) > ol > li')
  await expect(rows).toHaveCount(4)

  // Numbered 1–4 down the page.
  const numbers = await rows.evaluateAll((lis) => lis.map((li) => (li as unknown as { querySelector: (s: string) => { textContent: string } }).querySelector('div > :first-child')?.textContent?.trim()))
  expect(numbers).toEqual(['1', '2', '3', '4'])

  // All topics to start with; Standard shows the standard ones (keeping their numbers), and says what's hidden.
  const picker = win.getByText('Show the week’s notes as').locator('..')
  await expect(picker.getByRole('button', { name: 'All topics' })).toBeVisible()
  await picker.getByRole('button', { name: 'Standard' }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('What is AI?')
  await expect(rows.nth(0)).toContainText('3')
  await expect(picker).toContainText('2 topics aren’t written as standard')
  await picker.getByRole('button', { name: 'Quick revision' }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Search trees and the frontier')
  await picker.getByRole('button', { name: 'All topics' }).click()
  await expect(rows).toHaveCount(4)
})
