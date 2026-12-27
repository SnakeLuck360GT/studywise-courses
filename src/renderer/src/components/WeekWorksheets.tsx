import { useEffect, useState } from 'react'
import { ChevronRight, PencilLine } from 'lucide-react'
import { weekWorksheetSetup, type WorksheetSummary } from '@shared/worksheet'
import type { JobInfo } from '@shared/types'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { IS_SITE } from '../lib/platform'
import { lastExamModel } from './ModelPick'
import { JobLive } from './JobLive'
import { Button, Dots } from './ui'

// A week's worksheets, on its page: written questions over every topic of the
// week, done on paper and marked from photos (see @shared/worksheet).

/** The worksheets made for just this week, newest first. */
export function useWeekWorksheets(courseId: string, weekId: string): WorksheetSummary[] {
  const version = useStore((s) => s.version)
  const [list, setList] = useState<WorksheetSummary[]>([])
  useEffect(() => {
    let live = true
    api.courses
      .worksheets({ courseId })
      .then((all) => live && setList(all.filter((w) => w.weekIds.length === 1 && w.weekIds[0] === weekId)))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [courseId, weekId, version])
  return list
}

export function AddWeekWorksheet({ courseId, weekId, topics, another }: { courseId: string; weekId: string; topics: number; another?: boolean }) {
  const [starting, setStarting] = useState(false)
  if (IS_SITE) return null
  const write = async () => {
    setStarting(true)
    try {
      await api.courses.writeWorksheet({ courseId, setup: weekWorksheetSetup(weekId, topics), model: lastExamModel('worksheet') })
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setStarting(false)
    }
  }
  return (
    <Button size={another ? 'sm' : 'md'} variant={another ? 'ghost' : 'outline'} loading={starting} onClick={() => void write()} title="Written questions on every topic of the week, to do on paper. Hand in photos of your working to get them marked.">
      <PencilLine className="size-4" /> {another ? 'Add another' : 'Add a worksheet'}
    </Button>
  )
}

/** Under the week's topics: the one being written, and the ones it has. Nothing before the first. */
export function WeekWorksheets({ courseId, weekId, topics, list, job }: { courseId: string; weekId: string; topics: number; list: WorksheetSummary[]; job: JobInfo | null }) {
  const go = useStore((s) => s.go)
  if (!list.length && !job) return null
  return (
    <section aria-label="Worksheets">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[1.1rem] font-semibold tracking-tight">Worksheets</h2>
        {!job && topics > 0 && <AddWeekWorksheet courseId={courseId} weekId={weekId} topics={topics} another />}
      </div>
      <div className="flex flex-col gap-2">
        {job && (
          <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
            <div className="flex items-center gap-2 font-semibold">
              <PencilLine className="size-4 text-accent" /> Writing the week’s worksheet <Dots />
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void api.jobs.cancel({ id: job.id })}>
                Cancel
              </Button>
            </div>
            <div className="mt-4">
              <JobLive job={job} />
            </div>
          </div>
        )}
        {list.map((w) => {
          const pct = w.last && Math.round((w.last.score / Math.max(1, w.last.total)) * 100)
          return (
            <button key={w.id} onClick={() => go({ name: 'worksheet', id: w.id })} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface px-5 py-3 text-left transition-colors hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]">
              <PencilLine className="size-5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{w.name}</span>
                <span className="block text-[0.86rem] text-muted">
                  {w.questions} questions · {w.marks} marks
                </span>
              </span>
              <span className="shrink-0 text-[0.88rem] text-muted tabular">{w.waiting ? 'Being marked' : pct !== null ? `${pct}%` : 'Not done yet'}</span>
              <ChevronRight className="size-4 shrink-0 text-muted" />
            </button>
          )
        })}
      </div>
    </section>
  )
}
