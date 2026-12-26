import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, ClipboardCheck, CodeXml, FileText, Flame, GraduationCap, History, ListChecks, PencilLine, Play, Plus, RotateCcw } from 'lucide-react'
import type { CourseFull } from '@shared/course'
import { TopicMap } from '../components/TopicMap'
import { CODE_TESTS_SETTING, CODE_TEST_LEVEL_INFO, cleanCodeTests, codeTestSummary, savedCodeTestSummary, type CodeTestGo, type SavedCodeTest } from '@shared/codeTest'
import { api, errorText } from '../lib/api'
import { useStore } from '../lib/store'
import { IS_MOBILE, IS_SITE } from '../lib/platform'
import { Shell, PageTitle } from '../components/Shell'
import type { WorksheetSummary } from '@shared/worksheet'
import { CodeTestHistory, openCodeTest } from '../components/CodeTestHistory'
import { Button, Card, Empty, Pill, cx } from '../components/ui'

// Every course's tests, laid out like Courses: a card per module, and opening
// one shows its end-of-course tests, week tests, cram papers and coding tests
// (with how you did last time and best) and its topic map.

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
  const [codeTests, setCodeTests] = useState<Record<string, SavedCodeTest[]>>({})
  const [sheets, setSheets] = useState<Record<string, WorksheetSummary[]>>({})
  const [history, setHistory] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([api.courses.list(), api.settings.all()])
      .then(async ([list, settings]) => {
        const full = await Promise.all(list.map((c) => api.courses.get({ id: c.id }).catch(() => null)))
        const code = await Promise.all(list.map((c) => api.courses.codeTests({ courseId: c.id }).catch((): SavedCodeTest[] => [])))
        const papers = await Promise.all(list.map((c) => api.courses.worksheets({ courseId: c.id }).catch((): WorksheetSummary[] => [])))
        if (!live) return
        setSheets(Object.fromEntries(list.map((c, i) => [c.id, papers[i]])))
        setCourses(full.filter((c): c is CourseFull => !!c))
        setCodeGoes(cleanCodeTests(settings[CODE_TESTS_SETTING]))
        setCodeTests(Object.fromEntries(list.map((c, i) => [c.id, code[i]])))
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

  // Each course's tests: end-of-course, its weeks', cram papers and coding tests.
  const all = courses.map((c) => {
    const weekTests = c.weeks.filter((w) => w.test?.questions.length)
    const papers = c.cram?.papers ?? []
    const code = codeTests[c.id] ?? []
    return { c, weekTests, papers, code, goes: codeGoes[c.id] }
  })
  type Entry = (typeof all)[number]
  const latestOf = ({ c, weekTests, papers, code, goes }: Entry) =>
    [
      ...c.tests.map((t) => t.last),
      ...weekTests.map((w) => w.test!.last),
      ...papers.map((p) => p.result),
      ...code.map((t) => t.attempts.at(-1)),
      ...(goes?.length ? [goes.at(-1)!] : [])
    ].filter((x): x is { score: number; total: number; at: string } => !!x)
  const readyOf = ({ c, weekTests, papers, code }: Entry) => c.tests.length + weekTests.length + papers.length + code.length
  const reviseOf = ({ c }: Entry) => c.tests.reduce((m, t) => m + t.to_revise, 0)
  /** Goes part way through, to carry on. */
  const partOf = ({ c, weekTests, code }: Entry) => c.tests.filter((t) => t.progress).length + weekTests.filter((w) => w.test!.progress).length + code.filter((t) => t.progress).length
  const average = (xs: { score: number; total: number }[]) => (xs.length ? Math.round((xs.reduce((n, x) => n + x.score / Math.max(1, x.total), 0) / xs.length) * 100) : null)

  // One module open (from its card, or a course's Tests button), or every module as cards.
  const open = courseId ? all.find((x) => x.c.id === courseId) : undefined
  const shown = open ? [open] : all
  const latest = shown.flatMap(latestOf)
  const avg = average(latest)
  const thisWeek = latest.filter((x) => Date.now() - new Date(x.at).getTime() < 7 * 86_400_000).length
  const toRevise = shown.reduce((n, x) => n + reviseOf(x), 0)
  const ready = shown.reduce((n, x) => n + readyOf(x), 0)

  const stats = (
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
  )

  if (courseId && !open)
    return (
      <Shell>
        <Empty icon={<ClipboardCheck className="size-7" />} title="That course isn’t here any more">
          <Button className="mt-4" onClick={() => go({ name: 'tests' })}>
            <ArrowLeft className="size-4" /> All modules
          </Button>
        </Empty>
      </Shell>
    )

  if (open) {
    const { c, weekTests, papers, code, goes } = open
    const codeSum = codeTestSummary(goes)
    const done = papers.filter((p) => p.result)
    const nextPaper = papers.find((p) => !p.result)
    return (
      <Shell wide>
        <PageTitle
          eyebrow={
            <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => go({ name: 'tests' })}>
              <ArrowLeft className="size-3.5" /> Tests
            </button>
          }
          title={c.name}
          actions={
            <Button onClick={() => go({ name: 'course', id: c.id })}>
              <GraduationCap className="size-4" /> Open the course
            </Button>
          }
        >
          {c.module && c.module !== c.name ? `${c.module}: its` : 'Its'} end-of-course tests, week tests, cram papers, worksheets and coding tests, and what you know topic by topic.
        </PageTitle>
        {stats}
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
              <div className="max-h-80 overflow-y-auto pr-1">
                {c.tests.map((t) => (
                  <Row
                    key={t.id}
                    title={t.name}
                    sub={[t.mcq && `${t.mcq} multiple choice`, t.essay && `${t.essay} essay${t.essay === 1 ? '' : 's'}`, `${t.marks} marks`].filter(Boolean).join(' · ')}
                    last={pct(t.last)}
                    best={pct(t.best)}
                    action={{ label: t.progress ? 'Carry on' : t.goes ? 'Again' : 'Take it', primary: !!t.progress, run: () => go({ name: 'coursetest', courseId: c.id, testId: t.id }) }}
                  />
                ))}
              </div>
            ) : (
              <p className="py-2 text-[0.88rem] text-muted">None yet.{!IS_SITE && ' Make one from the whole course, in the style of your example questions.'}</p>
            )}
          </Section>

          <Section icon={<ListChecks className="size-4" />} title="Week tests" count={weekTests.length ? String(weekTests.length) : undefined}>
            {weekTests.length ? (
              <div className="max-h-80 overflow-y-auto pr-1">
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
              <div className="max-h-80 overflow-y-auto pr-1">
                {[...papers].reverse().map((p) => (
                  <Row
                    key={p.id}
                    title={`${p.minutes}-minute paper`}
                    sub={`${p.questions.length} questions · ${new Date(p.written_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                    last={pct(p.result)}
                    best={null}
                    action={{ label: p.result ? 'Go over it' : 'Sit it', primary: !p.result, run: () => go({ name: 'cram', courseId: c.id, paperId: p.id, view: p.result ? 'review' : 'take' }) }}
                  />
                ))}
              </div>
            ) : (
              <p className="py-2 text-[0.88rem] text-muted">No papers yet. Cram mode plans revision up to your exam and writes timed papers.</p>
            )}
          </Section>

          <Section
            icon={<PencilLine className="size-4" />}
            title="Worksheets"
            count={sheets[c.id]?.length ? String(sheets[c.id].length) : undefined}
            footer={
              <Footer>
                {[
                  <Button key="all" size="sm" variant="outline" onClick={() => go({ name: 'worksheets', courseId: c.id })}>
                    {IS_SITE ? 'All worksheets' : 'Make a worksheet'} <ArrowRight className="size-4" />
                  </Button>
                ]}
              </Footer>
            }
          >
            {sheets[c.id]?.length ? (
              <div className="max-h-80 overflow-y-auto pr-1">
                {sheets[c.id].map((w) => (
                  <Row
                    key={w.id}
                    title={w.name}
                    sub={w.waiting ? 'Being marked' : `${w.questions} questions · ${w.marks} marks`}
                    last={pct(w.last)}
                    best={null}
                    action={{ label: w.last ? 'Go over it' : 'Open', primary: !w.goes, run: () => go({ name: 'worksheet', id: w.id }) }}
                  />
                ))}
              </div>
            ) : (
              <p className="py-2 text-[0.88rem] text-muted">None yet. Written questions to do on paper, marked from photos of your working.</p>
            )}
          </Section>

          <Section
            icon={<CodeXml className="size-4" />}
            title="Coding tests"
            count={code.length ? String(code.length) : undefined}
            footer={
              <Footer>
                {[
                  !IS_MOBILE && c.weeks.length > 0 && (
                    <Button key="new" size="sm" variant={code.length ? 'outline' : 'primary'} onClick={() => go({ name: 'codetest', courseId: c.id })}>
                      <Plus className="size-4" /> New coding test
                    </Button>
                  ),
                  (code.length > 0 || codeSum.goes > 0) && (
                    <Button key="all" size="sm" variant="ghost" onClick={() => setHistory(c.id)}>
                      <History className="size-4" /> All coding tests
                    </Button>
                  )
                ]}
              </Footer>
            }
          >
            {code.length ? (
              code.slice(0, 6).map((t) => {
                const sum = savedCodeTestSummary(t)
                return (
                  <Row
                    key={t.id}
                    title={t.name}
                    sub={`${t.questions.length} question${t.questions.length === 1 ? '' : 's'} · ${CODE_TEST_LEVEL_INFO[t.setup.difficulty].label} · ${new Date(t.written_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                    last={pct(sum.last)}
                    best={pct(sum.best)}
                    action={{ label: t.progress ? 'Carry on' : sum.goes ? 'Again' : 'Sit it', primary: !!t.progress, run: () => openCodeTest(c.id, t.id, t.progress ? 'resume' : undefined) }}
                  />
                )
              })
            ) : (
              <p className="py-2 text-[0.88rem] text-muted">
                {!c.weeks.length
                  ? 'Add weeks to the course first: a coding test is written from them.'
                  : c.code_lang === null
                    ? 'For coding courses: Claude writes a test from the weeks you pick, marked by running your code.'
                    : IS_MOBILE
                      ? 'Coding tests are written in the Studywise desktop app. Once one syncs here, sit it here.'
                      : 'None yet. Claude writes one from the weeks you pick, at the level you want, marked by running your code.'}
                {codeSum.last && (
                  <span className={cx('mt-1 block', tone(pct(codeSum.last)))}>
                    Older goes: {codeSum.goes}, last {pct(codeSum.last)}%{codeSum.best && pct(codeSum.best) !== pct(codeSum.last) ? `, best ${pct(codeSum.best)}%` : ''}
                  </span>
                )}
              </p>
            )}
          </Section>
        </div>
        <section className="mt-10">
          <h2 className="mb-1 text-[1.1rem] font-semibold">Topic map</h2>
          <p className="mb-4 text-[0.9rem] text-muted">What you know, topic by topic, from your tests and questions.</p>
          <TopicMap courseId={c.id} />
        </section>
        <CodeTestHistory courseId={history ?? ''} open={!!history} onClose={() => setHistory(null)} />
      </Shell>
    )
  }

  return (
    <Shell wide>
      <PageTitle title="Tests">Every test for your courses, a card per module. Open one for its end-of-course tests, week tests, cram papers, worksheets and coding tests, and its topic map.</PageTitle>

      {!courses.length ? (
        <Empty icon={<GraduationCap className="size-7" />} title="No courses yet">
          <p>Tests come from your courses. Add one first.</p>
          <Button className="mt-4" variant="primary" onClick={() => go({ name: 'courses' })}>
            Go to Courses
          </Button>
        </Empty>
      ) : (
        <>
          {stats}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {all.map((x) => {
              const { c, weekTests, papers, code } = x
              const mine = latestOf(x)
              const a = average(mine)
              const part = partOf(x)
              const revise = reviseOf(x)
              const kinds = [
                c.tests.length && `${c.tests.length} end-of-course`,
                weekTests.length && `${weekTests.length} week test${weekTests.length === 1 ? '' : 's'}`,
                papers.length && `${papers.length} cram paper${papers.length === 1 ? '' : 's'}`,
                code.length && `${code.length} coding`
              ].filter(Boolean)
              return (
                <Card key={c.id} onClick={() => go({ name: 'tests', courseId: c.id })} className="flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[1.05rem] leading-snug font-semibold">{c.name}</h3>
                      {c.module && c.module !== c.name && <div className="truncate text-[0.82rem] text-muted">{c.module}</div>}
                    </div>
                    {part > 0 && <Pill tone="accent">{part} to carry on</Pill>}
                  </div>
                  <div className="text-[0.88rem] text-muted">{kinds.length ? kinds.join(' · ') : 'No tests yet'}</div>
                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-[0.85rem]">
                    <span className={cx('font-semibold tabular', tone(a))}>{a === null ? <span className="font-normal text-muted">Not taken yet</span> : `${a}% recently`}</span>
                    {revise > 0 && <span className="text-muted">{revise} to revise</span>}
                    <ChevronRight className="size-4 text-muted" />
                  </div>
                </Card>
              )
            })}
          </div>
        </>
      )}
      <CodeTestHistory courseId={history ?? ''} open={!!history} onClose={() => setHistory(null)} />
    </Shell>
  )
}
