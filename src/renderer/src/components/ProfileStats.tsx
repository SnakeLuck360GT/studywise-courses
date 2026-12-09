// The profile's Stats tab: headline numbers, the last 12 weeks (experience,
// cards reviewed or time studied), where your experience and coins came from,
// your pet collection, and when you reached each level.
//
// Charts follow the dataviz method: one series in the accent (validated
// against both surfaces), thin columns with 4px rounded tops on one baseline,
// hairline gridlines, selective labels, a hover/focus tooltip per column, and
// a table view of the same numbers.

import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Minus, Table2, BarChart3 } from 'lucide-react'
import { RARITIES, RARITY_INFO, SPECIES, type ProfileState, type ProfileStatsView } from '@shared/profile'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { Card, Segmented, Spinner, cx } from './ui'
import { PetArt } from './PetArt'
import { Coin, RarityPill } from './ProfileBits'

const n = (x: number) => x.toLocaleString()
const compact = (x: number) => (x >= 10_000 ? `${Math.round(x / 1000)}K` : x.toLocaleString())
const hours = (s: number) => {
  const m = Math.round(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export type Metric = 'xp' | 'reviews' | 'seconds'
const METRICS: { value: Metric; label: string; title: string; format: (v: number) => string; tick: (v: number) => string }[] = [
  { value: 'xp', label: 'Experience', title: 'Experience earned each week', format: (v) => `${n(v)} XP`, tick: compact },
  { value: 'reviews', label: 'Cards reviewed', title: 'Cards reviewed each week', format: (v) => `${n(v)} card${v === 1 ? '' : 's'}`, tick: compact },
  { value: 'seconds', label: 'Time studied', title: 'Time studied each week', format: hours, tick: (v) => (v === 0 ? '0' : `${+(v / 3600).toFixed(1)}h`) }
]

/** A clean top for the axis: 4 steps of 1, 2, 2.5 or 5 × a power of ten (time in whole half-hours). */
function niceMax(max: number, metric: Metric): number {
  if (max <= 0) return metric === 'seconds' ? 7200 : 4
  // Time goes up in whole hours (half hours when it's under 4 hours a week).
  const unit = metric === 'seconds' ? (max > 4 * 3600 ? 3600 : 1800) : 1
  const rough = max / 4 / unit
  const mag = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= rough) ?? 10) * mag
  return Math.max(1, Math.ceil(step)) * unit * 4
}

