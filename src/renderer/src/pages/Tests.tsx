import { useEffect, useState } from 'react'
import { ArrowRight, ClipboardCheck, CodeXml, FileText, Flame, GraduationCap, ListChecks, Play, Plus, RotateCcw } from 'lucide-react'
import type { CourseFull } from '@shared/course'
import { TopicMap } from '../components/TopicMap'
import { CODE_TESTS_SETTING, cleanCodeTests, codeSources, codeTestSummary, type CodeTestGo } from '@shared/codeTest'
import { api, errorText } from '../lib/api'
import { useStore } from '../lib/store'
import { IS_SITE } from '../lib/platform'
import { Shell, PageTitle } from '../components/Shell'
import { Button, Card, Empty, Select, cx } from '../components/ui'

// Every course's tests in one place: end-of-course tests, end-of-week tests,
// cram papers and coding tests, with how you did last time and best.

const pct = (x: { score: number; total: number } | null | undefined) => (x ? Math.round((x.score / Math.max(1, x.total)) * 100) : null)
const tone = (p: number | null) => (p === null ? 'text-muted' : p >= 70 ? 'text-good' : p >= 40 ? 'text-warn' : 'text-bad')

function Score({ last, best }: { last: number | null; best: number | null }) {
  if (last === null) return <span className="text-[0.82rem] text-muted">Not taken</span>
  return (
    <span className="flex items-baseline gap-2 text-[0.82rem] tabular">
      <span className={cx('font-semibold', tone(last))}>{last}%</span>
      {best !== null && best !== last && <span className="text-muted">best {best}%</span>}
    </span>
  )
}

function Row({ title, sub, last, best, action }: { title: string; sub?: string; last: number | null; best: number | null; action: { label: string; run: () => void; primary?: boolean } }) {
  return (
    <div className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{title}</div>
        {sub && <div className="truncate text-[0.8rem] text-muted">{sub}</div>}
      </div>
      <Score last={last} best={best} />
      <Button size="sm" variant={action.primary ? 'primary' : 'soft'} onClick={action.run}>
        {action.label}
      </Button>
    </div>
  )
}

/** The buttons under a section, with a line above them; nothing at all when there are none. */
function Footer({ children }: { children: React.ReactNode[] }) {
  const shown = children.filter(Boolean)
  return shown.length ? <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">{shown}</div> : null
}

function Section({ icon, title, count, children, footer }: { icon: React.ReactNode; title: string; count?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Card className="flex min-w-0 flex-col">
      <div className="mb-2 flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent">{icon}</span>
        <h3 className="font-semibold">{title}</h3>
        {count && <span className="text-[0.82rem] text-muted">{count}</span>}
      </div>
      <div className="flex-1">{children}</div>
      {footer}
    </Card>
  )
}

