import type { JobInfo } from '@shared/types'
import { useStore } from './store'

// A running job gets several updates a second (its progress, what Claude is
// writing). A page that subscribed to the whole job list re-rendered on every
// one of them, all of it. These hooks re-render only when what the page shows
// changes: a job starting or stopping. The progress itself is drawn by JobLive
// and JobBar, which follow their job on their own.

export const runningJob = (jobs: JobInfo[], kind: JobInfo['kind'], key: string, value: string) =>
  jobs.find((j) => j.kind === kind && j.status === 'running' && j.meta?.[key] === value)

/** What about a job a page can show, besides its progress. */
const shape = (j: JobInfo | undefined) => (j ? `${j.id}|${j.status}|${j.finishedAt ?? ''}|${JSON.stringify(j.meta ?? {})}` : '')

/** The first job `pick` finds, re-rendering only when it starts, stops, finishes or changes what it's for. */
export function useJobWhere(pick: (jobs: JobInfo[]) => JobInfo | undefined): JobInfo | null {
  const key = useStore((s) => shape(pick(s.jobs)))
  return key ? (pick(useStore.getState().jobs) ?? null) : null
}

/** One job by id (see useJobWhere). */
export const useJob = (id: string | null | undefined): JobInfo | null => useJobWhere((jobs) => (id ? jobs.find((j) => j.id === id) : undefined))

/** The running job of this kind for this course, week, topic... (see useJobWhere). */
export const useRunningJob = (kind: JobInfo['kind'], key: string, value: string): JobInfo | null => useJobWhere((jobs) => runningJob(jobs, kind, key, value))

/** How many jobs are running. */
export const useRunningCount = (): number => useStore((s) => s.jobs.reduce((n, j) => n + (j.status === 'running' ? 1 : 0), 0))

/** Whether any job `test` matches is running. */
export const useAnyRunning = (test: (j: JobInfo) => boolean): boolean => useStore((s) => s.jobs.some((j) => j.status === 'running' && test(j)))

/** A job as it is now, for what follows its progress (JobLive, JobBar): the one given when it's gone. */
export const useLiveJob = (job: JobInfo): JobInfo => useStore((s) => s.jobs.find((j) => j.id === job.id)) ?? job