export function ProfileStatsTab({ st }: { st: ProfileState }) {
  const [stats, setStats] = useState<ProfileStatsView | null>(null)
  const version = useStore((s) => s.version)
  useEffect(() => void api.profile.stats().then(setStats).catch(() => {}), [version, st.xp, st.coins])
  if (!stats)
    return (
      <div className="grid place-items-center py-16">
        <Spinner className="size-6 text-muted" />
      </div>
    )
  const thisWeek = stats.weeks[stats.weeks.length - 1]
  const lastWeek = stats.weeks[stats.weeks.length - 2]
  const earned = Object.values(stats.coinsBySource).reduce((a, b) => a + b, 0)
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Total experience" value={`${n(st.xp)} XP`} sub={`Level ${st.level}`} />
        <Tile label="This week" value={`${n(thisWeek.xp)} XP`} delta={{ now: thisWeek.xp, then: lastWeek.xp }} />
        <Tile label="Best week" value={stats.bestWeek ? `${n(stats.bestWeek.xp)} XP` : '—'} sub={stats.bestWeek ? `week of ${shortDate(stats.bestWeek.start)}` : undefined} />
        <Tile
          label="Coins earned"
          value={
            <span className="flex items-center gap-1.5">
              <Coin /> {n(earned)}
            </span>
          }
          sub={`${n(stats.coinsSpent)} spent`}
        />
        <Tile label="Longest streak" value={`${st.stats.bestStreak} day${st.stats.bestStreak === 1 ? '' : 's'}`} sub={`${st.streak} now`} />
        <Tile label="Days active" value={n(stats.daysActive)} sub={stats.since ? `since ${shortDate(stats.since)}` : undefined} />
        <Tile label="Weekly wins" value={`${n(st.stats.weeklyWins)} 👑`} sub={st.stats.weeklyWins ? 'Weeks you topped the leaderboard' : 'Top a week’s leaderboard to win'} />
        <Tile label="Weeks shared" value={n(st.stats.shares)} sub={`added ${n(st.stats.downloads)} time${st.stats.downloads === 1 ? '' : 's'}`} />
      </div>

      <WeeklyChart weeks={stats.weeks} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold">Where your experience came from</h2>
          <p className="mb-4 text-[0.84rem] text-muted">All time</p>
          <Breakdown
            rows={[
              { label: 'Topics finished', value: stats.xpBySource.topic },
              { label: 'Weeks completed', value: stats.xpBySource.week },
              { label: 'Flashcard reviews and Learn', value: stats.xpBySource.deck },
              { label: 'Cards learnt or reviewed', value: stats.xpBySource.cards },
              { label: 'Tests and cram papers', value: stats.xpBySource.test },
              { label: 'Coding walkthroughs', value: stats.xpBySource.walk },
              { label: 'Weeks shared', value: stats.xpBySource.share }
            ]}
            format={(v) => `${n(v)} XP`}
          />
        </Card>
        <Card>
          <h2 className="font-semibold">Where your coins came from</h2>
          <p className="mb-4 text-[0.84rem] text-muted">
            All time · {n(stats.coinsSpent)} spent on {stats.eggsBought} egg{stats.eggsBought === 1 ? '' : 's'}
          </p>
          <Breakdown
            rows={[
              { label: 'Weeks completed', value: stats.coinsBySource.week },
              { label: 'Flashcard reviews and Learn', value: stats.coinsBySource.deck },
              { label: 'Cards rated', value: stats.coinsBySource.cards },
              { label: 'Mock tests', value: stats.coinsBySource.test },
              { label: 'Daily logins', value: stats.coinsBySource.login },
              { label: 'Levelling up', value: stats.coinsBySource.level },
              { label: 'Achievements', value: stats.coinsBySource.achievement },
              { label: 'Leaderboard wins', value: stats.coinsBySource.weekly },
              { label: 'Weeks shared', value: stats.coinsBySource.share },
              { label: 'People adding your weeks', value: stats.coinsBySource.download }
            ]}
            format={(v) => `${n(v)} coins`}
          />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <Collection st={st} />
        <Card>
          <h2 className="font-semibold">Levels</h2>
          <p className="mb-3 text-[0.84rem] text-muted">When you reached each one</p>
          {stats.levels.length ? (
            <ol className="flex max-h-[300px] flex-col overflow-y-auto">
              {stats.levels.map((l) => (
                <li key={l.level} className="flex items-center justify-between border-b border-line py-2 text-[0.9rem] last:border-0">
                  <span className="flex items-center gap-2.5">
                    <span className="tabular grid size-7 place-items-center rounded-full bg-accent-soft text-[0.78rem] font-bold text-accent">{l.level}</span>
                    Level {l.level}
                  </span>
                  <span className="text-[0.82rem] text-muted">{shortDate(l.at)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[0.9rem] text-muted">Level 2 is {n(100 - st.xp)} XP away.</p>
          )}
        </Card>
      </div>
    </div>
  )
}

/** A headline number: label, value, and a line under it (or a change on last week). */
export function Tile({ label, value, sub, delta }: { label: string; value: React.ReactNode; sub?: string; delta?: { now: number; then: number } }) {
  const diff = delta ? delta.now - delta.then : 0
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-[0.8rem] text-muted">{label}</div>
      <div className="tabular mt-1 text-[1.3rem] leading-tight font-semibold tracking-tight">{value}</div>
      {delta ? (
        <div className={cx('mt-1 flex items-center gap-1 text-[0.8rem] font-medium', diff > 0 ? 'text-good' : diff < 0 ? 'text-bad' : 'text-muted')}>
          {diff > 0 ? <ArrowUp className="size-3.5" /> : diff < 0 ? <ArrowDown className="size-3.5" /> : <Minus className="size-3.5" />}
          {diff === 0 ? 'Same as last week' : `${n(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than last week`}
        </div>
      ) : (
        sub && <div className="mt-1 text-[0.8rem] text-muted">{sub}</div>
      )}
    </div>
  )
}

/** The last 12 weeks as columns, one metric at a time, with a tooltip per column and a table view. `metrics` limits the choice (someone else's profile has no time studied). */
export function WeeklyChart({ weeks, metrics = ['xp', 'reviews', 'seconds'] }: { weeks: { week: string; start: string; xp: number; reviews: number; seconds?: number }[]; metrics?: Metric[] }) {
  const [metric, setMetric] = useState<Metric>(metrics[0])
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const shown = METRICS.filter((x) => metrics.includes(x.value))
  const m = METRICS.find((x) => x.value === metric)!
  const values = weeks.map((w) => w[metric] ?? 0)
  const top = niceMax(Math.max(...values), metric)
  const ticks = [0, 1, 2, 3, 4].map((i) => (top / 4) * i)
  const last = weeks.length - 1
  const best = values.indexOf(Math.max(...values))
  const labelled = new Set([last, ...(values[best] > 0 ? [best] : [])])
  const name = (i: number) => (i === last ? 'This week' : i === last - 1 ? 'Last week' : `Week of ${shortDate(weeks[i].start)}`)
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{m.title}</h2>
          <p className="text-[0.84rem] text-muted">Last 12 weeks, Monday to Sunday</p>
        </div>
        <div className="flex items-center gap-2">
          {shown.length > 1 && <Segmented value={metric} onChange={setMetric} options={shown.map((x) => ({ value: x.value, label: x.label }))} />}
          <button
            onClick={() => setTable((t) => !t)}
            title={table ? 'Show as a chart' : 'Show as a table'}
            aria-label={table ? 'Show as a chart' : 'Show as a table'}
            className="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            {table ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
          </button>
        </div>
      </div>
      {table ? (
        <table className="w-full text-[0.88rem]">
          <thead>
            <tr className="border-b border-line text-left text-[0.78rem] text-muted">
              <th className="py-1.5 font-medium">Week</th>
              <th className="py-1.5 text-right font-medium">Experience</th>
              <th className="py-1.5 text-right font-medium">Cards reviewed</th>
              {metrics.includes('seconds') && <th className="py-1.5 text-right font-medium">Time studied</th>}
            </tr>
          </thead>
          <tbody>
            {weeks.map((w, i) => (
              <tr key={w.week} className="border-b border-line last:border-0">
                <td className="py-1.5">{name(i)}</td>
                <td className="tabular py-1.5 text-right">{n(w.xp)} XP</td>
                <td className="tabular py-1.5 text-right">{n(w.reviews)}</td>
                {metrics.includes('seconds') && <td className="tabular py-1.5 text-right">{hours(w.seconds ?? 0)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="flex gap-2">
          {/* Y axis: clean ticks, in the muted text ink. */}
          <div className="relative h-48 w-10 shrink-0 text-right text-[0.72rem] text-muted">
            {ticks.map((t) => (
              <span key={t} className="tabular absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${(t / top) * 100}%` }}>
                {m.tick(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-48">
              {ticks.map((t) => (
                <span key={t} className={cx('absolute inset-x-0 h-px', t === 0 ? 'bg-[color-mix(in_oklab,var(--ink)_22%,transparent)]' : 'bg-line')} style={{ bottom: `${(t / top) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex items-end gap-0.5" onPointerLeave={() => setHover(null)}>
                {weeks.map((w, i) => {
                  const v = values[i]
                  const h = (v / top) * 100
                  return (
                    <button
                      key={w.week}
                      type="button"
                      onPointerEnter={() => setHover(i)}
                      onFocus={() => setHover(i)}
                      onBlur={() => setHover(null)}
                      aria-label={`${name(i)}: ${m.format(v)}`}
                      className="group relative flex h-full flex-1 items-end justify-center outline-none"
                    >
                      {labelled.has(i) && v > 0 && hover !== i && (
                        <span className="tabular pointer-events-none absolute text-[0.72rem] font-semibold text-ink" style={{ bottom: `calc(${h}% + 4px)` }}>
                          {metric === 'seconds' ? hours(v) : m.tick(v)}
                        </span>
                      )}
                      <span
                        className={cx('block w-full max-w-6 rounded-t-[4px] bg-accent transition-[height,filter] duration-500 ease-out-soft', hover === i && 'brightness-125', hover !== null && hover !== i && 'opacity-60')}
                        style={{ height: v > 0 ? `max(${h}%, 2px)` : 0 }}
                      />
                      {hover === i && (
                        <span className="pointer-events-none absolute z-10 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left whitespace-nowrap shadow-[0_8px_24px_-12px_rgba(0,0,0,0.35)]" style={{ bottom: `calc(${h}% + 8px)` }}>
                          <span className="tabular block text-[0.9rem] font-semibold text-ink">{m.format(v)}</span>
                          <span className="block text-[0.75rem] text-muted">{name(i)}</span>
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="mt-1.5 flex gap-0.5 text-[0.7rem] text-muted">
              {weeks.map((w, i) => (
                <span key={w.week} className={cx('flex-1 truncate text-center', i === last && 'font-semibold text-ink')}>
                  {i === last ? 'Now' : i % 2 === last % 2 ? shortDate(w.start) : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </Card>
  )
}

/** One bar per source, in the accent, longest first, with the value at its tip. */
function Breakdown({ rows, format }: { rows: { label: string; value: number }[]; format: (v: number) => string }) {
  const sorted = [...rows].sort((a, b) => b.value - a.value)
  const max = Math.max(1, ...sorted.map((r) => r.value))
  if (sorted.every((r) => r.value === 0)) return <p className="text-[0.9rem] text-muted">Nothing yet.</p>
  return (
    <ul className="flex flex-col gap-2.5">
      {sorted.map((r) => (
        <li key={r.label} className="grid grid-cols-[150px_1fr] items-center gap-3 text-[0.86rem]" title={`${r.label}: ${format(r.value)}`}>
          <span className="truncate text-muted">{r.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            {r.value > 0 && <span className="h-3 rounded-r-[4px] bg-accent" style={{ width: `${Math.max(1.5, (r.value / max) * 78)}%` }} />}
            <span className="tabular shrink-0 font-semibold">{format(r.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Every species, by rarity: the ones you've hatched in colour, the rest as silhouettes. */
function Collection({ st }: { st: ProfileState }) {
  const owned = new Map<string, number>()
  for (const p of st.pets) owned.set(p.species, (owned.get(p.species) ?? 0) + 1)
  const total = RARITIES.reduce((a, r) => a + SPECIES[r].length, 0)
  const found = RARITIES.reduce((a, r) => a + SPECIES[r].filter((s) => owned.has(s.id)).length, 0)
  return (
    <Card>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">Pet collection</h2>
        <span className="tabular text-[0.84rem] text-muted">
          {found} of {total} found
        </span>
      </div>
      <div className="flex flex-col gap-4">
        {RARITIES.map((r) => (
          <div key={r}>
            <div className="mb-2 flex items-center gap-2">
              <RarityPill rarity={r} />
              <span className="text-[0.78rem] text-muted">
                {SPECIES[r].filter((s) => owned.has(s.id)).length} / {SPECIES[r].length} · ×{RARITY_INFO[r].multiplier}
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2">
              {SPECIES[r].map((s) => {
                const have = owned.get(s.id) ?? 0
                return (
                  <div key={s.id} className={cx('flex flex-col items-center gap-1 rounded-lg p-2 text-center', have ? 'bg-surface-2' : 'bg-surface-2/50')} title={have ? `${s.name}${have > 1 ? ` ×${have}` : ''}` : 'Not found yet'}>
                    <PetArt species={s.id} size={44} rarity={have ? r : undefined} className={cx(!have && 'pet-unknown')} />
                    <span className={cx('text-[0.74rem] font-medium', have ? 'text-ink' : 'text-muted')}>{have ? `${s.name}${have > 1 ? ` ×${have}` : ''}` : '???'}</span>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        {/* Never listed: it only appears once you've hatched one. */}
        {SPECIES.mythical.some((sp) => owned.has(sp.id)) && (
          <div>
            <div className="mb-2 flex items-center gap-2">
              <RarityPill rarity="mythical" />
              <span className="text-[0.78rem] text-muted">×{RARITY_INFO.mythical.multiplier}</span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2">
              {SPECIES.mythical
                .filter((sp) => owned.has(sp.id))
                .map((sp) => (
                  <div key={sp.id} className="flex flex-col items-center gap-1 rounded-lg bg-surface-2 p-2 text-center" title={sp.name}>
                    <PetArt species={sp.id} size={44} rarity="mythical" className="pet-mythical" />
                    <span className="text-[0.74rem] font-medium text-ink">
                      {sp.name}
                      {(owned.get(sp.id) ?? 0) > 1 ? ` ×${owned.get(sp.id)}` : ''}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
