// Marking worksheets as jobs (computer only). A go handed in here is marked
// straight away; one handed in on a phone or the website is marked when it
// syncs in.

import { getDb } from '../db'
import { startJob } from '../jobs'
import { isOffline } from '../offline'
import { deviceId, type SqlDb } from '../sync/engine'
import type { JobInfo } from '@shared/types'
import { getWorksheet, markSubmission, waitingSubmissions, writeWorksheet } from './worksheets'
import type { WorksheetSetup } from '@shared/worksheet'
import { getCourse } from './course'
import { queueCourseTests } from './market'

const thisDevice = () => deviceId(getDb() as unknown as SqlDb)

export function startWorksheet(courseId: string, setup: Partial<WorksheetSetup>, model?: string): JobInfo {
  const c = getCourse(courseId)
  return startJob('course_worksheet', `Worksheet: ${c.name}`, async (ctx) => {
    const r = await writeWorksheet(courseId, setup, ctx, thisDevice(), model)
    // Up on the marketplace with the course's tests (Settings → Marketplace).
    queueCourseTests(courseId)
    return r
  })
}

/** Goes being marked now, so a sync in the middle doesn't mark one twice. */
const marking = new Map<string, JobInfo>()

export function startMarking(submissionId: string, model?: string): JobInfo {
  const running = marking.get(submissionId)
  if (running) return running
  const sheet = getDb().prepare('SELECT worksheet_id FROM worksheet_submissions WHERE id = ?').get(submissionId) as { worksheet_id: string } | undefined
  if (!sheet) throw new Error('That go isn’t there any more.')
  const w = getWorksheet(sheet.worksheet_id)
  const job = startJob('course_worksheet_mark', `Marking: ${w.name}`, (ctx) => markSubmission(submissionId, ctx, model).finally(() => marking.delete(submissionId)))
  marking.set(submissionId, job)
  return job
}

/** Mark whatever has been handed in and arrived in full. Called after each sync, and at launch. */
export function markWaiting(): void {
  if (isOffline()) return
  try {
    for (const id of waitingSubmissions(thisDevice())) if (!marking.has(id)) startMarking(id)
  } catch (e) {
    console.error('[worksheets] marking what was handed in failed:', e)
  }
}
