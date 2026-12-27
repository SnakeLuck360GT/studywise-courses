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

/** A course's worksheets that are each for just one week, newest first. */
export function useCourseWeekWorksheets(courseId: string): WorksheetSummary[] {
  const version = useStore((s) => s.version)
  const [list, setList] = useState<WorksheetSummary[]>([])
  useEffect(() => {
    let live = true
    api.courses
      .worksheets({ courseId })
      .then((all) => live && setList(all.filter((w) => w.weekIds.length === 1)))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [courseId, version])
  return list
}

/** The ones made for just this week. */
export const useWeekWorksheets = (courseId: string, weekId: string): WorksheetSummary[] => useCourseWeekWorksheets(courseId).filter((w) => w.weekIds[0] === weekId)

/** How it went: its latest mark, or where it's got to. */
const worksheetState = (w: WorksheetSummary) => (w.waiting ? 'Being marked' : w.last ? `${Math.round((w.last.score / Math.max(1, w.last.total)) * 100)}%` : 'Not done yet')

/** Under a week in the course's list: its worksheets, each a click away. */
export function WeekRowWorksheets({ label, list, writing }: { label: string; list: WorksheetSummary[]; writing: boolean }) {
  const go = useStore((s) => s.go)
  if (!list.length && !writing) return null
  return (
    <ul aria-label={`${label} worksheets`} className="flex flex-wrap gap-2 pr-4 pb-3.5 pl-12 sm:pl-13">
      {writing && (
        <li className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft/50 px-2.5 py-1 text-[0.84rem] text-accent">
          <PencilLine className="size-3.5" /> Writing a worksheet <Dots />
        </li>
      )}
      {list.map((w) => (
        <li key={w.id} className="min-w-0 max-w-full">
          <button type="button" onClick={() => go({ name: 'worksheet', id: w.id })} className="flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[0.84rem] transition-colors hover:border-accent">
            <PencilLine className="size-3.5 shrink-0 text-accent" />
            <span className="truncate font-medium">{w.name}</span>
            <span className="shrink-0 text-muted tabular">{worksheetState(w)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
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
        {list.map((w) => (
          <button key={w.id} onClick={() => go({ name: 'worksheet', id: w.id })} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface px-5 py-3 text-left transition-colors hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]">
            <PencilLine className="size-5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{w.name}</span>
              <span className="block text-[0.86rem] text-muted">
                {w.questions} questions · {w.marks} marks
              </span>
            </span>
            <span className="shrink-0 text-[0.88rem] text-muted tabular">{worksheetState(w)}</span>
            <ChevronRight className="size-4 shrink-0 text-muted" />
          </button>
        ))}
      </div>
    </section>
  )
}
