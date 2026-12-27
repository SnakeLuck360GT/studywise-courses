import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, Circle, Frown, Meh, Smile, type LucideIcon } from 'lucide-react'
import { COOKED_INFO, REVISE_DAYS, TARGETS, TARGET_SETTING, type Cooked, type CookedLevel, type CookedPick } from '@shared/cooked'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { Button, InfoTip, Input, Select, cx } from './ui'

// "How cooked am I": how many topics a day it takes to get the mark you want
// in an exam that's coming up, and today's ones to do (see @shared/cooked).

const ICON: Record<CookedLevel, LucideIcon> = { not: Smile, kinda: Meh, very: Frown }
const FILL = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' } as const
const INK = { good: 'text-good', warn: 'text-warn', bad: 'text-bad' } as const

const topics = (n: number) => `${n} topic${n === 1 ? '' : 's'}`
const daysLeft = (d: number) => (d === 0 ? 'Exam today' : d === 1 ? 'Exam tomorrow' : `${d} days to go`)

/** The meters for every exam coming up (or one course's), kept up to date; null while loading. */
function useCooked(courseId?: string): Cooked[] | null {
  const version = useStore((s) => s.version)
  const [list, setList] = useState<Cooked[] | null>(null)
  useEffect(() => {
    let live = true
    api.courses
      .cooked(courseId ? { courseId } : {})
      .then((l) => live && setList(l))
      .catch(() => live && setList([]))
    return () => {
      live = false
    }
  }, [courseId, version])
  return list
}

async function setTarget(courseId: string, target: number): Promise<void> {
  try {
    const all = (await api.settings.all())[TARGET_SETTING] as Record<string, number> | undefined
    await api.settings.set({ key: TARGET_SETTING, value: { ...all, [courseId]: target } })
    useStore.getState().bump()
  } catch (e) {
    toast(errorText(e), 'bad')
  }
}

