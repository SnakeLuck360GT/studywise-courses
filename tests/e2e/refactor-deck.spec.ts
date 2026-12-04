import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Refactoring a deck from the Decks list: type a request (or pick an idea), see the
// suggested edits, removals and new cards, untick one, and apply the rest.

let app: ElectronApplication
let win: Page
let dir: string

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-refactor-'))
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

test('refactor a deck with a request and apply the changes you keep', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 4; i++) {
    await win.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
    await win.waitForTimeout(300)
  }
  await win.evaluate(async () => {
    const sw = (globalThis as unknown as { studywise: { decks: { create: (i: unknown) => Promise<{ id: string }> }; cards: { create: (i: unknown) => Promise<unknown> } } }).studywise
    const deck = await sw.decks.create({ name: 'Photoelectric' })
    await sw.cards.create({
      cards: [
        { deck_id: deck.id, format: 'question_answer', front: 'Explain why a threshold frequency exists (2)', back: '- photons below it have less energy than the work function\n\n- so they cannot free an electron' },
        { deck_id: deck.id, format: 'question_answer', front: 'Give an example of the photoelectric effect in use', back: 'solar panels' },
        { deck_id: deck.id, format: 'question_answer', front: 'What is the work function?', back: 'the minimum energy needed to free an electron from a metal' }
      ]
    })
  })
  for (let i = 0; i < 5 && (await win.locator('[data-modal]').count()); i++) {
    await win.keyboard.press('Escape')
    await win.waitForTimeout(300)
  }
  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Decks', exact: true }).or(nav.getByRole('button', { name: 'Decks', exact: true })).first().click()
  await win.getByText('Photoelectric').first().waitFor()
  await win.getByRole('button', { name: 'Deck menu' }).first().click()
  await win.getByText('Refactor with AI…').click()

  await expect(win.getByText('Refactor deck: Photoelectric')).toBeVisible()
  await win.getByRole('button', { name: 'ADHD friendly' }).click()
  await expect(win.locator('textarea')).toHaveValue(/ADHD friendly/)
  await win.screenshot({ path: join(process.env.SHOTS_DIR ?? dir, 'refactor-ask.png') })
  await win.getByRole('button', { name: /Suggest changes/ }).click()

  await expect(win.getByText(/Mock refactor for: Make these ADHD friendly/)).toBeVisible()
  await expect(win.getByText('1 to edit · 1 to remove · 1 new')).toBeVisible()
  await win.screenshot({ path: join(process.env.SHOTS_DIR ?? dir, 'refactor-plan.png') })
  // Keep the example card after all.
  await win.getByRole('button', { name: /Remove.*an example/ }).click()
  await expect(win.getByText('1 to edit · 1 new')).toBeVisible()
  await win.getByRole('button', { name: /Apply 2 changes/ }).click()
  await expect(win.getByText('Refactored Photoelectric: 1 edited, 1 added')).toBeVisible()

  const fronts = await win.evaluate(async () => {
    const sw = (globalThis as unknown as { studywise: { decks: { list: () => Promise<{ id: string; name: string }[]> }; cards: { list: (i: unknown) => Promise<{ front: string }[]> } } }).studywise
    const deck = (await sw.decks.list()).find((d) => d.name === 'Photoelectric')!
    return (await sw.cards.list({ deckId: deck.id })).map((c) => c.front)
  })
  expect(fronts).toEqual(['Explain why a threshold frequency exists', 'Why does explain why a threshold frequency exists matter?', 'Give an example of the photoelectric effect in use', 'What is the work function?'])
})