export function TestsPage({ courseId }: { courseId?: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [courses, setCourses] = useState<CourseFull[] | null>(null)
  const [codeGoes, setCodeGoes] = useState<Record<string, CodeTestGo[]>>({})
  const [error, setError] = useState<string | null>(null)
  const [pick, setPick] = useState(courseId ?? '')

  useEffect(() => {
    let live = true
    Promise.all([api.courses.list(), api.settings.all()])
      .then(async ([list, settings]) => {
        const full = await Promise.all(list.map((c) => api.courses.get({ id: c.id }).catch(() => null)))
        if (!live) return
        setCourses(full.filter((c): c is CourseFull => !!c))
        setCodeGoes(cleanCodeTests(settings[CODE_TESTS_SETTING]))
      })
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [version])

  if (error)
    return (
      <Shell>
        <Empty icon={<ClipboardCheck className="size-7" />} title="Couldn’t load your tests">
          <p>{error}</p>
        </Empty>
      </Shell>
    )
  if (!courses)
    return (
      <Shell wide>
        <div className="skeleton h-[60vh] w-full rounded-xl" />
      </Shell>
    )

  const shown = courses.filter((c) => !pick || c.id === pick)
  // Across what's shown: how much there is, how you did lately, and what's left to go over.
  const all = shown.map((c) => {
    const weekTests = c.weeks.filter((w) => w.test?.questions.length)
    const papers = c.cram?.papers ?? []
    const code = codeSources(c.weeks)
    return { c, weekTests, papers, code, goes: codeGoes[c.id] }
  })
  const latest = all.flatMap(({ c, weekTests, papers, goes }) => [
    ...c.tests.map((t) => t.last),
    ...weekTests.map((w) => w.test!.last),
    ...papers.map((p) => p.result),
    ...(goes?.length ? [goes.at(-1)!] : [])
  ]).filter((x): x is { score: number; total: number; at: string } => !!x)
  const avg = latest.length ? Math.round(latest.reduce((n, x) => n + x.score / Math.max(1, x.total), 0) / latest.length * 100) : null
  const thisWeek = latest.filter((x) => Date.now() - new Date(x.at).getTime() < 7 * 86_400_000).length
  const toRevise = all.reduce((n, { c }) => n + c.tests.reduce((m, t) => m + t.to_revise, 0), 0)
  const ready = all.reduce((n, { c, weekTests, papers, code }) => n + c.tests.length + weekTests.length + papers.length + (code.length ? 1 : 0), 0)

  return (
    <Shell wide>
      <PageTitle
        title="Tests"
        actions={
          courses.length > 1 && (
            <Select value={pick} onChange={(e) => setPick(e.target.value)} className="w-auto max-w-[18rem] min-w-[12rem]" aria-label="Course">
              <option value="">Every course</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )
        }
      >
        Every test for your courses in one place: end-of-course tests, week tests, cram papers and coding tests made from your walkthroughs.
      </PageTitle>

      {!courses.length ? (
        <Empty icon={<GraduationCap className="size-7" />} title="No courses yet">
          <p>Tests come from your courses. Add one first.</p>
          <Button className="mt-4" variant="primary" onClick={() => go({ name: 'courses' })}>
            Go to Courses
          </Button>
        </Empty>
      ) : (
        <>
          <section className="mb-10 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
            {[
              { label: 'Ready to take', value: String(ready), sub: 'tests and papers' },
              { label: 'Recent average', value: avg === null ? '—' : `${avg}%`, sub: latest.length ? `your latest go at ${latest.length}` : 'take one to see it' },
              { label: 'This week', value: String(thisWeek), sub: `test${thisWeek === 1 ? '' : 's'} taken` },
              { label: 'To revise', value: String(toRevise), sub: 'questions wrong or guessed' }
            ].map((x) => (
              <div key={x.label} className="min-w-0 border-t border-line pt-3">
                <div className="text-[0.8rem] text-muted">{x.label}</div>
                <div className="tabular text-[1.5rem] leading-tight font-semibold tracking-tight">{x.value}</div>
                <div className="truncate text-[0.8rem] text-muted">{x.sub}</div>
              </div>
            ))}
          </section>

          <div className="flex flex-col gap-12">
            {all.map(({ c, weekTests, papers, code, goes }) => {
              const codeSum = codeTestSummary(goes)
              const done = papers.filter((p) => p.result)
              const nextPaper = papers.find((p) => !p.result)
              return (
                <section key={c.id}>
                  <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <button className="text-left text-[1.1rem] font-semibold hover:text-accent" onClick={() => go({ name: 'course', id: c.id })}>
                      {c.name}
                    </button>
                    {c.module && c.module !== c.name && <span className="text-[0.88rem] text-muted">{c.module}</span>}
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Section
                      icon={<FileText className="size-4" />}
                      title="End-of-course tests"
                      count={c.tests.length ? String(c.tests.length) : undefined}
                      footer={
                        <Footer>
                          {[
                            !IS_SITE && (
                              <Button key="new" size="sm" variant="outline" onClick={() => go({ name: 'coursetest', courseId: c.id, tab: 'new' })}>
                                <Plus className="size-4" /> New test
                              </Button>
                            ),
                            c.tests.some((t) => t.to_revise) && (
                              <Button key="revise" size="sm" variant="ghost" onClick={() => go({ name: 'coursetest', courseId: c.id, tab: 'revise' })}>
                                <RotateCcw className="size-4" /> Revise mistakes
                              </Button>
                            )
                          ]}
                        </Footer>
                      }
                    >
                      {c.tests.length ? (
                        c.tests.slice(0, 5).map((t) => (
                          <Row
                            key={t.id}
                            title={t.name}
                            sub={[t.mcq && `${t.mcq} multiple choice`, t.essay && `${t.essay} essay${t.essay === 1 ? '' : 's'}`, `${t.marks} marks`].filter(Boolean).join(' · ')}
                            last={pct(t.last)}
                            best={pct(t.best)}
                            action={{ label: t.progress ? 'Carry on' : t.goes ? 'Again' : 'Take it', primary: !!t.progress, run: () => go({ name: 'coursetest', courseId: c.id, testId: t.id }) }}
                          />
                        ))
                      ) : (
                        <p className="py-2 text-[0.88rem] text-muted">None yet.{!IS_SITE && ' Make one from the whole course, in the style of your example questions.'}</p>
                      )}
                    </Section>

                    <Section icon={<ListChecks className="size-4" />} title="Week tests" count={weekTests.length ? String(weekTests.length) : undefined}>
                      {weekTests.length ? (
                        <div className="max-h-72 overflow-y-auto pr-1">
                          {weekTests.map((w) => (
                            <Row
                              key={w.id}
                              title={w.label}
                              sub={`${w.test!.questions.length} questions`}
                              last={pct(w.test!.last)}
                              best={pct(w.test!.best)}
                              action={{ label: w.test!.progress ? 'Carry on' : w.test!.last ? 'Again' : 'Take it', primary: !!w.test!.progress, run: () => go({ name: 'weektest', courseId: c.id, weekId: w.id }) }}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="py-2 text-[0.88rem] text-muted">None yet. Write one from a week’s page.</p>
                      )}
                    </Section>

                    <Section
                      icon={<Flame className="size-4" />}
                      title="Cram papers"
                      count={papers.length ? `${done.length} of ${papers.length} done` : undefined}
                      footer={
                        <Footer>
                          {[
                            nextPaper && (
                              <Button key="next" size="sm" variant="primary" onClick={() => go({ name: 'cram', courseId: c.id, paperId: nextPaper.id, view: 'take' })}>
                                <Play className="size-4" /> Next paper
                              </Button>
                            ),
                            <Button key="cram" size="sm" variant="outline" onClick={() => go({ name: 'cram', courseId: c.id })}>
                              Cram mode <ArrowRight className="size-4" />
                            </Button>
                          ]}
                        </Footer>
                      }
                    >
                      {papers.length ? (
                        [...papers]
                          .reverse()
                          .slice(0, 4)
                          .map((p) => (
                            <Row
                              key={p.id}
                              title={`${p.minutes}-minute paper`}
                              sub={`${p.questions.length} questions · ${new Date(p.written_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                              last={pct(p.result)}
                              best={null}
                              action={{ label: p.result ? 'Go over it' : 'Sit it', primary: !p.result, run: () => go({ name: 'cram', courseId: c.id, paperId: p.id, view: p.result ? 'review' : 'take' }) }}
                            />
                          ))
                      ) : (
                        <p className="py-2 text-[0.88rem] text-muted">No papers yet. Cram mode plans revision up to your exam and writes timed papers.</p>
                      )}
                    </Section>

                    <Section
                      icon={<CodeXml className="size-4" />}
                      title="Coding tests"
                      count={code.length ? `${code.length} questions to draw from` : undefined}
                      footer={
                        <Footer>
                          {[
                            code.length > 0 && (
                              <Button key="start" size="sm" variant="primary" onClick={() => go({ name: 'codetest', courseId: c.id })}>
                                <Play className="size-4" /> Start a coding test
                              </Button>
                            )
                          ]}
                        </Footer>
                      }
                    >
                      {code.length ? (
                        codeSum.last ? (
                          <div className="flex flex-col">
                            {(goes ?? [])
                              .slice(-4)
                              .reverse()
                              .map((g) => (
                                <div key={g.id} className="flex items-center gap-3 border-t border-line py-2.5 text-[0.88rem] first:border-t-0">
                                  <span className={cx('w-12 font-semibold tabular', tone(pct(g)))}>{pct(g)}%</span>
                                  <span className="text-muted tabular">
                                    {g.score} of {g.total} right{g.minutes ? ` · ${g.minutes} min` : ''}
                                  </span>
                                  <span className="ml-auto text-muted">{new Date(g.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                                </div>
                              ))}
                          </div>
                        ) : (
                          <p className="py-2 text-[0.88rem] text-muted">Questions from your walkthroughs against the clock, marked by running your code with the code add-ons.</p>
                        )
                      ) : (
                        <p className="py-2 text-[0.88rem] text-muted">{c.code_lang === null ? 'For coding courses: they come from coding walkthroughs.' : IS_SITE ? 'Coding walkthroughs are written in the Studywise app. Once one syncs here, test yourself on it.' : 'Write a coding walkthrough from a week’s page, then test yourself on it here.'}</p>
                      )}
                    </Section>
                  </div>
                  <details className="mt-4 rounded-xl border border-line bg-surface px-4 py-3">
                    <summary className="cursor-pointer text-[0.92rem] font-semibold">Topic map: what you know, topic by topic</summary>
                    <div className="mt-3">
                      <TopicMap courseId={c.id} />
                    </div>
                  </details>
                </section>
              )
            })}
          </div>
        </>
      )}
    </Shell>
  )
}
