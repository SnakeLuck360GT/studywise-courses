import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Levels of coverage: planning asks which level(s) to write the week at (and
// quick revision's time per topic), and Write starts with that. A level with
// less coverage than one a topic has is marked as cut down from those notes.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.COVERAGE_SHOTS

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const headings = ['What light is', 'Photons']
  const content = { title: 'Light', goal: 'What light is made of', sections: headings.map((heading) => ({ heading, notes: `Notes about ${heading.toLowerCase()}.`, figure: null, questions: [] })), check: [] }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  // Written in depth, so quick revision and standard can be cut down from it.
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'deep', versions: '{}', progress: '{}', written_with: '{}' }
  const plan2 = { id: 'w1t2', title: 'Work function', goal: 'Why some light frees no electrons', sections: ['Work function'], needs: [], sources: [] }
  const planned = { ...topic, id: randomUUID(), key: 'w1t2', position: 1, plan: JSON.stringify(plan2), status: 'planned', content: null, level: 'standard' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics', module: '', level: '' }, week, files: [], topics: [topic, planned], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`) })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-coverage-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 1000 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

test('plan at a level of coverage with a quick revision time, and Write starts with it', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
  const file = join(dir, 'optics.studyweek')
  writeFileSync(file, await studyweek())
  type Api = { courses: { importWeek: (i: { file: string; courseId: null }) => Promise<{ weekId: string }>; addFiles: (i: { weekId: string; files: string[] }) => Promise<unknown> } }
  const { weekId } = await win.evaluate((f) => (globalThis as unknown as { studywise: Api }).studywise.courses.importWeek({ file: f, courseId: null }), file)
  // A file, so the week can be planned again.
  await win.evaluate(([w, f]) => (globalThis as unknown as { studywise: Api }).studywise.courses.addFiles({ weekId: w, files: [f] }), [weekId, resolve('tests/fixtures/photoelectric-lecture.pdf')] as const)

  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.getByText('Optics').first().click()
  await win.getByText('Week 1').first().click()
  await expect(win.getByRole('heading', { name: 'Files' })).toBeVisible()

  // ⋯ → Plan again: the levels are there, and ticking quick revision asks for its time.
  await win.getByRole('button', { name: 'Week 1 options' }).click()
  await win.locator('[data-menu]').getByRole('button', { name: 'Plan again' }).click()
  await expect(win.getByText('Level of coverage to write it at')).toBeVisible()
  await expect(win.locator('[data-quick-minutes]')).toHaveCount(0)
  await win.getByRole('checkbox', { name: /^Quick revision/ }).click()
  await win.getByRole('checkbox', { name: /^Standard/ }).click()
  await win.locator('[data-quick-minutes]').fill('8')
  await shot('1-plan')
  await win.getByRole('button', { name: /^Plan again/ }).click()
  await expect(win.getByRole('button', { name: /^Write/ }).first()).toBeVisible({ timeout: 20000 })

  // Write starts with what planning picked: quick revision, 8 minutes.
  await win.getByRole('button', { name: /^Write/ }).first().click()
  await expect(win.getByRole('checkbox', { name: /^Quick revision/ })).toHaveAttribute('aria-checked', 'true')
  await expect(win.getByRole('checkbox', { name: /^Standard/ })).toHaveAttribute('aria-checked', 'false')
  await expect(win.locator('[data-quick-minutes]')).toHaveValue('8')
  await win.waitForTimeout(500)
  await shot('2-write')
  await win.getByRole('button', { name: 'Cancel', exact: true }).click()
})
