// The top bar, all of it yours to change (Settings → General → Top bar): the
// page links in the middle (which show, in what order, and what they're
// called), the buttons on the right, buttons of your own in either place that
// run a command, open a page or a link, each designed how you like, and how the
// links look. Kept in settings, on this device.

export const TOP_BAR_SETTING = 'ui.topBar'

// ---------------------------------------------------------------------------
// The page links

export type PageId = 'home' | 'courses' | 'tests' | 'decks' | 'notes' | 'market' | 'tracker' | 'profile' | 'settings'

/** Every page a link can go to. `match`: the routes that light it up. */
export const PAGES: { id: PageId; label: string; command: string; match: string[] }[] = [
  { id: 'home', label: 'Home', command: 'go.home', match: ['home'] },
  { id: 'courses', label: 'Courses', command: 'go.courses', match: ['courses', 'course', 'week', 'topic', 'walkthrough', 'handout'] },
  { id: 'tests', label: 'Tests', command: 'go.tests', match: ['tests', 'weektest', 'coursetest', 'cram', 'codetest', 'worksheets', 'worksheet'] },
  { id: 'decks', label: 'Decks', command: 'go.decks', match: ['decks', 'deck', 'flashcards', 'learn'] },
  { id: 'notes', label: 'Notes', command: 'go.notes', match: ['notes'] },
  { id: 'market', label: 'Marketplace', command: 'go.market', match: ['market'] },
  { id: 'tracker', label: 'Tracker', command: 'go.tracker', match: ['tracker'] },
  { id: 'profile', label: 'Profile', command: 'go.profile', match: ['profile'] },
  { id: 'settings', label: 'Settings', command: 'go.settings', match: ['settings'] }
]
export const PAGE_BY_ID = new Map(PAGES.map((p) => [p.id, p]))
const DEFAULT_PAGES: PageId[] = ['home', 'courses', 'tests', 'decks', 'notes', 'market', 'settings']
const isPage = (v: unknown): v is PageId => PAGES.some((p) => p.id === v)

/** Which page link a route lights up ('' for none). Without its own link, a test lights up Courses. */
export function pageForRoute(route: string, shown: PageId[]): PageId | '' {
  const p = PAGES.find((x) => x.match.includes(route))
  if (!p) return ''
  if (shown.includes(p.id)) return p.id
  if (p.id === 'tests' && shown.includes('courses')) return 'courses'
  return ''
}

// ---------------------------------------------------------------------------
// The usual buttons on the right

export type BuiltInButton = 'offline' | 'usage' | 'profile' | 'search' | 'generate'

export const BUILT_IN_BUTTONS: { id: BuiltInButton; label: string; hint: string }[] = [
  { id: 'offline', label: 'Offline mode', hint: 'The wifi sign: study with no AI' },
  { id: 'usage', label: 'AI usage', hint: 'How much of your AI allowance is used' },
  { id: 'profile', label: 'Profile', hint: 'Your picture and level' },
  { id: 'search', label: 'Search', hint: 'Search and commands' },
  { id: 'generate', label: 'Generate', hint: 'Make flashcards with AI' }
]

// ---------------------------------------------------------------------------
// Buttons of your own

/** Icons a button of your own can have (drawn by the app); 'none' for no icon. */
export const TOP_BAR_ICONS = [
  'star', 'bolt', 'book', 'cards', 'note', 'clock', 'target', 'flame', 'trophy', 'calendar', 'brain', 'link',
  'home', 'graduation', 'pencil', 'code', 'terminal', 'flask', 'calculator', 'globe', 'music', 'headphones', 'coffee', 'heart',
  'sparkles', 'rocket', 'timer', 'list', 'check', 'bookmark', 'folder', 'search', 'bell', 'gift', 'crown', 'gem',
  'sun', 'moon', 'leaf', 'flag', 'play', 'mic', 'camera', 'chart', 'map', 'puzzle', 'smile', 'none'
] as const
export type TopBarIcon = (typeof TOP_BAR_ICONS)[number]

export type ButtonAction = { kind: 'command'; command: string } | { kind: 'link'; url: string } | { kind: 'page'; page: PageId }

