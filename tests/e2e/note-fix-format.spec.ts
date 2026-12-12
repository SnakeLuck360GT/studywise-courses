import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Fixing a whole note's formatting puts the fixed text in place, in every view
// (in preview the editor isn't there, which once made Replace do nothing).

let app: ElectronApplication
let win: Page
let dir: string

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-fixfmt-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1360, height: 900 })
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.getByRole('button', { name: 'Start', exact: true }).click()
  await win.getByRole('button', { name: 'Let’s go' }).click()
})
test.afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

type NotesApi = { notes: { create: (i: object) => Promise<{ id: string }>; get: (i: object) => Promise<{ content: string }> } }
const notes = <T>(m: 'create' | 'get', i: object) => win.evaluate(([m, i]) => (globalThis as unknown as { studywise: NotesApi }).studywise.notes[m as 'create'](i as object), [m, i] as const) as Promise<T>

for (const view of ['preview', 'split', 'edit'] as const)
  test(`Fix formatting replaces the whole note (${view})`, async () => {
    const n = await notes<{ id: string }>('create', { title: `Messy ${view}`, content: `* one\n* two\n## Heading ${view}` })
    await win.evaluate((v) => localStorage.setItem('sw.noteView', v), view)
    const nav = win.getByRole('navigation')
    await nav.getByRole('button', { name: 'Home', exact: true }).click()
    await nav.getByRole('button', { name: 'Notes', exact: true }).click()
    await win.getByText(`Messy ${view}`).first().click()
    await win.getByRole('button', { name: 'Note menu' }).click()
    await win.getByRole('button', { name: /Fix formatting/ }).click()
    await win.getByRole('button', { name: 'Replace the note' }).click()
    await expect.poll(async () => (await notes<{ content: string }>('get', { id: n.id })).content, { timeout: 5000 }).toContain('(fix_formattingd by mock)')
    expect((await notes<{ content: string }>('get', { id: n.id })).content.match(/Heading/g)).toHaveLength(1)
  })
