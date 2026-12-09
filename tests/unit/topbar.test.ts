import { describe, it, expect } from 'vitest'
import { cleanTopBar, cleanUrl, defaultTopBar, hiddenBuiltIns, moveItem, MAX_CUSTOM_BUTTONS } from '../../src/shared/topBar'

describe('top bar buttons', () => {
  it('starts with the usual buttons', () => {
    expect(cleanTopBar(undefined)).toEqual(defaultTopBar())
    expect(hiddenBuiltIns(defaultTopBar())).toEqual([])
  })
  it('keeps your order, drops repeats and unknown buttons, and checks your own', () => {
    const bar = cleanTopBar({
      items: [
        { kind: 'builtin', id: 'generate' },
        { kind: 'builtin', id: 'generate' },
        { kind: 'builtin', id: 'nope' },
        { kind: 'custom', id: 'a', label: '  My decks  ', icon: 'cards', style: 'accent', action: { kind: 'command', command: 'go.decks' } },
        { kind: 'custom', id: 'b', label: 'Bad link', icon: 'what', action: { kind: 'link', url: 'javascript:alert(1)' } },
        { kind: 'custom', id: 'c', label: '', icon: 'what', action: { kind: 'link', url: 'example.com/x' } }
      ]
    })
    expect(bar.items).toEqual([
      { kind: 'builtin', id: 'generate' },
      { kind: 'custom', id: 'a', label: 'My decks', icon: 'cards', style: 'accent', action: { kind: 'command', command: 'go.decks' } },
      { kind: 'custom', id: 'c', label: '', icon: 'star', style: 'plain', action: { kind: 'link', url: 'https://example.com/x' } }
    ])
    expect(hiddenBuiltIns(bar)).toEqual(['offline', 'usage', 'profile', 'search'])
  })
  it('caps your own buttons and only opens web links', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'custom', id: `x${i}`, label: 'x', icon: 'star', style: 'plain', action: { kind: 'command', command: 'go.home' } }))
    expect(cleanTopBar({ items: many }).items).toHaveLength(MAX_CUSTOM_BUTTONS)
    expect(cleanUrl('file:///etc/passwd')).toBeNull()
    expect(cleanUrl('http://localhost:3000')).toBe('http://localhost:3000/')
  })
  it('moves a button one place, not off the ends', () => {
    const bar = defaultTopBar()
    expect(moveItem(bar, 0, 1).items.map((i) => (i.kind === 'builtin' ? i.id : ''))).toEqual(['usage', 'offline', 'profile', 'search', 'generate'])
    expect(moveItem(bar, 0, -1)).toBe(bar)
  })
})
