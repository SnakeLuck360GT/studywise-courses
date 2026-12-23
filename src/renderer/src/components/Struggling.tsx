import { CircleAlert } from 'lucide-react'
import { toast } from '../lib/store'
import { api, errorText } from '../lib/api'
import { cx } from './ui'

// The (!) mark: a week, or a topic in it, you're struggling with. A week and
// its topics are marked separately. It's yours alone, so it never goes in a
// shared or published week.

/** The (!) that marks something as one you're struggling with, and clears it. */
export function StruggleMark({ on, onChange, label, className }: { on: boolean; onChange: (v: boolean) => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? `You’re struggling with ${label}. Click to clear.` : `Mark ${label} as one you’re struggling with`}
      aria-label={`Struggling with ${label}`}
      onClick={(e) => (e.stopPropagation(), onChange(!on))}
      className={cx('grid size-8 shrink-0 place-items-center rounded-md transition-[color,background,transform] duration-200 active:scale-90', on ? 'bg-bad-soft text-bad' : 'text-muted/45 hover:bg-surface-2 hover:text-muted', className)}
    >
      <CircleAlert className="size-[18px]" strokeWidth={on ? 2.4 : 2} />
    </button>
  )
}

/** Mark a week (or clear it). False if it couldn't be saved. */
export const markWeekStruggling = (weekId: string, on: boolean): Promise<boolean> => saved(api.courses.setWeekTrack({ weekId, struggling: on }))

/** Mark a topic (or clear it). False if it couldn't be saved. */
export const markTopicStruggling = (topicId: string, on: boolean): Promise<boolean> => saved(api.courses.setTopicStruggling({ topicId, on }))

const saved = (p: Promise<unknown>): Promise<boolean> =>
  p.then(
    () => true,
    (e) => (toast(errorText(e), 'bad'), false)
  )
