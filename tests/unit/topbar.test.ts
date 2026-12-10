import { describe, it, expect } from 'vitest'
import { cleanColor, cleanDesign, cleanTopBar, cleanUrl, customCount, defaultTopBar, designFor, designStyle, hiddenBuiltIns, hiddenPages, inkOn, keepsLink, moveItem, moveTo, pageForRoute, MAX_CUSTOM_BUTTONS, RADIUS_PILL } from '../../src/shared/topBar'

describe('top bar', () => {
  it('starts with the usual links and buttons, Tests included', () => {
    const bar = cleanTopBar(undefined)
    expect(bar).toEqual(defaultTopBar())
    expect(bar.links.map((l) => (l.kind === 'page' ? l.id : ''))).toEqual(['home', 'courses', 'tests', 'decks', 'notes', 'market', 'settings'])
    expect(hiddenBuiltIns(bar)).toEqual([])
    expect(hiddenPages(bar)).toEqual(['tracker', 'profile'])
    expect(bar.look).toEqual({ linkStyle: 'goo', align: 'center', showName: true })
  })
  it('keeps a bar saved before links could change: the usual links, and its buttons as they looked', () => {
    const bar = cleanTopBar({ items: [{ kind: 'builtin', id: 'search' }, { kind: 'custom', id: 'a', label: 'Mine', icon: 'cards', style: 'accent', action: { kind: 'command', command: 'go.decks' } }] })
    expect(bar.links).toEqual(defaultTopBar().links)
    const own = bar.items[1]
    expect(own.kind === 'custom' && own.design).toEqual(designFor('accent'))
    expect(own.kind === 'custom' && own.design.fill).toBe('solid')
  })
  it('keeps your order, drops repeats and unknowns, and checks your own buttons', () => {
    const bar = cleanTopBar({
      links: [
        { kind: 'page', id: 'tests', label: '  Exams ' },
        { kind: 'page', id: 'tests', label: '' },
        { kind: 'page', id: 'nope', label: '' },
        { kind: 'custom', id: 'p', label: 'Profile', icon: 'crown', action: { kind: 'page', page: 'profile' }, design: { fill: 'gradient', color: '#F0A', color2: 'red', radius: 500, emoji: '🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥' } }
      ],
      items: [
        { kind: 'builtin', id: 'generate' },
        { kind: 'builtin', id: 'generate' },
        { kind: 'custom', id: 'b', label: 'Bad link', icon: 'what', action: { kind: 'link', url: 'javascript:alert(1)' } },
        { kind: 'custom', id: 'c', label: '', icon: 'what', action: { kind: 'link', url: 'example.com/x' } },
        { kind: 'custom', id: 'p', label: 'Same id again', icon: 'star', action: { kind: 'page', page: 'home' } }
      ],
      look: { linkStyle: 'neon', align: 'left', showName: false }
    })
    // Settings always keeps a link (it's added back at the end), so the bar can always be changed back.
    expect(bar.links.map((l) => (l.kind === 'page' ? `${l.id}:${l.label}` : `custom:${l.id}`))).toEqual(['tests:Exams', 'custom:p', 'settings:'])
    const p = bar.links[1]
    expect(p.kind === 'custom' && p.design).toMatchObject({ fill: 'gradient', color: '#ff00aa', color2: '#ec4899', radius: RADIUS_PILL, emoji: '🔥🔥🔥🔥🔥🔥🔥🔥' })
    expect(bar.items.map((i) => `${i.kind}:${i.id}`)).toEqual(['builtin:generate', 'custom:c'])
    const c = bar.items[1]
    expect(c.kind === 'custom' && c.action).toEqual({ kind: 'link', url: 'https://example.com/x' })
    expect(c.kind === 'custom' && c.icon).toBe('star')
    expect(bar.look).toEqual({ linkStyle: 'goo', align: 'left', showName: false })
  })
  it('never loses the Settings link, wherever you move it or whatever you call it', () => {
    expect(cleanTopBar({ links: [] }).links).toEqual([{ kind: 'page', id: 'settings', label: '' }])
    const moved = cleanTopBar({ links: [{ kind: 'page', id: 'settings', label: 'Gear' }, { kind: 'page', id: 'home', label: '' }] })
    expect(moved.links.map((l) => (l.kind === 'page' ? `${l.id}:${l.label}` : ''))).toEqual(['settings:Gear', 'home:'])
    expect(keepsLink({ kind: 'page', id: 'settings', label: '' })).toBe(true)
    expect(keepsLink({ kind: 'page', id: 'home', label: '' })).toBe(false)
  })
  it('caps your own buttons across both sides and only opens web links', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'custom', id: `x${i}`, label: 'x', icon: 'star', style: 'plain', action: { kind: 'command', command: 'go.home' } }))
    const bar = cleanTopBar({ links: many.slice(0, 10), items: many.slice(10) })
    expect(customCount(bar)).toBe(MAX_CUSTOM_BUTTONS)
    expect(cleanUrl('file:///etc/passwd')).toBeNull()
    expect(cleanUrl('http://localhost:3000')).toBe('http://localhost:3000/')
  })
  it('moves an item one place or to where it was dragged, not off the ends', () => {
    const xs = ['a', 'b', 'c', 'd']
    expect(moveItem(xs, 0, 1)).toEqual(['b', 'a', 'c', 'd'])
    expect(moveItem(xs, 0, -1)).toBe(xs)
    expect(moveTo(xs, 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveTo(xs, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveTo(xs, 1, 9)).toBe(xs)
  })
  it('lights up the page you are on, and a test lights up Courses when Tests has no link', () => {
    expect(pageForRoute('cram', ['home', 'tests', 'courses'])).toBe('tests')
    expect(pageForRoute('cram', ['home', 'courses'])).toBe('courses')
    expect(pageForRoute('walkthrough', ['courses'])).toBe('courses')
    expect(pageForRoute('jobs', ['settings'])).toBe('')
  })
  it('draws a design: colours checked, readable writing picked for the fill', () => {
    expect(cleanColor('#ABC', 'x')).toBe('#aabbcc')
    expect(cleanColor('red', 'x')).toBe('x')
    expect(cleanColor('accent', 'x')).toBe('accent')
    expect(inkOn('#ffffff')).toBe('#111827')
    expect(inkOn('#111827')).toBe('#ffffff')
    const solid = designStyle(cleanDesign({ fill: 'solid', color: '#facc15' }), false)
    expect(solid.color).toBe('#111827')
    expect(solid.background).toBe('#facc15')
    const grad = designStyle(cleanDesign({ fill: 'gradient', color: '#f97316', color2: '#ec4899', angle: 90, radius: RADIUS_PILL }), true)
    expect(grad.background).toBe('linear-gradient(90deg, #f97316, #ec4899)')
    expect(grad.borderRadius).toBe(999)
    expect(grad.width).toBe(grad.height)
    expect(designStyle(cleanDesign({ fill: 'outline', border: 0 }), false).border).toBe('1px solid var(--accent)')
  })
})
