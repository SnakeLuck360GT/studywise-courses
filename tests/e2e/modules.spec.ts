import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// Tests and Decks as a card per module, reviewing wrong cards after going over
// where they came from, the exam countdown, prices and a*b in notes, and
// exporting notes as Markdown.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.TESTS_SHOTS
const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

/** A week of Physics: one topic, two sections, a recall card from each. */
async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const topicId = randomUUID()
  const cards = [randomUUID(), randomUUID()]
  const sections = [
    { heading: 'Photon energy', notes: 'A photon costs nothing, but a lamp costs $5 and a laser $10. Energy is $E = hf$, and 2*3*4 = 24.', card: ['What is a photon’s energy?', 'E = hf'] },
    { heading: 'Work function', notes: 'The **work function** is the least energy that frees an electron.', card: ['What is the work function?', 'The least energy that frees an electron'] }
  ]
  const content = {
    title: 'The photoelectric effect',
    goal: 'Explain why light frees electrons',
    sections: sections.map((s, i) => ({ heading: s.heading, notes: s.notes, figure: null, questions: [], cards: [{ front: s.card[0], back: s.card[1], id: cards[i] }] })),
    check: []
  }
  const plan = { id: 'w1t1', title: content.title, goal: content.goal, sections: sections.map((s) => s.heading), needs: [], sources: [] }
  const week = { id: weekId, course_id: courseId, position: 0, label: 'Week 1', status: 'ready', error: null, outline: null }
  const topic = { id: topicId, course_id: courseId, week_id: weekId, key: 'w1t1', position: 0, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  const rows = sections.map((s, i) => ({ id: cards[i], format: 'question_answer', kind: 'regular', front: s.card[0], back: s.card[1], tags: '[]', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', source: JSON.stringify({ type: 'topic', ref: topicId, section: content.title }) }))
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Physics', module: '', level: '' }, week, files: [], topics: [topic], cards: rows }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-modules-'))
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

test('modules on Tests and Decks, reteaching wrong cards, the exam countdown, and notes as Markdown', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()

  const call = <T,>(d: string, m: string, i?: unknown) => win.evaluate(([d, m, i]) => (globalThis as unknown as { studywise: Record<string, Record<string, (x: unknown) => Promise<unknown>>> }).studywise[d as string][m as string](i), [d, m, i]) as Promise<T>
  const file = join(dir, 'physics.studyweek')
  writeFileSync(file, await studyweek())
  const { courseId } = await call<{ courseId: string }>('courses', 'importWeek', { file, courseId: null })
  type C = { weeks: { deck_id: string; topics: { id: string; content: { sections: { cards: { id: string }[] }[] } }[] }[] }
  const course = await call<C>('courses', 'get', { id: courseId })
  const topic = course.weeks[0].topics[0]
  // Studied it (which wakes its cards), and got both cards wrong.
  await call('courses', 'progress', { topicId: topic.id, progress: { section: 2, done: true, answered: 0, correct: 0, checkScore: null, checkTotal: null, lastStudied: null } })
  for (const s of topic.content.sections) await call('cards', 'review', { cardId: s.cards[0].id, rating: 1 })
  // An exam in 20 days.
  const exam = new Date(Date.now() + 20 * 86_400_000)
  await call('courses', 'setExamDate', { courseId, date: `${exam.getFullYear()}-${String(exam.getMonth() + 1).padStart(2, '0')}-${String(exam.getDate()).padStart(2, '0')}` })
  // Notes: a folder with a folder inside.
  const top = await call<{ id: string }>('folders', 'create', { name: 'Physics notes', kind: 'note' })
  const inner = await call<{ id: string }>('folders', 'create', { name: 'Week 1', kind: 'note', parent_id: top.id })
  await call('notes', 'create', { title: 'Overview', content: 'Light comes in **photons**.', folder_id: top.id })
  await call('notes', 'create', { title: 'Photons', content: 'A lamp costs $5 and a laser $10.', folder_id: inner.id })
  await win.evaluate(() => location.reload())

  const nav = win.getByRole('navigation')
  const link = (name: string) => nav.locator('.goo-links').getByRole('button', { name, exact: true })
  const h1 = () => win.getByRole('heading', { level: 1 })

  // Courses: the countdown, and it goes on Home when you ask.
  await link('Courses').click()
  await expect(win.getByRole('heading', { name: 'Exam countdown' })).toBeVisible()
  await expect(win.getByText('20', { exact: true })).toBeVisible()
  await shot('m1-courses-countdown')
  await win.getByRole('switch', { name: 'Show on Home' }).click()
  await link('Home').click()
  await expect(win.getByRole('heading', { name: 'Exam countdown' })).toBeVisible()
  await shot('m2-home-countdown')

  // Tests: a card per module, opening to its tests and topic map.
  await link('Tests').click()
  await expect(h1()).toHaveText('Tests')
  await shot('m3-tests')
  await win.getByRole('heading', { name: 'Physics', level: 3 }).click()
  await expect(h1()).toHaveText('Physics')
  for (const name of ['End-of-course tests', 'Week tests', 'Cram papers', 'Coding tests', 'Topic map']) await expect(win.getByRole('heading', { name, exact: true }).first()).toBeVisible()
  await shot('m4-tests-module')

  // Decks: the course is a card; opened, a deck per week with its menu.
  await link('Decks').click()
  await expect(h1()).toHaveText('Decks')
  await shot('m5-decks')
  await win.getByRole('heading', { name: 'Physics', level: 3 }).click()
  await expect(h1()).toHaveText('Physics')
  await expect(win.getByText('Week 1', { exact: true })).toBeVisible()
  await win.getByRole('button', { name: 'Deck menu' }).first().click()
  await expect(win.getByText('Review cards you got wrong')).toBeVisible()
  await shot('m6-decks-module')
  await win.keyboard.press('Escape')

  // Prices stay dollars and 2*3*4 stays as it is; real maths still draws.
  await link('Courses').click()
  await win.getByRole('heading', { name: 'Physics', level: 3 }).click()
  await win.getByRole('button', { name: /Review wrong/ }).click()

  // Review wrong: first the sections the mistakes came from, then the cards.
  await expect(win.getByText('Before the cards you got wrong')).toBeVisible()
  await expect(win.getByRole('heading', { name: 'Photon energy' })).toBeVisible()
  const notes = win.locator('.md').first()
  await expect(notes).toContainText('costs $5 and a laser $10')
  await expect(notes).toContainText('2*3*4 = 24')
  await expect(notes.locator('.katex')).toHaveCount(1)
  await expect(win.locator('.katex-error')).toHaveCount(0)
  await shot('m7-reteach')
  await win.getByRole('button', { name: /^Next/ }).click()
  await expect(win.getByRole('heading', { name: 'Work function' })).toBeVisible()
  await win.getByRole('button', { name: /Now the cards \(2\)/ }).click()
  await expect(win.getByText('What is a photon’s energy?').first()).toBeVisible()
  await shot('m8-wrong-cards')

  // Notes: a folder as a .zip of Markdown, its folder inside kept.
  const out = join(dir, 'export.zip')
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
  }, out)
  await win.keyboard.press('Escape')
  await link('Notes').click()
  await win.getByRole('button', { name: 'Physics notes', exact: true }).first().click()
  await win.getByRole('button', { name: 'Folder menu' }).click()
  await win.getByText('Export folder as Markdown').click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const zip = await JSZip.loadAsync(readFileSync(out))
  expect(Object.keys(zip.files).filter((f) => f.endsWith('.md')).sort()).toEqual(['Physics notes/Overview.md', 'Physics notes/Week 1/Photons.md'])
  expect(await zip.file('Physics notes/Week 1/Photons.md')!.async('string')).toBe('# Photons\n\nA lamp costs $5 and a laser $10.\n')
  await shot('m9-notes')
})
