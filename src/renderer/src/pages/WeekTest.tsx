import { useEffect, useState } from 'react'
import { XCircle } from 'lucide-react'
import type { CourseFull } from '@shared/course'
import { weekTestId, type SavedCourseTest } from '@shared/courseTests'
import { useStore } from '../lib/store'
import { api, errorText } from '../lib/api'
import { Shell } from '../components/Shell'
import { Button } from '../components/ui'
import { AttemptReview, TestRunner } from './CourseTest'

type View = { kind: 'take' } | { kind: 'review'; attemptId: string; fresh: boolean }

/**
 * A week's end-of-week test, taken like an end-of-course test: your place is
 * saved as you answer, you can say you guessed (G), every go is kept to go
 * over, and what you got wrong or guessed goes on the course's list to revise.
 * With attemptId, goes over that go.
 */
export function WeekTestPage({ courseId, weekId, attemptId }: { courseId: string; weekId: string; attemptId?: string }) {
  const go = useStore((s) => s.go)
  const [c, setC] = useState<CourseFull | null>(null)
  const [test, setTest] = useState<SavedCourseTest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>(attemptId ? { kind: 'review', attemptId, fresh: false } : { kind: 'take' })
  // Bumped to take it again: a fresh runner.
  const [run, setRun] = useState(0)

  useEffect(() => {
    Promise.all([api.courses.get({ id: courseId }), api.courses.courseTest({ testId: weekTestId(weekId) })])
      .then(([course, t]) => {
        setC(course)
        setTest(t)
      })
      .catch((e) => setError(`${errorText(e)} Write one from the week page.`))
  }, [courseId, weekId])

  const toWeek = () => go({ name: 'week', courseId, weekId })

  if (error)
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <XCircle className="size-10 text-bad" />
          <p className="text-muted">{error}</p>
          <Button onClick={toWeek}>Back to the week</Button>
        </div>
      </div>
    )
  if (!c || !test) return null

  if (view.kind === 'review') {
    const a = test.attempts.find((x) => x.id === view.attemptId)
    if (a)
      return (
        <Shell>
          <AttemptReview
            c={c}
            test={test}
            attempt={a}
            fresh={view.fresh}
            onAgain={() => {
              setView({ kind: 'take' })
              setRun((r) => r + 1)
            }}
            onBack={toWeek}
            backLabel="Back to the week"
            onRevise={() => go({ name: 'coursetest', courseId, tab: 'revise', testId: test.id })}
            onChanged={setTest}
          />
        </Shell>
      )
  }

  return (
    <TestRunner
      key={run}
      c={c}
      test={test}
      onLeave={toWeek}
      onSaved={setTest}
      onDone={(saved) => {
        setTest(saved)
        const last = saved.attempts.at(-1)
        if (last) setView({ kind: 'review', attemptId: last.id, fresh: true })
        else toWeek()
      }}
    />
  )
}
