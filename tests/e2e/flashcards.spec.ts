/// <reference lib="dom" />
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Flashcard reviews: the three rating buttons show the whole time (the word, then its key), you can rate
// without flipping, and clicking the card flips it both ways.

let app: ElectronApplication
let win: Page
let dir: string
const shots = process.env.FLASH_SHOTS

const shot = async (name: string) => {
  if (shots) await win.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-flash-'))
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

type Api = { decks: { create: (i: { name: string }) => Promise<{ id: string }> }; cards: { create: (i: { cards: { deck_id: string; front: string; back: string }[] }) => Promise<unknown> } }

test('review: three key-only buttons from the start, rate without flipping, click flips both ways', async () => {
  await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  // Step through onboarding until it's gone (Continue / Skip for now, then Start).
  for (let i = 0; i < 12; i++) {
    const start = win.getByRole('button', { name: 'Start', exact: true })
    const next = win.getByRole('button', { name: /^(Continue|Skip for now)$/ })
    if (await start.isVisible()) await start.click()
    else if (await next.isVisible()) await next.click()
    else if (!(await win.getByText('Welcome to Studywise.').isVisible())) break
    await win.waitForTimeout(300)
  }
  // The daily pop-up.
  await win.getByRole('button', { name: 'Let’s go' }).click()
  await win.evaluate(async () => {
    const api = (globalThis as unknown as { studywise: Api }).studywise
    const d = await api.decks.create({ name: 'Physics' })
    const rows = [['Unit of frequency?', 'hertz'], ['What is the work function?', 'the minimum energy to free an electron'], ['Speed of light?', '3 × 10⁸ m/s']]
    await api.cards.create({ cards: rows.map(([front, back]) => ({ deck_id: d.id, front, back })) })
  })
  // Open the deck from Decks, then its flashcards.
  const nav = win.getByRole('navigation')
  await nav.getByRole('link', { name: 'Decks', exact: true }).or(nav.getByRole('button', { name: 'Decks', exact: true })).first().click()
  await win.getByText('Physics', { exact: true }).first().click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Physics')
  await win.getByRole('button', { name: /^Flashcards/ }).first().click()
  await expect(win.getByText('Click or press').first()).toBeVisible()

  // Before flipping: no "Show answer", the three buttons are there: Bad 1, Okay 2, Good 3.
  await expect(win.getByRole('button', { name: /Show answer/ })).toHaveCount(0)
  for (const [label, key] of [['Bad', '1'], ['Okay', '2'], ['Good', '3']]) await expect(win.getByRole('button', { name: label, exact: true })).toHaveText(`${label}${key}`)
  await shot('1-front')

  // Clicking the card flips it, and clicking again flips it back.
  const card = win.locator('.flip').first()
  await card.click()
  await expect(card).toHaveClass(/is-flipped/)
  await shot('2-back')
  await card.click()
  await expect(card).not.toHaveClass(/is-flipped/)

  // Rating without flipping moves on.
  const before = await win.locator('.flip').first().innerText()
  await win.getByRole('button', { name: 'Good', exact: true }).click()
  await expect.poll(async () => win.locator('.flip').first().innerText()).not.toBe(before)
})

test('leaving in the middle of a set for 2 minutes asks "Still studying?", once', async () => {
  await expect(win.locator('.flip').first()).toBeVisible()
  await win.clock.install()
  await win.evaluate(() => {
    const w = window as unknown as { shownNotes: { title: string; body?: string }[]; Notification: unknown }
    w.shownNotes = []
    class Fake {
      static permission = 'granted'
      onclick: (() => void) | null = null
      constructor(title: string, o?: { body?: string }) {
        w.shownNotes.push({ title, body: o?.body })
      }
      close() {}
    }
    w.Notification = Fake
  })
  const notes = () => win.evaluate(() => (window as unknown as { shownNotes: { title: string; body?: string }[] }).shownNotes)
  const leave = () =>
    win.evaluate(() => {
      document.hasFocus = () => false
      window.dispatchEvent(new Event('blur'))
    })
  const comeBack = () =>
    win.evaluate(() => {
      document.hasFocus = () => true
      window.dispatchEvent(new Event('focus'))
    })

  // Back within a minute: nothing.
  await leave()
  await win.clock.fastForward(60_000)
  await comeBack()
  await win.clock.fastForward(120_000)
  expect(await notes()).toHaveLength(0)

  // Away for over 2 minutes: one reminder, saying what's waiting.
  await leave()
  await win.clock.fastForward(125_000)
  const shown = await notes()
  expect(shown).toHaveLength(1)
  expect(shown[0].title).toBe('Still studying?')
  expect(shown[0].body).toMatch(/to go in Physics/)
  await win.clock.fastForward(300_000)
  expect(await notes()).toHaveLength(1)
  await comeBack()
})
