import { useEffect, useState } from 'react'
import { CalendarDays, Pencil } from 'lucide-react'
import { examPhase, type CourseSummary } from '@shared/course'
import { EXAM_COUNTDOWN_SETTING } from '@shared/deadlines'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { Button, Input, Modal, Toggle, cx } from './ui'

// Days to each exam: from each course's exam date (the one that also ramps
// its recall cards up). On Courses always, on Home when you turn it on.

export interface Exam {
  course: CourseSummary
  date: string
  days: number
  revising: boolean
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** Exams still to come, soonest first. */
export function upcomingExams(courses: CourseSummary[]): Exam[] {
  return courses
    .flatMap((c) => {
      const p = examPhase(c.exam_date)
      return p.phase === 'steady' || p.phase === 'revision' ? [{ course: c, date: c.exam_date!, days: p.days, revising: p.phase === 'revision' }] : []
    })
    .sort((a, b) => a.days - b.days || a.course.name.localeCompare(b.course.name))
}

/** Whether the countdown shows on Home (synced, so every device does the same). */
export function useExamCountdownOnHome(): [boolean, (on: boolean) => void] {
  const version = useStore((s) => s.version)
  const [on, setOn] = useState(false)
  useEffect(() => void api.settings.all().then((s) => setOn(s[EXAM_COUNTDOWN_SETTING] === true)), [version])
  const set = (v: boolean) => {
    setOn(v)
    void api.settings.set({ key: EXAM_COUNTDOWN_SETTING, value: v }).then(() => useStore.getState().bump())
  }
  return [on, set]
}

function Tile({ e, first }: { e: Exam; first: boolean }) {
  const go = useStore((s) => s.go)
  return (
    <button
      type="button"
      onClick={() => go({ name: 'course', id: e.course.id })}
      title={`Open ${e.course.name}`}
      className={cx(
        'flex w-56 shrink-0 snap-start flex-col gap-1 rounded-xl border px-4 py-3 text-left transition-colors',
        first ? 'border-accent/40 bg-accent-soft hover:bg-accent-soft/70' : 'border-line bg-surface hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]'
      )}
    >
      <span className="flex items-baseline gap-1.5">
        <span className={cx('tabular text-[2rem] leading-none font-semibold tracking-tight', e.days <= 7 ? 'text-bad' : e.revising ? 'text-warn' : first ? 'text-accent' : '')}>{e.days === 0 ? 'Today' : e.days}</span>
        {e.days > 0 && <span className="text-[0.9rem] text-muted">{e.days === 1 ? 'day' : 'days'}</span>}
      </span>
      <span className="truncate font-semibold">{e.course.name}</span>
      <span className="truncate text-[0.82rem] text-muted">
        {fmt(e.date)}
        {e.revising ? ' · revision time' : ''}
      </span>
    </button>
  )
}

/** Each course's exam date, set or cleared in one place. */
function ExamDates({ courses, onClose }: { courses: CourseSummary[]; onClose: () => void }) {
  const [dates, setDates] = useState<Record<string, string>>(() => Object.fromEntries(courses.map((c) => [c.id, c.exam_date ?? ''])))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      for (const c of courses) {
        const d = dates[c.id] || null
        if (d !== (c.exam_date ?? null)) await api.courses.setExamDate({ courseId: c.id, date: d })
      }
      useStore.getState().bump()
      onClose()
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Exam dates"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[0.9rem] text-muted">
        Each course’s exam. Besides the countdown, a date paces the course’s recall cards: steady until 6 weeks before, then ramping up so every card gets a last look before the exam.
      </p>
      <div className="flex flex-col gap-2.5">
        {courses.map((c) => (
          <label key={c.id} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
            <Input type="date" className="w-auto" value={dates[c.id]} onChange={(e) => setDates((d) => ({ ...d, [c.id]: e.target.value }))} />
            {dates[c.id] && (
              <Button size="sm" variant="ghost" onClick={() => setDates((d) => ({ ...d, [c.id]: '' }))} aria-label={`Clear ${c.name}’s exam date`}>
                Clear
              </Button>
            )}
          </label>
        ))}
      </div>
    </Modal>
  )
}

/**
 * The countdown. On Courses (`courses` given) it always shows, with its dates
 * to set and the switch for Home; on Home it shows only when switched on and
 * there's an exam to come.
 */
export function ExamCountdown({ courses: given, home = false }: { courses?: CourseSummary[] | null; home?: boolean }) {
  const version = useStore((s) => s.version)
  const [loaded, setLoaded] = useState<CourseSummary[] | null>(null)
  const [onHome, setOnHome] = useExamCountdownOnHome()
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (given === undefined) void api.courses.list().then(setLoaded, () => setLoaded([]))
  }, [version, given === undefined])
  const courses = given ?? loaded
  if (!courses?.length) return null
  const exams = upcomingExams(courses)
  if (home && (!onHome || !exams.length)) return null
  return (
    <section className={home ? 'mb-10' : 'mb-8'}>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-[1.05rem] font-semibold">
          <CalendarDays className="size-4 text-accent" /> Exam countdown
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {!home && <Toggle checked={onHome} onChange={setOnHome} label="Show on Home" />}
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            <Pencil className="size-3.5" /> {exams.length ? 'Exam dates' : 'Set exam dates'}
          </Button>
        </div>
      </div>
      {exams.length ? (
        <div className="flex snap-x gap-3 overflow-x-auto pb-2" role="group" aria-label="Exams, soonest first" tabIndex={0}>
          {exams.map((e, i) => (
            <Tile key={e.course.id} e={e} first={i === 0} />
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-line px-4 py-3 text-[0.9rem] text-muted">No exams coming up. Set each course’s exam date to count down to it.</p>
      )}
      {editing && <ExamDates courses={courses} onClose={() => setEditing(false)} />}
    </section>
  )
}
