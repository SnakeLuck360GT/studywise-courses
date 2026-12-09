import { Star, Zap, BookOpen, Layers, StickyNote, Clock, Target, Flame, Trophy, CalendarDays, Brain, Link, type LucideIcon } from 'lucide-react'
import { COMMAND_BY_ID } from '@shared/keymap'
import type { CustomButton, TopBarIcon } from '@shared/topBar'
import { api } from '../lib/api'
import { runCommand } from '../lib/commands'
import { toast } from '../lib/store'
import { cx } from './ui'

export const TOP_BAR_ICON: Record<TopBarIcon, LucideIcon> = {
  star: Star,
  bolt: Zap,
  book: BookOpen,
  cards: Layers,
  note: StickyNote,
  clock: Clock,
  target: Target,
  flame: Flame,
  trophy: Trophy,
  calendar: CalendarDays,
  brain: Brain,
  link: Link
}

/** What a button of your own does, in words: "Runs New Deck", "Opens example.com". */
export function actionText(b: Pick<CustomButton, 'action'>): string {
  if (b.action.kind === 'link') {
    try {
      return `Opens ${new URL(b.action.url).host}`
    } catch {
      return 'Opens a link'
    }
  }
  return `Runs ${COMMAND_BY_ID.get(b.action.command)?.label ?? b.action.command}`
}

export function runButton(b: Pick<CustomButton, 'action' | 'label'>): void {
  if (b.action.kind === 'link') {
    void api.app.openExternal({ url: b.action.url })
    return
  }
  if (!runCommand(b.action.command)) toast(`${COMMAND_BY_ID.get(b.action.command)?.label ?? 'That'} only works on its own page.`)
}

/** A button of your own in the top bar (or its preview in Settings). */
export function CustomTopBarButton({ b, onClick }: { b: CustomButton; onClick?: () => void }) {
  const Icon = TOP_BAR_ICON[b.icon]
  return (
    <button
      onClick={onClick ?? (() => runButton(b))}
      title={b.label ? `${b.label}: ${actionText(b).toLowerCase()}` : actionText(b)}
      aria-label={b.label || actionText(b)}
      className={cx(
        'no-drag inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg text-[0.85rem] font-medium transition-[filter,transform,color] duration-200 active:scale-[0.98]',
        b.label ? 'px-2.5' : 'w-8 justify-center',
        b.style === 'accent' ? 'bg-accent text-accent-ink hover:brightness-110' : 'border border-line bg-surface text-muted hover:text-ink'
      )}
    >
      <Icon className="size-4" />
      {b.label && <span className="hidden max-w-[10rem] truncate sm:inline">{b.label}</span>}
    </button>
  )
}
