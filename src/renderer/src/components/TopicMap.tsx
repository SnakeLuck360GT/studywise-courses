import { useEffect, useState } from 'react'
import { TOPIC_STATE_INFO, type TopicMapData as Map, type TopicState } from '@shared/mastery'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { InfoTip, cx } from './ui'

const ORDER: TopicState[] = ['shaky', 'learning', 'untested', 'solid']
const TONE: Record<TopicState, { dot: string; bar: string; text: string }> = {
  untested: { dot: 'bg-surface-2 border border-line', bar: 'bg-line', text: 'text-muted' },
  shaky: { dot: 'bg-bad', bar: 'bg-bad', text: 'text-bad' },
  learning: { dot: 'bg-warn', bar: 'bg-warn', text: 'text-warn' },
  solid: { dot: 'bg-good', bar: 'bg-good', text: 'text-good' }
}

/** The topic map's data for a course, kept up to date. */
export function useTopicMap(courseId: string | null | undefined): Map | null {
  const version = useStore((s) => s.version)
  const [map, setMap] = useState<Map | null>(null)
  useEffect(() => {
    if (!courseId) return setMap(null)
    let live = true
    api.courses
      .topicMap({ courseId })
      .then((m) => live && setMap(m))
      .catch(() => live && setMap(null))
    return () => {
      live = false
    }
  }, [courseId, version])
  return map
}

/**
 * Every topic in the course, by how well you know it: not tested, shaky,
 * learning or solid, from all your cram papers, tests and coding tests.
 */
export function TopicMap({ courseId, map: given, note }: { courseId: string; map?: Map | null; note?: string }) {
  const fetched = useTopicMap(given === undefined ? courseId : null)
  const map = given === undefined ? fetched : given
  const [open, setOpen] = useState<TopicState | 'all'>('all')
  if (!map?.topics.length) return null
  const count = (s: TopicState) => map.topics.filter((t) => t.state === s).length
  const shown = map.topics
    .filter((t) => open === 'all' || t.state === open)
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.mean - b.mean)
  return (
    <section aria-label="Topic map">
      <h2 className="mb-1 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
        Your topic map
        <InfoTip label="About the topic map">{note ?? 'From every cram paper, test and coding test on this course. Recent answers count most, and a right guess only counts half.'}</InfoTip>
      </h2>
      {map.due > 0 ? <p className="mb-3 text-[0.84rem] text-muted">{map.due} earlier question{map.due === 1 ? ' is' : 's are'} due to come back.</p> : <div className="mb-3" />}
      <div className="mb-3 flex flex-wrap gap-2" role="tablist">
        <button
          role="tab"
          aria-selected={open === 'all'}
          onClick={() => setOpen('all')}
          className={cx('rounded-full border px-3 py-1 text-[0.85rem] font-medium', open === 'all' ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
        >
          All · {map.topics.length}
        </button>
        {ORDER.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={open === s}
            title={TOPIC_STATE_INFO[s].about}
            onClick={() => setOpen(open === s ? 'all' : s)}
            disabled={!count(s)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[0.85rem] font-medium disabled:opacity-40',
              open === s ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink'
            )}
          >
            <span className={cx('size-2 rounded-full', TONE[s].dot)} />
            {TOPIC_STATE_INFO[s].label} · {count(s)}
          </button>
        ))}
      </div>
      <ul className="flex max-h-[26rem] flex-col gap-1.5 overflow-y-auto rounded-xl border border-line bg-surface p-4">
        {shown.map((t) => (
          <li key={t.topic} className="flex items-center gap-3 text-[0.92rem]">
            <span className={cx('size-2 shrink-0 rounded-full', TONE[t.state].dot)} />
            <span className="min-w-0 flex-1 truncate" title={`${t.topic}${t.week ? ` · ${t.week}` : ''}`}>
              {t.topic}
              {t.week && <span className="text-muted"> · {t.week}</span>}
            </span>
            {t.state === 'untested' ? (
              <span className="text-[0.82rem] text-muted">Not tested</span>
            ) : (
              <>
                <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-2 max-sm:hidden">
                  <span className={cx('block h-full rounded-full', TONE[t.state].bar)} style={{ width: `${Math.round(t.mean * 100)}%` }} />
                </span>
                <span className={cx('min-w-[7rem] text-right text-[0.82rem] font-medium whitespace-nowrap', TONE[t.state].text)} title={`${t.questions} question${t.questions === 1 ? '' : 's'} marked${t.stale ? ', none lately' : ''}`}>
                  {TOPIC_STATE_INFO[t.state].label} · {Math.round(t.mean * 100)}%
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