export const FILLS = ['solid', 'soft', 'outline', 'ghost', 'gradient', 'glass'] as const
export type Fill = (typeof FILLS)[number]
export const FONTS = ['sans', 'rounded', 'serif', 'mono'] as const
export type Font = (typeof FONTS)[number]
export const SHADOWS = ['none', 'soft', 'lift', 'glow'] as const
export type Shadow = (typeof SHADOWS)[number]
export const HOVERS = ['brighten', 'lift', 'grow', 'glow', 'shine', 'none'] as const
export type Hover = (typeof HOVERS)[number]
export const SIZES = ['sm', 'md', 'lg'] as const
export type Size = (typeof SIZES)[number]

/** How a button of your own looks. Colours are #rrggbb, or 'accent' for your accent colour. */
export interface ButtonDesign {
  fill: Fill
  color: string
  /** The gradient's other end. */
  color2: string
  /** The gradient's direction, in degrees. */
  angle: number
  /** The writing and icon: 'auto' picks black or white to stand out on the fill. */
  text: string
  /** Corner rounding in px; RADIUS_PILL is fully round. */
  radius: number
  /** Border thickness in px (an outline button always has one). */
  border: number
  size: Size
  weight: 400 | 500 | 600 | 700
  font: Font
  uppercase: boolean
  /** Extra letter spacing, in hundredths of an em. */
  tracking: number
  shadow: Shadow
  hover: Hover
  iconSide: 'left' | 'right'
  /** An emoji in place of the icon ('' for the icon). */
  emoji: string
}
export const RADIUS_PILL = 99
export const MAX_EMOJI = 8

export interface CustomButton {
  id: string
  /** What it says; empty for just the icon. */
  label: string
  icon: TopBarIcon
  /** Kept for older versions: plain, or filled in your accent colour. The design is what's drawn. */
  style: 'plain' | 'accent'
  design: ButtonDesign
  action: ButtonAction
}

/** The design a button had before buttons could be designed. */
export const designFor = (style: 'plain' | 'accent'): ButtonDesign => ({
  fill: style === 'accent' ? 'solid' : 'outline',
  color: 'accent',
  color2: '#ec4899',
  angle: 135,
  text: 'auto',
  radius: 8,
  border: 1,
  size: 'md',
  weight: 500,
  font: 'sans',
  uppercase: false,
  tracking: 0,
  shadow: 'none',
  hover: 'brighten',
  iconSide: 'left',
  emoji: ''
})

/** Ready-made looks to start a design from. */
export const DESIGN_PRESETS: { name: string; design: Partial<ButtonDesign> }[] = [
  { name: 'Accent', design: { fill: 'solid', color: 'accent', radius: 8, shadow: 'none', hover: 'brighten' } },
  { name: 'Outline', design: { fill: 'outline', color: 'accent', radius: 8, hover: 'brighten' } },
  { name: 'Soft pill', design: { fill: 'soft', color: 'accent', radius: RADIUS_PILL, hover: 'grow' } },
  { name: 'Sunset', design: { fill: 'gradient', color: '#f97316', color2: '#ec4899', angle: 135, radius: RADIUS_PILL, shadow: 'soft', hover: 'lift', weight: 600 } },
  { name: 'Ocean', design: { fill: 'gradient', color: '#06b6d4', color2: '#3b82f6', angle: 120, radius: 10, shadow: 'soft', hover: 'shine', weight: 600 } },
  { name: 'Aurora', design: { fill: 'gradient', color: '#22c55e', color2: '#8b5cf6', angle: 100, radius: 12, shadow: 'glow', hover: 'glow', weight: 600 } },
  { name: 'Neon', design: { fill: 'outline', color: '#22d3ee', border: 2, radius: 6, shadow: 'glow', hover: 'glow', font: 'mono', uppercase: true, tracking: 8, weight: 600 } },
  { name: 'Glass', design: { fill: 'glass', color: '#ffffff', radius: 12, shadow: 'soft', hover: 'lift' } },
  { name: 'Ink', design: { fill: 'solid', color: '#111827', radius: 4, hover: 'lift', weight: 600, uppercase: true, tracking: 6 } },
  { name: 'Candy', design: { fill: 'solid', color: '#f472b6', radius: RADIUS_PILL, shadow: 'lift', hover: 'grow', font: 'rounded', weight: 700 } },
  { name: 'Paper', design: { fill: 'soft', color: '#a16207', radius: 2, font: 'serif', hover: 'lift', weight: 600 } },
  { name: 'Quiet', design: { fill: 'ghost', color: 'accent', radius: 8, hover: 'brighten' } }
]

