import { useEffect, useState } from 'react'
import { PencilLine } from 'lucide-react'
import { TOPIC_WORKSHEET_COUNT, cleanWorksheetSetup, type WorksheetSummary } from '@shared/worksheet'
import type { JobInfo } from '@shared/types'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { IS_SITE } from '../lib/platform'
import { lastExamModel } from './ModelPick'
import { Button } from './ui'

// A topic's own worksheet, on its row in the week, next to its quick review:
// a few written questions on just that topic (see @shared/worksheet).

/** A course's worksheets made for single topics, by topic, newest first. */
export function useTopicWorksheets(courseId: string): Map<string, WorksheetSummary[]> {
  const version = useStore((s) => s.version)
  const [by, setBy] = useState<Map<string, WorksheetSummary[]>>(new Map())
  useEffect(() => {
    let live = true
    api.courses
      .worksheets({ courseId })
      .then((list) => {
        if (!live) return
        const m = new Map<string, WorksheetSummary[]>()
        for (const w of list) for (const t of w.topicIds) m.set(t, [...(m.get(t) ?? []), w])
        setBy(m)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [courseId, version])
  return by
}

export async function writeTopicWorksheet(courseId: string, topicId: string): Promise<void> {
  try {
    await api.courses.writeWorksheet({ courseId, setup: cleanWorksheetSetup({ topicIds: [topicId], count: TOPIC_WORKSHEET_COUNT, style: 'mix' }), model: lastExamModel('worksheet') })
  } catch (e) {
    toast(errorText(e), 'bad')
  }
}

/** Add one, or open the latest (another is in the topic's menu). */
export function TopicWorksheetButton({ courseId, topicId, sheets, job }: { courseId: string; topicId: string; sheets: WorksheetSummary[]; job: JobInfo | null }) {
  const go = useStore((s) => s.go)
  const [starting, setStarting] = useState(false)
  const latest = sheets[0]
  if (job) return null
  if (latest)
    return (
      <Button size="sm" variant="ghost" onClick={() => go({ name: 'worksheet', id: latest.id })} title={latest.name}>
        <PencilLine className="size-3.5" /> Worksheet
        {latest.waiting ? ' · being marked' : latest.last ? ` · ${Math.round((latest.last.score / Math.max(1, latest.last.total)) * 100)}%` : ''}
      </Button>
    )
  if (IS_SITE) return null
  return (
    <Button size="sm" variant="ghost" loading={starting} onClick={() => (setStarting(true), void writeTopicWorksheet(courseId, topicId).finally(() => setStarting(false)))} title={`${TOPIC_WORKSHEET_COUNT} written questions on this topic to do on paper, marked from photos of your working.`}>
      <PencilLine className="size-3.5" /> Add a worksheet
    </Button>
  )
}
