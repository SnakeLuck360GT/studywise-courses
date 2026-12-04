import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let dir: string
let repo: typeof import('../../src/main/db/repo')
let svc: typeof import('../../src/main/services/refactor')
let ai: typeof import('../../src/main/ai')
let closeDb: () => void

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-refactor-'))
  process.env.STUDYWISE_DATA_DIR = dir
  process.env.AI_MOCK = '1'
  const db = await import('../../src/main/db')
  closeDb = db.closeDb
  db.openDb(join(dir, 't.db'))
  const { seedPresets } = await import('../../src/main/ai/presets')
  seedPresets()
  repo = await import('../../src/main/db/repo')
  svc = await import('../../src/main/services/refactor')
  ai = await import('../../src/main/ai')
})
afterAll(() => {
  closeDb?.()
  rmSync(dir, { recursive: true, force: true })
})

function makeDeck() {
  const deck = repo.createDeck({ name: 'Photoelectric' })
  const cards = repo.createCards([
    { deck_id: deck.id, format: 'question_answer', front: 'Explain why a threshold frequency exists (2)', back: '- photons below it have less energy than the work function\n\n- so they cannot free an electron', tags: ['physics'] },
    { deck_id: deck.id, format: 'question_answer', front: 'Give an example of the photoelectric effect in use', back: 'solar panels' },
    { deck_id: deck.id, format: 'question_answer', front: 'What is the work function?', back: 'the minimum energy needed to free an electron from a metal' }
  ])
  return { deck, cards }
}

describe('refactoring a deck (mock AI)', () => {
  it('sends the request and every card, numbered, with the deck’s own instructions', () => {
    const { deck, cards } = makeDeck()
    repo.updateDeck(deck.id, { extra_instructions: 'I am studying AQA A-level Physics' })
    const list = cards.map((c, i) => svc.cardBlock(c, i + 1)).join('\n\n')
    const p = ai.renderPrompt({ task: 'refactor_cards', vars: { request: 'make it ADHD friendly', cards: list, part_info: '' }, deckId: deck.id })
    expect(p.prompt).toMatch(/My request: make it ADHD friendly/)
    expect(p.prompt).toMatch(/#1\nQ: Explain why a threshold frequency exists \(2\)\nA: - photons below/)
    expect(p.prompt).toMatch(/#3\nQ: What is the work function\?/)
    expect(p.prompt).toMatch(/Refactor my flashcard deck "Photoelectric"/)
    expect(p.prompt).toMatch(/AQA A-level Physics/)
    expect(p.system).toMatch(/ADHD friendly/)
    expect(p.schema).not.toBeNull()
  })

  it('suggests edits, removals and new cards in deck order, and changes nothing yet', async () => {
    const { deck, cards } = makeDeck()
    const plan = await svc.suggestRefactor({ deckId: deck.id, request: 'cut these down' })
    expect(plan.total).toBe(3)
    expect(plan.summary).toMatch(/cut these down/)
    expect(plan.changes.map((c) => c.type)).toEqual(['edit', 'add', 'remove'])
    const edit = plan.changes[0]
    expect(edit.type === 'edit' && edit.cardId).toBe(cards[0].id)
    expect(edit.type === 'edit' && edit.back).toBe('photons below it have less energy than the work function')
    const add = plan.changes[1]
    expect(add.type === 'add' && add.afterCardId).toBe(cards[0].id)
    expect(plan.changes[2].type === 'remove' && plan.changes[2].cardId).toBe(cards[1].id)
    // Nothing changes until you apply.
    expect(repo.listCards(deck.id).map((c) => c.front)).toEqual(cards.map((c) => c.front))
  })

  it('applies the changes you kept: edits keep progress, new cards go after their card, removed ones go', async () => {
    const { deck, cards } = makeDeck()
    repo.applyReview(cards[0].id, 3, 'flashcard')
    const plan = await svc.suggestRefactor({ deckId: deck.id, request: 'cut these down' })
    const edit = plan.changes.find((c) => c.type === 'edit')!
    const add = plan.changes.find((c) => c.type === 'add')!
    const remove = plan.changes.find((c) => c.type === 'remove')!
    if (edit.type !== 'edit' || add.type !== 'add' || remove.type !== 'remove') throw new Error('unexpected plan')
    const r = svc.applyRefactor({
      deckId: deck.id,
      edits: [{ cardId: edit.cardId, front: edit.front, back: edit.back }],
      removeIds: [remove.cardId],
      adds: [{ afterCardId: add.afterCardId, front: add.front, back: add.back }]
    })
    expect(r).toEqual({ edited: 1, removed: 1, added: 1 })
    const after = repo.listCards(deck.id)
    expect(after.map((c) => c.front)).toEqual(['Explain why a threshold frequency exists', add.front, 'What is the work function?'])
    // The edited card is the same card, so its review history stays; its point count follows the new answer.
    expect(after[0].id).toBe(cards[0].id)
    expect(after[0].required_points).toBeNull()
    expect(repo.getReviewState(cards[0].id)).not.toBeNull()
    // New cards sit in the deck like their neighbour.
    expect(after[1].tags).toEqual(['physics'])
    expect(after[1].format).toBe('question_answer')
  })

  it('only applies what you ticked, and ignores cards from other decks', async () => {
    const { deck, cards } = makeDeck()
    const other = makeDeck()
    const r = svc.applyRefactor({ deckId: deck.id, edits: [{ cardId: other.cards[2].id, front: 'Hacked?', back: 'yes' }], removeIds: [other.cards[0].id], adds: [] })
    expect(r).toEqual({ edited: 0, removed: 0, added: 0 })
    expect(repo.listCards(other.deck.id)).toHaveLength(3)
    expect(repo.listCards(deck.id).map((c) => c.id)).toEqual(cards.map((c) => c.id))
  })

  it('makes a new fill-in-the-blank card a cloze card, and puts a card for the start first', () => {
    const { deck } = makeDeck()
    svc.applyRefactor({ deckId: deck.id, edits: [], removeIds: [], adds: [{ afterCardId: null, front: 'Each electron absorbs ________', back: 'one photon' }] })
    const first = repo.listCards(deck.id)[0]
    expect(first.front).toBe('Each electron absorbs ________')
    expect(first.kind).toBe('cloze')
  })

  it('needs a request, and an empty deck has nothing to change', async () => {
    const empty = repo.createDeck({ name: 'Empty' })
    await expect(svc.suggestRefactor({ deckId: empty.id, request: '  ' })).rejects.toThrow(/Say how/)
    expect(await svc.suggestRefactor({ deckId: empty.id, request: 'cut these down' })).toEqual({ total: 0, summary: '', changes: [], skipped: 0 })
  })
})