export type TopBarItem = { kind: 'builtin'; id: BuiltInButton } | ({ kind: 'custom' } & CustomButton)
export type NavItem = { kind: 'page'; id: PageId; /** Your name for it ('' for the usual). */ label: string } | ({ kind: 'custom' } & CustomButton)

export const LINK_STYLES = ['goo', 'pill', 'underline', 'plain'] as const
export type LinkStyle = (typeof LINK_STYLES)[number]

export interface BarLook {
  /** How the page links show which page you're on. */
  linkStyle: LinkStyle
  /** The links in the middle of the bar, or beside the logo. */
  align: 'center' | 'left'
  /** "Studywise Courses" beside the logo (when there's room). */
  showName: boolean
}

export interface TopBar {
  /** The links in the middle, left to right. A page that isn't here has no link. */
  links: NavItem[]
  /** The buttons on the right, left to right. A usual button that isn't here is hidden. */
  items: TopBarItem[]
  look: BarLook
}

/** Your own buttons in the bar, both places together, at most. */
export const MAX_CUSTOM_BUTTONS = 12
export const MAX_BUTTON_LABEL = 24

export const defaultLook = (): BarLook => ({ linkStyle: 'goo', align: 'center', showName: true })
export const defaultLinks = (): NavItem[] => DEFAULT_PAGES.map((id) => ({ kind: 'page', id, label: '' }))
export const defaultTopBar = (): TopBar => ({ links: defaultLinks(), items: BUILT_IN_BUTTONS.map((b) => ({ kind: 'builtin', id: b.id })), look: defaultLook() })

const isBuiltIn = (v: unknown): v is BuiltInButton => BUILT_IN_BUTTONS.some((b) => b.id === v)
const isIcon = (v: unknown): v is TopBarIcon => (TOP_BAR_ICONS as readonly unknown[]).includes(v)
const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d)
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : d)

