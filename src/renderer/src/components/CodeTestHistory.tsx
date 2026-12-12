import { useEffect, useState } from 'react'
import { History, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react'
import {
  CODE_TESTS_SETTING,
  CODE_TEST_LEVEL_INFO,
  attemptPct,
  cleanCodeTests,
  savedCodeTestSummary,
  unanswered,
  type CodeTestGo,
  type SavedCodeTest
} from '@shared/codeTest'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { askText, confirmDialog } from '../lib/dialogs'
import { Button, Modal, Pill, cx } from './ui'

// Every coding test Claude has written for a course, with each go at it, plus
// the older goes (questions from walkthroughs) kept with your settings.

/** What the coding test page does when it opens a test: carry on the go in progress, or start a fresh one. */
type How = 'resume' | 'fresh'
let pending: { testId: string; how: How; at: number } | null = null

/** Opens a coding test; with `how`, carries on (or starts a fresh go) straight away instead of showing its intro. */
export function openCodeTest(courseId: string, testId: string, how?: How): void {
  pending = how ? { testId, how, at: Date.now() } : null
  useStore.getState().go({ name: 'codetest', courseId, testId })
}

/** What the page was opened to do with this test, if anything (good for a few seconds after openCodeTest). */
export function pendingStart(testId: string): How | null {
  return pending && pending.testId === testId && Date.now() - pending.at < 5000 ? pending.how : null
}
export function clearPendingStart(): void {
  pending = null
}

export const fmtClock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
export const pctTone = (p: number | null) => (p === null ? 'text-muted' : p >= 70 ? 'text-good' : p >= 40 ? 'text-warn' : 'text-bad')

/** How far a go in progress is: "4 of 10 answered · 6:12 used". */
export function progressText(t: SavedCodeTest): string {
  const p = t.progress
  if (!p) return ''
  const answered = p.answers.filter((a, i) => t.questions[i] && !unanswered(t.questions[i].exercise, a)).length
  return `${answered} of ${t.questions.length} answered · ${fmtClock(p.used)} used`
}

/** A fresh go at a test: if there's one in progress, checks first, then throws it away. */
export async function sitFresh(t: SavedCodeTest): Promise<boolean> {
  if (t.progress) {
    const ok = await confirmDialog('Start this test again?', `You’re part way through it (${progressText(t)}). Starting again throws that go away.`, { confirmText: 'Start again', danger: true })
    if (!ok) return false
    await api.courses.saveCodeTestProgress({ testId: t.id, progress: null }).catch(() => {})
  }
  openCodeTest(t.course_id, t.id, 'fresh')
  return true
}

/** The popup: every coding test for a course, with every go at it, and the older goes. */
export function CodeTestHistory({ courseId, open, onClose }: { courseId: string; open: boolean; onClose: () => void }) {
  const version = useStore((s) => s.version)
  const go = useStore((s) => s.go)
  const [tests, setTests] = useState<SavedCodeTest[] | null>(null)
  const [older, setOlder] = useState<CodeTestGo[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    api.courses
      .codeTests({ courseId })
      .then((t) => {
        setTests(t)
        setError(null)
      })
      .catch((e) => setError(errorText(e)))
    api.settings
      .all()
      .then((s) => setOlder(cleanCodeTests(s[CODE_TESTS_SETTING])[courseId] ?? []))
      .catch(() => setOlder([]))
  }
  useEffect(() => {
    if (open) load()
  }, [open, courseId, version])

  const leave = (f: () => void) => {
    onClose()
    f()
  }
  const rename = async (t: SavedCodeTest) => {
    const name = await askText('Rename this test', { initial: t.name, confirmText: 'Rename' })
    if (!name?.trim()) return
    try {
      await api.courses.renameCodeTest({ testId: t.id, name: name.trim() })
      load()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const remove = async (t: SavedCodeTest) => {
    if (!(await confirmDialog(`Delete “${t.name}”?`, `Its questions and ${t.attempts.length ? `your ${t.attempts.length} go${t.attempts.length === 1 ? '' : 'es'} at it` : 'everything about it'} go too.`, { confirmText: 'Delete', danger: true }))) return
    try {
      await api.courses.deleteCodeTest({ testId: t.id })
      useStore.getState().bump()
      load()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }

  const goes = tests?.reduce((n, t) => n + t.attempts.length, 0) ?? 0
  return (
    <Modal open={open} onClose={onClose} wide title="Coding tests">
      {error ? (
        <p className="text-[0.9rem] text-bad">{error}</p>
      ) : !tests ? (
        <div className="skeleton h-40 w-full rounded-xl" />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-[0.88rem] text-muted">
            {tests.length ? `${tests.length} test${tests.length === 1 ? '' : 's'} · ${goes} go${goes === 1 ? '' : 'es'} in all. Click a score to see how that go was marked.` : 'No coding tests written yet.'}
          </p>
          {tests.map((t) => {
            const sum = savedCodeTestSummary(t)
            const last = sum.last ? attemptPct(sum.last) : null
            const best = sum.best ? attemptPct(sum.best) : null
            return (
              <div key={t.id} className="rounded-xl border border-line bg-surface px-4 py-3">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{t.name}</div>
                    <div className="text-[0.82rem] text-muted">
                      Written {fmtDate(t.written_at)} · {CODE_TEST_LEVEL_INFO[t.setup.difficulty].label} · {t.questions.length} question{t.questions.length === 1 ? '' : 's'} · {t.setup.minutes ? `${t.setup.minutes} min` : 'no time limit'} · {sum.goes} go{sum.goes === 1 ? '' : 'es'}
                    </div>
                  </div>
                  {last !== null && (
                    <div className="flex items-baseline gap-2 text-[0.85rem] tabular">
                      <span className="text-muted">last</span>
                      <span className={cx('font-semibold', pctTone(last))}>{last}%</span>
                      <span className="text-muted">best</span>
                      <span className={cx('font-semibold', pctTone(best))}>{best}%</span>
                    </div>
                  )}
                </div>
                {t.attempts.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[0.8rem] text-muted">Goes, oldest first:</span>
                    {t.attempts.map((a, i) => {
                      const p = attemptPct(a)
                      return (
                        <button
                          key={a.id}
                          onClick={() => leave(() => go({ name: 'codetest', courseId, testId: t.id, attemptId: a.id }))}
                          title={`Go ${i + 1}: ${a.score} of ${a.total} on ${new Date(a.at).toLocaleString()}. See the results.`}
                          className={cx('rounded-md border border-line px-2 py-0.5 text-[0.8rem] font-semibold tabular hover:border-accent/60', pctTone(p))}
                        >
                          {p}%<span className="ml-1 font-normal text-muted">{fmtDate(a.at)}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
                {t.progress && (
                  <div className="mt-2.5">
                    <Pill tone="accent">In progress · {progressText(t)}</Pill>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.progress && (
                    <Button size="sm" variant="primary" onClick={() => leave(() => openCodeTest(courseId, t.id, 'resume'))}>
                      <Play className="size-4" /> Carry on
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={t.progress ? 'soft' : 'primary'}
                    onClick={() =>
                      void sitFresh(t).then((ok) => {
                        if (ok) onClose()
                      })
                    }
                  >
                    {t.attempts.length ? <RotateCcw className="size-4" /> : <Play className="size-4" />} {t.attempts.length ? 'Sit it again' : 'Sit it'}
                  </Button>
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" onClick={() => void rename(t)}>
                    <Pencil className="size-4" /> Rename
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove(t)}>
                    <Trash2 className="size-4" /> Delete
                  </Button>
                </div>
              </div>
            )
          })}
          {older.length > 0 && (
            <div className="rounded-xl border border-dashed border-line px-4 py-3">
              <div className="mb-1 flex items-center gap-2 font-semibold">
                <History className="size-4 text-muted" /> Older goes
              </div>
              <p className="mb-2 text-[0.82rem] text-muted">From before Claude wrote coding tests, when they were made from your walkthroughs. Kept so your scores aren’t lost.</p>
              {[...older].reverse().map((g) => {
                const p = attemptPct(g)
                return (
                  <div key={g.id} className="flex items-center gap-3 border-t border-line py-2 text-[0.86rem] first:border-t-0">
                    <span className={cx('w-11 font-semibold tabular', pctTone(p))}>{p}%</span>
                    <span className="tabular text-muted">
                      {g.score} of {g.total} right{g.minutes ? ` · ${g.minutes} min` : ''} · took {fmtClock(g.seconds)}
                    </span>
                    <span className="ml-auto text-muted">{fmtDate(g.at)}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
