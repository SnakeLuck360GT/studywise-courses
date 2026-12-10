import {
  Star, Zap, BookOpen, Layers, StickyNote, Clock, Target, Flame, Trophy, CalendarDays, Brain, Link, House, GraduationCap, Pencil, CodeXml, Terminal, FlaskConical,
  Calculator, Globe, Music, Headphones, Coffee, Heart, Sparkles, Rocket, Timer, ListChecks, CircleCheck, Bookmark, Folder, Search, Bell, Gift, Crown, Gem, Sun, Moon,
  Leaf, Flag, Play, Mic, Camera, ChartColumn, Map, Puzzle, Smile, type LucideIcon
} from 'lucide-react'
import { COMMAND_BY_ID } from '@shared/keymap'
import { PAGE_BY_ID, SIZE_INFO, designStyle, type CustomButton, type TopBarIcon } from '@shared/topBar'
import { api } from '../lib/api'
import { runCommand } from '../lib/commands'
import { toast } from '../lib/store'
import { cx } from './ui'

export const TOP_BAR_ICON: Record<Exclude<TopBarIcon, 'none'>, LucideIcon> = {
  star: Star, bolt: Zap, book: BookOpen, cards: Layers, note: StickyNote, clock: Clock, target: Target, flame: Flame, trophy: Trophy, calendar: CalendarDays, brain: Brain, link: Link,
  home: House, graduation: GraduationCap, pencil: Pencil, code: CodeXml, terminal: Terminal, flask: FlaskConical, calculator: Calculator, globe: Globe, music: Music,
  headphones: Headphones, coffee: Coffee, heart: Heart, sparkles: Sparkles, rocket: Rocket, timer: Timer, list: ListChecks, check: CircleCheck, bookmark: Bookmark,
  folder: Folder, search: Search, bell: Bell, gift: Gift, crown: Crown, gem: Gem, sun: Sun, moon: Moon, leaf: Leaf, flag: Flag, play: Play, mic: Mic, camera: Camera,
  chart: ChartColumn, map: Map, puzzle: Puzzle, smile: Smile
}

/** What a button of your own does, in words: "Runs New Deck", "Opens example.com", "Goes to Tests". */
export function actionText(b: Pick<CustomButton, 'action'>): string {
  if (b.action.kind === 'link') {
    try {
      return `Opens ${new URL(b.action.url).host}`
    } catch {
      return 'Opens a link'
    }
  }
  if (b.action.kind === 'page') return `Goes to ${PAGE_BY_ID.get(b.action.page)?.label ?? 'a page'}`
  return `Runs ${COMMAND_BY_ID.get(b.action.command)?.label ?? b.action.command}`
}

export function runButton(b: Pick<CustomButton, 'action' | 'label'>): void {
  if (b.action.kind === 'link') {
    void api.app.openExternal({ url: b.action.url })
    return
  }
  const command = b.action.kind === 'page' ? PAGE_BY_ID.get(b.action.page)!.command : b.action.command
  if (!runCommand(command)) toast(`${COMMAND_BY_ID.get(command)?.label ?? 'That'} only works on its own page.`)
}

/** A button of your own, drawn to its design (in the top bar, or as a preview in Settings). */
export function CustomTopBarButton({ b, onClick, active, className }: { b: CustomButton; onClick?: () => void; /** It goes to the page you're on. */ active?: boolean; className?: string }) {
  const d = b.design
  const Icon = b.icon === 'none' ? null : TOP_BAR_ICON[b.icon]
  const size = SIZE_INFO[d.size].icon
  const mark = d.emoji ? (
    <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>
      {d.emoji}
    </span>
  ) : Icon ? (
    <Icon style={{ width: size, height: size }} aria-hidden="true" />
  ) : null
  const iconOnly = !b.label && !!mark
  return (
    <button
      type="button"
      onClick={onClick ?? (() => runButton(b))}
      title={b.label ? `${b.label}: ${actionText(b).toLowerCase()}` : actionText(b)}
      aria-label={b.label || actionText(b)}
      aria-current={active ? 'page' : undefined}
      data-custom-button
      className={cx('tb-btn no-drag inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap', `tb-hover-${d.hover}`, active && 'tb-active', className)}
      style={designStyle(d, iconOnly)}
    >
      {d.iconSide === 'left' && mark}
      {b.label && <span className="max-w-[12rem] truncate">{b.label}</span>}
      {d.iconSide === 'right' && mark}
      {!b.label && !mark && <span className="opacity-60">?</span>}
    </button>
  )
}