/** A colour a design may use: 'accent' or #rrggbb (#rgb is spelled out). */
export function cleanColor(v: unknown, d: string): string {
  if (v === 'accent') return v
  if (typeof v !== 'string') return d
  const s = v.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${[...s.slice(1)].map((c) => c + c).join('')}`
  return d
}

export function cleanDesign(v: unknown, style: 'plain' | 'accent' = 'plain'): ButtonDesign {
  const d = designFor(style)
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const text = r.text === 'auto' ? 'auto' : cleanColor(r.text, d.text)
  return {
    fill: oneOf(FILLS, r.fill, d.fill),
    color: cleanColor(r.color, d.color),
    color2: cleanColor(r.color2, d.color2),
    angle: num(r.angle, 0, 360, d.angle),
    text: text === 'accent' && oneOf(FILLS, r.fill, d.fill) === 'solid' ? 'auto' : text,
    radius: num(r.radius, 0, RADIUS_PILL, d.radius),
    border: num(r.border, 0, 4, d.border),
    size: oneOf(SIZES, r.size, d.size),
    weight: ([400, 500, 600, 700] as const).find((w) => w === r.weight) ?? d.weight,
    font: oneOf(FONTS, r.font, d.font),
    uppercase: r.uppercase === true,
    tracking: num(r.tracking, 0, 20, d.tracking),
    shadow: oneOf(SHADOWS, r.shadow, d.shadow),
    hover: oneOf(HOVERS, r.hover, d.hover),
    iconSide: r.iconSide === 'right' ? 'right' : 'left',
    emoji: typeof r.emoji === 'string' ? [...r.emoji.trim()].slice(0, MAX_EMOJI).join('') : ''
  }
}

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
  const a = v as Partial<{ kind: string; command: unknown; url: unknown; page: unknown }> | null
  if (a?.kind === 'command' && typeof a.command === 'string' && a.command && a.command.length <= 80) return { kind: 'command', command: a.command }
  if (a?.kind === 'page' && isPage(a.page)) return { kind: 'page', page: a.page }
  if (a?.kind === 'link') {
    const url = cleanUrl(a.url)
    return url ? { kind: 'link', url } : null
  }
  return null
}

function cleanCustom(it: Record<string, unknown>): CustomButton | null {
  if (typeof it.id !== 'string' || !it.id || it.id.length > 80) return null
  const action = cleanAction(it.action)
  if (!action) return null
  const style = it.style === 'accent' ? 'accent' : 'plain'
  return {
    id: it.id,
    label: typeof it.label === 'string' ? it.label.trim().slice(0, MAX_BUTTON_LABEL) : '',
    icon: isIcon(it.icon) ? it.icon : 'star',
    style,
    design: cleanDesign(it.design, style),
    action
  }
}

/** What's saved, made safe: unknown or repeated links and buttons dropped, your own checked. Nothing saved yet: the usual bar. */
export function cleanTopBar(v: unknown): TopBar {
  const r = (v && typeof v === 'object' ? v : {}) as { items?: unknown; links?: unknown; look?: unknown }
  const d = defaultTopBar()
  const seen = new Set<string>()
  let custom = 0
  const own = (it: Record<string, unknown>): CustomButton | null => {
    if (it.kind !== 'custom' || custom >= MAX_CUSTOM_BUTTONS) return null
    const b = cleanCustom(it)
    if (!b || seen.has(`c:${b.id}`)) return null
    seen.add(`c:${b.id}`)
    custom++
    return b
  }

  let links: NavItem[] = d.links
  if (Array.isArray(r.links)) {
    links = []
    for (const it of r.links as Record<string, unknown>[]) {
      if (!it || typeof it !== 'object') continue
      if (it.kind === 'page' && isPage(it.id) && !seen.has(`p:${it.id}`)) {
        seen.add(`p:${it.id}`)
        links.push({ kind: 'page', id: it.id, label: typeof it.label === 'string' ? it.label.trim().slice(0, MAX_BUTTON_LABEL) : '' })
      } else {
        const b = own(it)
        if (b) links.push({ kind: 'custom', ...b })
      }
    }
  }

  let items: TopBarItem[] = d.items
  if (Array.isArray(r.items)) {
    items = []
    for (const it of r.items as Record<string, unknown>[]) {
      if (!it || typeof it !== 'object') continue
      if (it.kind === 'builtin' && isBuiltIn(it.id) && !seen.has(`b:${it.id}`)) {
        seen.add(`b:${it.id}`)
        items.push({ kind: 'builtin', id: it.id })
      } else {
        const b = own(it)
        if (b) items.push({ kind: 'custom', ...b })
      }
    }
  }

  // Settings always has a link: it's where the bar is changed back.
  if (!links.some((x) => x.kind === 'page' && x.id === 'settings')) links = [...links, { kind: 'page', id: 'settings', label: '' }]

  const l = (r.look && typeof r.look === 'object' ? r.look : {}) as Record<string, unknown>
  const look: BarLook = { linkStyle: oneOf(LINK_STYLES, l.linkStyle, 'goo'), align: l.align === 'left' ? 'left' : 'center', showName: l.showName !== false }
  return { links, items, look }
}

/** The usual buttons not in the bar, to add back. */
export const hiddenBuiltIns = (bar: Pick<TopBar, 'items'>): BuiltInButton[] =>
  BUILT_IN_BUTTONS.map((b) => b.id).filter((id) => !bar.items.some((i) => i.kind === 'builtin' && i.id === id))

/** Links that can't be taken away: Settings, so there's always a way back to change the bar. */
export const keepsLink = (l: NavItem): boolean => l.kind === 'page' && l.id === 'settings'

/** Pages with no link, to add back. */
export const hiddenPages = (bar: Pick<TopBar, 'links'>): PageId[] => PAGES.map((p) => p.id).filter((id) => !bar.links.some((l) => l.kind === 'page' && l.id === id))

export const customCount = (bar: Pick<TopBar, 'links' | 'items'>): number => [...bar.links, ...bar.items].filter((i) => i.kind === 'custom').length

/** Moves the item at i by one place (-1 left, 1 right). */
export function moveItem<T>(list: T[], i: number, by: -1 | 1): T[] {
  return moveTo(list, i, i + by)
}

/** Moves the item at `from` to `to` (as dragged); the same list when it can't. */
export function moveTo<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}

/** What a page link says: your name for it, or the usual. */
export const pageLabel = (l: { id: PageId; label: string }): string => l.label || PAGE_BY_ID.get(l.id)!.label

// ---------------------------------------------------------------------------
// Drawing a design (pure, so the tests can check it)

const hexRgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
/** How bright a colour looks, 0 to 1. */
export function luminance(hex: string): number {
  const [r, g, b] = hexRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** Black or white, whichever reads better on the colour. */
export const inkOn = (hex: string): string => (luminance(hex) > 0.4 ? '#111827' : '#ffffff')
const css = (c: string) => (c === 'accent' ? 'var(--accent)' : c)
const mix = (c: string, pct: number, with_ = 'transparent') => `color-mix(in oklab, ${css(c)} ${pct}%, ${with_})`

export const SIZE_INFO: Record<Size, { h: number; px: number; font: number; icon: number }> = {
  sm: { h: 28, px: 9, font: 0.78, icon: 14 },
  md: { h: 32, px: 11, font: 0.85, icon: 16 },
  lg: { h: 38, px: 14, font: 0.95, icon: 18 }
}
const FONT_CSS: Record<Font, string> = {
  sans: 'inherit',
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif',
  serif: 'ui-serif, Georgia, "Times New Roman", serif',
  mono: 'var(--font-mono)'
}

/** The CSS for a design: inline style values, with --glow for the hover and shadow glow. */
export function designStyle(d: ButtonDesign, iconOnly: boolean): Record<string, string | number> {
  const s = SIZE_INFO[d.size]
  // Solid fills and gradients pick their own ink; 'auto' on the rest is the colour itself.
  const base = d.color === 'accent' ? null : d.color
  const autoInk =
    d.fill === 'solid' ? (base ? inkOn(base) : 'var(--accent-ink)') : d.fill === 'gradient' ? (base && luminance(base) > 0.5 ? '#111827' : '#ffffff') : d.fill === 'glass' ? 'var(--ink)' : css(d.color)
  const ink = d.text === 'auto' ? autoInk : css(d.text)
  const bg =
    d.fill === 'solid'
      ? css(d.color)
      : d.fill === 'soft'
        ? mix(d.color, 16)
        : d.fill === 'gradient'
          ? `linear-gradient(${d.angle}deg, ${css(d.color)}, ${css(d.color2)})`
          : d.fill === 'glass'
            ? mix(d.color, 14)
            : 'transparent'
  const borderW = d.fill === 'outline' ? Math.max(1, d.border) : d.fill === 'ghost' ? 0 : d.border
  const borderC = d.fill === 'outline' ? css(d.color) : d.fill === 'glass' ? mix(d.color, 35) : d.fill === 'solid' ? mix(d.color, 70, '#000') : mix(d.color, 40)
  const glow = d.fill === 'gradient' ? mix(d.color2, 55) : mix(d.color, 55)
  const shadow = d.shadow === 'soft' ? '0 1px 2px rgb(0 0 0 / 0.12), 0 2px 6px rgb(0 0 0 / 0.08)' : d.shadow === 'lift' ? '0 6px 16px -4px rgb(0 0 0 / 0.3)' : d.shadow === 'glow' ? `0 0 14px ${glow}` : 'none'
  return {
    height: s.h,
    ...(iconOnly ? { width: s.h, padding: 0 } : { paddingLeft: s.px, paddingRight: s.px }),
    borderRadius: d.radius >= RADIUS_PILL ? 999 : d.radius,
    background: bg,
    color: ink,
    border: borderW ? `${borderW}px solid ${borderC}` : '0',
    boxShadow: shadow,
    fontFamily: FONT_CSS[d.font],
    fontWeight: d.weight,
    fontSize: `${s.font}rem`,
    letterSpacing: d.tracking ? `${d.tracking / 100}em` : 'normal',
    textTransform: d.uppercase ? 'uppercase' : 'none',
    ...(d.fill === 'glass' ? { backdropFilter: 'blur(10px) saturate(1.4)' } : {}),
    '--glow': glow
  }
}
