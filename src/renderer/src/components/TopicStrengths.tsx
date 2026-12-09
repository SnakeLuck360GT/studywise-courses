import { useState } from 'react'
import type { TopicScore } from '@shared/cram'
import { cx } from './ui'

const pct = (got: number, of: number) => Math.round((got / Math.max(1, of)) * 100)

/**
 * Your topics, weakest first, from your cram papers and your latest go at each
 * test: a bar and marks for each, the first dozen until you ask for the rest.
 * Nothing when nothing's been marked yet.
 */
export function TopicStrengths({ scores, title = 'Your topics, weakest first', note }: { scores: TopicScore[]; title?: string; note?: string }) {
  const [all, setAll] = useState(false)
  if (!scores.length) return null
  const shown = all ? scores : scores.slice(0, 12)
  const strong = scores.filter((t) => pct(t.got, t.of) >= 70).length
  const weak = scores.filter((t) => pct(t.got, t.of) < 40).length
  return (
    <section>
      <h2 className="mb-1 text-[1.05rem] font-semibold tracking-tight">{title}</h2>
      <p className="mb-3 text-[0.84rem] text-muted">
        {scores.length} topic{scores.length === 1 ? '' : 's'} marked · {weak} weak (under 40%) · {strong} strong (70% or more)
      </p>
      <ul className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
        {shown.map((t) => {
          const p = pct(t.got, t.of)
          return (
            <li key={t.topic} className="flex items-center gap-3 text-[0.92rem]">
              <span className="min-w-0 flex-1 truncate" title={t.topic}>
                {t.topic}
              </span>
              <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2">
                <span className={cx('block h-full rounded-full', p >= 70 ? 'bg-good' : p >= 40 ? 'bg-warn' : 'bg-bad')} style={{ width: `${p}%` }} />
              </span>
              <span className="w-24 text-right tabular text-muted">
                {Math.round(t.got * 10) / 10}/{t.of} · {p}%
              </span>
            </li>
          )
        })}
        {scores.length > 12 && (
          <li>
            <button className="mt-1 text-[0.86rem] font-medium text-accent hover:underline" onClick={() => setAll(!all)}>
              {all ? 'Show the weakest 12' : `Show all ${scores.length}`}
            </button>
          </li>
        )}
      </ul>
      {note && <p className="mt-2 text-[0.82rem] text-muted">{note}</p>}
    </section>
  )
}
