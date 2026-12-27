import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// A question you miss in a topic comes back once as "Try again"; once it's right (or you
// say "I was right", even after moving on) it doesn't come back.

let app: ElectronApplication
let win: Page
let dir: string

const tf = (q: string) => ({ type: 'true_false', q, answer: true, hint: '', why: '' })

async function studyweek(): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const content = {
    title: 'Retry topic',
    goal: 'g',
    sections: [
      { heading: 'Alpha', notes: 'Notes alpha.', figure: null, questions: [tf('A1 is true'), tf('A2 is true'), tf('A3 is true'), tf('A4 is true')] },
      { heading: 'Beta', notes: 'Notes beta.', figure: null, questions: [tf('B1 is true'), tf('B2 is true'), tf('B3 is true')] },
      { heading: 'Gamma', notes: 'Notes gamma.', figure: null, questions: [tf('C1 is true'), tf('C2 is true')] }
    ],
    check: []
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
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: 'Retry 101', module: '', level: '' }, week, files: [], topics: [topic], cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-retry-'))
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

/** What's on screen: notes heading, a question (with Try again), or the summary. */
async function where(): Promise<string> {
  await win.waitForTimeout(250)
  const q = win.getByText('True or false?', { exact: true }).first()
  if (await q.isVisible().catch(() => false)) {
    const text = (await win.locator('main').innerText()).match(/[A-C]\d is true/)?.[0] ?? '?'
    const again = await win.getByText('Try again', { exact: true }).isVisible()
    const marked = await win.getByRole('button', { name: /^Continue/ }).isVisible()
    return `${again ? 'RETRY ' : ''}${text}${marked ? ' (marked)' : ''}`
  }
  const h = await win.locator('main h2').first().innerText().catch(() => '')
  return `page: ${h}`
}

async function openWeek() {
  for (let i = 0; i < 5 && (await win.locator('[data-modal]').count()); i++) {
    await win.keyboard.press('Escape')
    await win.waitForTimeout(400)
  }
  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Courses', exact: true }).or(nav.getByRole('button', { name: 'Courses', exact: true })).first().click()
  await win.waitForTimeout(800)
  if (await win.getByRole('button', { name: 'Nice!' }).isVisible()) await win.getByRole('button', { name: 'Nice!' }).click()
  await win.getByText('Retry 101').first().click()
  await win.getByText('Week 1', { exact: true }).first().click()
}

/** Plays through, answering `wrong` questions False the first time they're asked (and their retries True). */
async function play(log: string[], wrong: Set<string>, extra?: (w: string, i: number) => Promise<boolean>) {
  const missed = new Set<string>()
  for (let i = 0; i < 30; i++) {
    const w = await where()
    log.push(w)
    if (w.startsWith('page: ') && /summary|Nice|done|Topic/i.test(w) && !/Alpha|Beta|Gamma/.test(w)) break
    if (extra && (await extra(w, i))) continue
    if (w.startsWith('page: ')) {
      await win.keyboard.press('Enter')
      continue
    }
    if (w.endsWith('(marked)')) {
      await win.keyboard.press('Enter')
      continue
    }
    const name = w.replace('RETRY ', '')
    const miss = wrong.has(name) && !missed.has(name)
    if (miss) missed.add(name)
    await win.keyboard.press(miss ? 'f' : 't')
  }
}

test('missed questions come back until they are right', async () => {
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

  // 1. Learn from the start: miss A1, get its retry right.
  await openWeek()
  await win.getByRole('button', { name: /^Start/ }).last().click()
  const log1: string[] = []
  await play(log1, new Set(['A1 is true', 'A3 is true']))
  expect(log1.filter((l) => /^RETRY A[13] is true$/.test(l))).toHaveLength(2)

  // 2. Review a section from the week page.
  await openWeek()
  await win.getByTitle('Review “Beta”').click()
  const log2: string[] = []
  await play(log2, new Set(['B1 is true']))

  expect(log2.filter((l) => l === 'RETRY B1 is true')).toHaveLength(1)

  // 3. Miss, continue, go back to the notes, then forward again.
  await openWeek()
  await win.getByTitle('Review “Alpha”').click()
  const log3: string[] = []
  let wentBack = false
  await play(log3, new Set(['A1 is true']), async (w) => {
    if (!wentBack && w === 'A2 is true') {
      wentBack = true
      await win.keyboard.press('b')
      await win.keyboard.press('b')
      return true
    }
    return false
  })

  expect(log3.filter((l) => l === 'RETRY A1 is true')).toHaveLength(1)

  // 4. Miss, continue, go back to it and say "I was right".
  await openWeek()
  await win.getByTitle('Review “Alpha”').click()
  const log4: string[] = []
  let fixed = false
  await play(log4, new Set(['A1 is true']), async (w) => {
    if (!fixed && w === 'A2 is true') {
      fixed = true
      await win.keyboard.press('b')
      await win.waitForTimeout(300)
      await win.getByRole('button', { name: 'I was right' }).click()
      log4.push('  (went back to A1 and pressed I was right)')
      return true
    }
    return false
  })
  expect(log4.filter((l) => l.startsWith('RETRY A1'))).toHaveLength(0)

  // 5. Same, then Undo: wrong again, so it comes back.
  await openWeek()
  await win.getByTitle('Review “Alpha”').click()
  const log5: string[] = []
  let undone = false
  await play(log5, new Set(['A1 is true']), async (w) => {
    if (!undone && w === 'A2 is true') {
      undone = true
      await win.keyboard.press('b')
      await win.waitForTimeout(300)
      await win.getByRole('button', { name: 'I was right' }).click()
      await win.waitForTimeout(300)
      await win.getByRole('button', { name: /Undo/ }).click()
      log5.push('  (went back to A1, I was right, then Undo)')
      return true
    }
    return false
  })
  expect(log5.filter((l) => l === 'RETRY A1 is true')).toHaveLength(1)
})
