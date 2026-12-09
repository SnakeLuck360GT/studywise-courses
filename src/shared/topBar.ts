// The buttons on the right of the top bar: which of the usual ones show, in
// what order, and buttons of your own that run a command or open a link.
// Kept in settings (Settings → General → Top bar).

export const TOP_BAR_SETTING = 'ui.topBar'

export type BuiltInButton = 'offline' | 'usage' | 'profile' | 'search' | 'generate'

export const BUILT_IN_BUTTONS: { id: BuiltInButton; label: string; hint: string }[] = [
  { id: 'offline', label: 'Offline mode', hint: 'The wifi sign: study with no AI' },
  { id: 'usage', label: 'AI usage', hint: 'How much of your AI allowance is used' },
  { id: 'profile', label: 'Profile', hint: 'Your picture and level' },
  { id: 'search', label: 'Search', hint: 'Search and commands' },
  { id: 'generate', label: 'Generate', hint: 'Make flashcards with AI' }
]

/** Icons a button of your own can have (drawn by the app). */
export const TOP_BAR_ICONS = ['star', 'bolt', 'book', 'cards', 'note', 'clock', 'target', 'flame', 'trophy', 'calendar', 'brain', 'link'] as const
export type TopBarIcon = (typeof TOP_BAR_ICONS)[number]

export type ButtonAction = { kind: 'command'; command: string } | { kind: 'link'; url: string }

export interface CustomButton {
  id: string
  /** What it says; empty for just the icon. */
  label: string
  icon: TopBarIcon
  /** Plain, or filled in your accent colour. */
  style: 'plain' | 'accent'
  action: ButtonAction
}

export type TopBarItem = { kind: 'builtin'; id: BuiltInButton } | ({ kind: 'custom' } & CustomButton)

export interface TopBar {
  /** Left to right. A usual button that isn't here is hidden. */
  items: TopBarItem[]
}

export const MAX_CUSTOM_BUTTONS = 8
export const MAX_BUTTON_LABEL = 24

export const defaultTopBar = (): TopBar => ({ items: BUILT_IN_BUTTONS.map((b) => ({ kind: 'builtin', id: b.id })) })

const isBuiltIn = (v: unknown): v is BuiltInButton => BUILT_IN_BUTTONS.some((b) => b.id === v)
const isIcon = (v: unknown): v is TopBarIcon => (TOP_BAR_ICONS as readonly unknown[]).includes(v)

/** A link a button may open: http or https only. */
export function cleanUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

function cleanAction(v: unknown): ButtonAction | null {
  const a = v as Partial<{ kind: string; command: unknown; url: unknown }> | null
  if (a?.kind === 'command' && typeof a.command === 'string' && a.command && a.command.length <= 80) return { kind: 'command', command: a.command }
  if (a?.kind === 'link') {
    const url = cleanUrl(a.url)
    return url ? { kind: 'link', url } : null
  }
  return null
}

/** What's saved, made safe: unknown or repeated buttons dropped, custom ones checked. Nothing saved yet: the usual buttons. */
export function cleanTopBar(v: unknown): TopBar {
  const raw = (v as { items?: unknown } | null)?.items
  if (!Array.isArray(raw)) return defaultTopBar()
  const seen = new Set<string>()
  const items: TopBarItem[] = []
  let custom = 0
  for (const it of raw as Record<string, unknown>[]) {
    if (!it || typeof it !== 'object') continue
    if (it.kind === 'builtin' && isBuiltIn(it.id) && !seen.has(it.id)) {
      seen.add(it.id)
      items.push({ kind: 'builtin', id: it.id })
    } else if (it.kind === 'custom' && typeof it.id === 'string' && it.id && !seen.has(it.id) && custom < MAX_CUSTOM_BUTTONS) {
      const action = cleanAction(it.action)
      if (!action) continue
      seen.add(it.id)
      custom++
      items.push({
        kind: 'custom',
        id: it.id,
        label: typeof it.label === 'string' ? it.label.trim().slice(0, MAX_BUTTON_LABEL) : '',
        icon: isIcon(it.icon) ? it.icon : 'star',
        style: it.style === 'accent' ? 'accent' : 'plain',
        action
      })
    }
  }
  return { items }
}

/** The usual buttons not in the bar, to add back. */
export const hiddenBuiltIns = (bar: TopBar): BuiltInButton[] =>
  BUILT_IN_BUTTONS.map((b) => b.id).filter((id) => !bar.items.some((i) => i.kind === 'builtin' && i.id === id))

/** Moves the item at i by one place (-1 left, 1 right). */
export function moveItem(bar: TopBar, i: number, by: -1 | 1): TopBar {
  const j = i + by
  if (i < 0 || j < 0 || i >= bar.items.length || j >= bar.items.length) return bar
  const items = [...bar.items]
  ;[items[i], items[j]] = [items[j], items[i]]
  return { items }
}
