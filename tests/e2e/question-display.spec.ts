import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// What questions look like in a topic's test: the wrong word shown when you miss
// it (even "0.5"), things to sort in a mixed order, and code drawn as code.
const shots = process.env.QUESTION_SHOTS
const shot = async (name: string) => {
  if (!shots) return
  await win.waitForTimeout(700)
  await win.screenshot({ path: join(shots, `${name}.png`) })
}
const base = { why: 'Because.', hint: '' }
const check = [
  { ...base, type: 'wrong_word', text: 'BM25 normally uses `k = 2` and b = 0.5 as its values, when x == 1 and y == 2.', wrong: '0.5', correct: '0.75' },
  { ...base, type: 'sort', q: 'Which is it?', buckets: ['`$gte`', 'Other'], items: [1, 2, 3, 4, 5, 6].map((i) => ({ item: i < 4 ? `{"$or": [{"a": {"$gte": ${i}}}]}` : `The \`set${i}\` call`, bucket: i < 4 ? '`$gte`' : 'Other' })) },
  { ...base, type: 'fill_blank', text: 'Call `find([[query]])` with **the [[same]] name** when a == b and c == d.' }
]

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
    check
  }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const topic = { id: randomUUID(), course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Optics 101', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-questions-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  win.setDefaultTimeout(8000)
  await win.setViewportSize({ width: 1280, height: 860 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

test('questions show the wrong word, mix what there is to sort, and draw code as code', async () => {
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

  // Not done yet, so the row offers “Already know it?” and the full test is in the menu.
  await win.getByRole('button', { name: 'Topic options' }).first().click()
  await win.getByText('Take the full topic test').click()
  await win.getByRole('button', { name: /start|begin|continue/i }).last().click()

  // Tapping another word shows which was wrong and what it should be.
  await expect(win.getByText('One word is wrong. Tap it.')).toBeVisible()
  await expect(win.locator('mark')).toHaveCount(0)
  await win.getByRole('button', { name: 'normally', exact: true }).click()
  await expect(win.getByText('The wrong word is 0.5. It should be 0.75.')).toBeVisible()
  await expect(win.locator('.md-inline li')).toHaveCount(0)
  await shot('1-wrong-word')
  await win.getByRole('button', { name: /continue|next/i }).last().click()

  // Six things to sort, not three of one then three of the other, nor taking turns.
  await expect(win.getByText('Sort each item into its category')).toBeVisible()
  const chips = win.locator('[draggable=true]')
  await expect(chips).toHaveCount(6)
  const order = (await chips.allInnerTexts()).map((x) => (x.includes('$gte') ? 'a' : 'b')).join('')
  expect(['aaabbb', 'bbbaaa', 'ababab', 'bababa']).not.toContain(order)
  expect(await chips.allInnerTexts()).toContain('The set4 call')
  await expect(win.locator('.katex')).toHaveCount(0)
  await shot('2-sort')
  for (let i = 0; i < 6; i++) {
    await chips.first().click()
    await win.keyboard.press('1')
  }
  await win.getByRole('button', { name: 'Check', exact: true }).click()
  await shot('3-sorted')
  await win.getByRole('button', { name: /continue|next/i }).last().click()

  await expect(win.locator('code', { hasText: 'find(' })).toBeVisible()
  await expect(win.locator('strong', { hasText: 'name' })).toBeVisible()
  await expect(win.locator('mark')).toHaveCount(0)
  await shot('4-blank')
})