function Today({ picks }: { picks: CookedPick[] }) {
  const go = useStore((s) => s.go)
  return (
    <ul className="flex flex-col">
      {picks.map((p) => (
        <li key={p.id}>
          <button
            type="button"
            onClick={() => go({ name: 'topic', id: p.id, ...(p.todo === 'practise' && p.canTest ? { test: true } : {}) })}
            className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-1 text-left text-[0.88rem] transition-colors hover:bg-surface-2"
          >
            {p.done ? <CheckCircle2 className="size-4 shrink-0 text-good" /> : <Circle className="size-4 shrink-0 text-muted" />}
            <span className={cx('min-w-0 flex-1 truncate', p.done && 'text-muted line-through')}>
              {p.title}
              {p.week && <span className="text-muted"> · {p.week}</span>}
            </span>
            <span className="text-[0.82rem] text-muted">{p.done ? 'Done' : p.todo === 'learn' ? 'Learn it' : 'Practise'}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** One exam on a line: how cooked, and the topics a day. Opened, today's topics and the mark you're after. */
function Meter({ m, title }: { m: Cooked; /** On Home: the course's name, and shut until you click it. */ title?: boolean }) {
  const go = useStore((s) => s.go)
  const [open, setOpen] = useState(!title)
  const info = COOKED_INFO[m.level]
  const Icon = ICON[m.level]
  const when = m.days === 0 ? 'today' : m.days === 1 ? 'tomorrow' : `${m.days} days`
  const pace = m.perDay ? `${topics(m.perDay)} ${(m.learnDays || m.days) > 1 ? 'a day' : 'today'}` : 'On track'
  const line = (
    <>
      <span className="flex min-w-0 flex-1 basis-40 items-baseline gap-2">
        {title && <span className="truncate font-medium">{m.name}</span>}
        <span className="shrink-0 text-[0.82rem] text-muted tabular">{title ? when : daysLeft(m.days)}</span>
      </span>
      <span className="flex w-32 shrink-0 items-center gap-1.5 text-[0.86rem]">
        <Icon className={cx('size-4 shrink-0', INK[info.tone])} />
        <span className="truncate">{info.label}</span>
      </span>
      <span
        role="meter"
        aria-label="How cooked you are"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={m.score}
        aria-valuetext={`${info.label}: ${pace}`}
        className="hidden h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-surface-2 sm:block"
      >
        <span className={cx('block h-full rounded-full transition-[width] duration-700 ease-out-soft', FILL[info.tone])} style={{ width: `${Math.max(3, m.score)}%` }} />
      </span>
      <span className="w-28 shrink-0 text-right text-[0.88rem] font-semibold tabular">{pace}</span>
    </>
  )
  return (
    <article aria-label={`How cooked: ${m.name}`}>
      {title ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/60">
          {line}
          <ChevronDown className={cx('hidden size-4 shrink-0 text-muted transition-transform sm:block', open && 'rotate-180')} />
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5">{line}</div>
      )}
      {open && (
        <div className="px-4 pb-3">
          {m.perDay > 0 && <Today picks={m.today.slice(0, 5)} />}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.82rem] text-muted">
            <span className="min-w-0 flex-1 basis-52">
              {m.perDay === 0
                ? `You’re already at about ${m.target}%. Do a timed paper to make sure it sticks.`
                : `${m.today.length > 5 ? `And ${m.today.length - 5} more today. ` : ''}${m.doneToday >= m.perDay ? 'All done for today. ' : ''}${m.left} of ${m.topics} topics left, about ${m.now}% ready. ${m.learnDays ? `${m.learnDays} day${m.learnDays === 1 ? '' : 's'} to learn them, then ${REVISE_DAYS} to revise.` : 'You’re into your revision days, so do these first.'}${m.outOfReach ? ` Even all of them might land just under ${m.target}%.` : ''}`}
            </span>
            {title && (
              <button type="button" className="font-medium text-accent hover:underline" onClick={() => go({ name: 'cram', courseId: m.courseId })}>
                Cram mode
              </button>
            )}
            <Select value={m.target} onChange={(e) => void setTarget(m.courseId, Number(e.target.value))} className="h-7 w-auto text-[0.82rem]" aria-label="The mark you’re aiming for">
              {TARGETS.map((t) => (
                <option key={t} value={t}>
                  Aim for {t}%
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
    </article>
  )
}

const About = () => (
  <InfoTip label="About the meter">
    A rough guide, not a prediction. Each topic counts for the mark you’d likely get on it: from your papers, tests and worksheets, or a guess from whether you’ve learnt it. It picks the fewest topics that would bring your average up to your target, weakest first, and shares them over the days left, keeping the last {REVISE_DAYS} before each exam for revising.
  </InfoTip>
)

/** Cram mode's meter for one course; with no exam date, a place to set it. */
export function CourseCooked({ courseId, examDate }: { courseId: string; examDate: string | null }) {
  const list = useCooked(courseId)
  const [date, setDate] = useState('')
  if (!list) return null
  const m = list[0]
  if (!m && examDate && examDate >= new Date().toLocaleDateString('en-CA')) return null
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
        How cooked am I? <About />
      </h2>
      {m ? (
        <div className="rounded-xl border border-line bg-surface">
          <Meter m={m} />
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line px-5 py-4 text-[0.92rem]"
          onSubmit={(e) => {
            e.preventDefault()
            if (!date) return
            api.courses
              .setExamDate({ courseId, date })
              .then(() => useStore.getState().bump())
              .catch((err) => toast(errorText(err), 'bad'))
          }}
        >
          <span className="min-w-0 flex-1 basis-60 text-muted">When’s the exam? Set the date to see how many topics a day it’ll take.</span>
          <Input type="date" className="w-auto" value={date} min={new Date().toLocaleDateString('en-CA')} onChange={(e) => setDate(e.target.value)} aria-label="Exam date" />
          <Button type="submit" variant="primary" disabled={!date}>
            Set exam date
          </Button>
        </form>
      )}
    </section>
  )
}

/** Home: every exam coming up, soonest first. Nothing without one. */
export function HomeCooked() {
  const list = useCooked()
  if (!list?.length) return null
  const perDay = list.reduce((n, m) => n + m.perDay, 0)
  return (
    <section className="mb-12">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-1.5 text-[1.05rem] font-semibold tracking-tight">
          How cooked am I? <About />
        </h2>
        {list.length > 1 && perDay > 0 && (
          <span className="text-[0.9rem] text-muted">
            <span className="font-semibold text-ink tabular">{topics(perDay)} a day</span> across {list.length} exams
          </span>
        )}
      </div>
      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {list.map((m) => (
          <Meter key={m.courseId} m={m} title />
        ))}
      </div>
    </section>
  )
}
