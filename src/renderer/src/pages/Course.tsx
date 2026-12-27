import { useEffect, useState } from 'react'
import { SlidersHorizontal, Sparkles, Play, Layers, MoreHorizontal, Pencil, Trash2, Plus, ChevronRight, BellOff, CalendarDays, Scissors, StickyNote, Store, Globe, Lock, Copy, Merge, BookOpen, X, GraduationCap, Timer, RotateCcw, History, ListChecks, CircleAlert, PencilLine } from 'lucide-react'
import { looksLikeCoding, mergeDuplicateWeeks, offerPlan, writeTopics } from '../lib/courseFlows'
import { duplicateWeekGroups } from '@shared/weekMerge'
import { declinedMarketWeek, marketMatches, offerMarketWeek, publishAllToMarket, setCourseVisibility } from '../lib/market'
import { TrimCardsModal } from '../components/TrimCards'
import { READING_WEEK, asReadingWeek, showError, examPhase, isReadingWeek, missingReadingWeek, nextWeekLabel, revisionMaxGapDays, sortWeeks, weekNumber, type CourseFocus, type CourseFull, type WeekFull, type WeekOrder } from '@shared/course'
import { weekTestToRevise } from '@shared/courseTests'
import { CourseFocusPicker, focusText } from '../components/CourseFocus'
import { useStore, toast } from '../lib/store'
import { api, errorText } from '../lib/api'
import { askText, confirmDialog } from '../lib/dialogs'
import { useWrongCount } from '../lib/wrongCards'
import { Shell, PageTitle } from '../components/Shell'
import { StruggleMark, markWeekStruggling } from '../components/Struggling'
import { PrivatePill, VisibilityField, type Visibility } from '../components/Visibility'
import { Button, Field, Input, Menu, MenuItem, MenuSub, Modal, Pill, ProgressBar, Segmented, Textarea, Toggle, cx } from '../components/ui'
import { WeekRowWorksheets, useCourseWeekWorksheets } from '../components/WeekWorksheets'
import type { WorksheetSummary } from '@shared/worksheet'
import { FileDrop } from './Courses'
import type { JobInfo } from '@shared/types'
import { useAnyRunning, useRunningJob } from '../lib/jobs'

/** The topics being written, as one string ("|id|id|") so it only changes when one starts or stops. */
const runningTopicIds = (jobs: JobInfo[]) => `|${jobs.filter((j) => j.kind === 'course_topic' && j.status === 'running').map((j) => String(j.meta?.topicId ?? '')).join('|')}|`
import { IS_MOBILE } from '../lib/platform'
import { DeckSettings } from './Deck'
import type { Deck } from '@shared/types'

export function CoursePage({ id }: { id: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [c, setC] = useState<CourseFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [aiDeck, setAiDeck] = useState<Deck | null>(null)
  const [trimAll, setTrimAll] = useState(false)
  const [examOpen, setExamOpen] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const load = () =>
    api.courses
      .get({ id })
      .then(setC)
      .catch((e) => setError(errorText(e)))
  useEffect(() => void load(), [id, version])
  // Topics that failed to write (ran out of limit, say) or a week whose planning failed: filled from the marketplace when someone has published them.
  useEffect(() => {
    let live = true
    void api.market
      .fillFailed({ courseId: id })
      .then((r) => {
        if (!live || !r.weeks) return
        toast(`Filled in from the marketplace, so nothing needs writing again: ${r.filled.join(', ')}.`, 'good')
        useStore.getState().bump()
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id])
  const made = useMadeWeeks(c)
  const sheets = useCourseWeekWorksheets(id)
  const [order, setOrder] = useWeekOrder()
  // Cards across the course you said you didn't know and haven't got right since.
  const wrong = useWrongCount({ courseId: id })

  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c) return null

  const topics = c.weeks.flatMap((w) => w.topics)
  // Every level of detail, and a coding walkthrough of each week the topics are in.
  const write = async (list: typeof topics) => {
    const weeks = c.weeks.filter((w) => list.some((t) => t.week_id === w.id))
    if (await writeTopics(list, { weeks, coding: looksLikeCoding(c) })) void load()
  }
  const rename = async () => {
    const name = await askText('Rename course', { initial: c.name, confirmText: 'Rename' })
    if (name) await api.courses.rename({ id, name }).then(load)
  }
  const del = async () => {
    if (!(await confirmDialog(`Delete ${c.name}?`, 'All weeks, topics, figures and copies of your files go. Its flashcard folder and week decks go too.', { confirmText: 'Delete', danger: true }))) return
    await api.courses.delete({ id, keepDeck: false })
    useStore.getState().bump()
    go({ name: 'courses' })
  }

  // Course-wide Models & instructions, shared by every week deck.
  const openAiSettings = async () => {
    const s = await api.courses.deckSettings({ courseId: c.id })
    const t = new Date().toISOString()
    setAiDeck({ id: '', folder_id: c.deck_folder_id, name: c.name, description: '', learn_settings: null, created_at: t, updated_at: t, ...s })
  }

  const unwritten = topics.filter((t) => t.status === 'planned' || t.status === 'error')
  const done = topics.filter((t) => t.progress.done).length
  const minutes = topics.reduce((n, t) => n + (t.plan.minutes || 0), 0)
  const next = topics.find((t) => t.status === 'ready' && !t.progress.done)

  return (
    <Shell>
      <PageTitle
        eyebrow={
          <button className="hover:text-ink" onClick={() => go({ name: 'courses' })}>
            Courses
          </button>
        }
        title={c.name}
        actions={
          <>
            {next && (
              <Button variant="primary" onClick={() => go({ name: 'topic', id: next.id })}>
                <Play className="size-4" /> {next.progress.section > 0 ? 'Continue' : 'Start'} {next.content?.title ?? next.plan.title}
              </Button>
            )}
            {unwritten.length > 0 && (
              <Button variant={next ? 'outline' : 'primary'} onClick={() => write(unwritten)}>
                <Sparkles className="size-4" /> Write {unwritten.length} topic{unwritten.length === 1 ? '' : 's'}
              </Button>
            )}
            {topics.some((t) => t.card_count > 0) && (
              <Button variant="outline" onClick={() => go({ name: 'flashcards', deckId: '', mode: 'due', courseId: c.id })} title="Due cards from every week">
                <Layers className="size-4" /> Recall cards
              </Button>
            )}
            {!!wrong && (
              <Button variant="outline" className="text-bad" onClick={() => go({ name: 'flashcards', deckId: '', mode: 'wrong', courseId: c.id })} title="Cards from every week you said you didn’t know and haven’t got right since">
                <RotateCcw className="size-4" /> Review wrong · {wrong}
              </Button>
            )}
            <Menu
              trigger={(open) => (
                <Button variant="ghost" size="icon" onClick={open} aria-label="More">
                  <MoreHorizontal className="size-5" />
                </Button>
              )}
            >
              {(close) => (
                <>
                  <MenuItem icon={<Plus className="size-4" />} onClick={() => (close(), setAdding(true))}>
                    Add a week
                  </MenuItem>
                  <MenuSub label="Study & exams" icon={<GraduationCap className="size-4" />}>
                    {topics.length > 0 && (
                      <MenuItem icon={<GraduationCap className="size-4" />} onClick={() => (close(), go({ name: 'coursetest', courseId: c.id }))}>
                        End-of-course tests…
                      </MenuItem>
                    )}
                    {c.tests.length > 0 && (
                      <MenuItem icon={<ListChecks className="size-4" />} onClick={() => (close(), go({ name: 'coursetest', courseId: c.id, tab: 'revise' }))}>
                        Questions to revise & revision guides…
                      </MenuItem>
                    )}
                    {topics.length > 0 && (
                      <MenuItem icon={<Timer className="size-4" />} onClick={() => (close(), go({ name: 'cram', courseId: c.id }))}>
                        Cram mode…
                      </MenuItem>
                    )}
                    {topics.length > 0 && (
                      <MenuItem icon={<PencilLine className="size-4" />} onClick={() => (close(), go({ name: 'worksheets', courseId: c.id }))}>
                        Worksheets…
                      </MenuItem>
                    )}
                    <MenuItem icon={<CalendarDays className="size-4" />} onClick={() => (close(), setExamOpen(true))}>
                      {c.exam_date ? 'Change exam date…' : 'Set exam date…'}
                    </MenuItem>
                  </MenuSub>
                  {(topics.some((t) => t.card_count > 0) || c.deck_folder_id) && (
                    <MenuSub label="Recall cards" icon={<Layers className="size-4" />}>
                      {topics.some((t) => t.card_count > 0) && (
                        <MenuItem icon={<Scissors className="size-4" />} onClick={() => (close(), setTrimAll(true))}>
                          Trim recall cards (whole course)…
                        </MenuItem>
                      )}
                      {c.deck_folder_id && (
                        <MenuItem icon={<Layers className="size-4" />} onClick={() => (close(), go({ name: 'decks', folderId: c.deck_folder_id }))}>
                          Open flashcard folder
                        </MenuItem>
                      )}
                    </MenuSub>
                  )}
                  <MenuSub label="AI for this course" icon={<StickyNote className="size-4" />}>
                    <MenuItem icon={<StickyNote className="size-4" />} onClick={() => (close(), setNoteOpen(true))}>
                      Tailor the AI to this course (theory, coding, formulas)…
                    </MenuItem>
                    <MenuItem icon={<SlidersHorizontal className="size-4" />} onClick={() => (close(), void openAiSettings())}>
                      Models &amp; instructions
                    </MenuItem>
                  </MenuSub>
                  <MenuSub label="Marketplace" icon={<Store className="size-4" />}>
                    {topics.some((t) => t.status === 'ready') && !c.private && (
                      <MenuItem icon={<Store className="size-4" />} onClick={() => (close(), void publishAllToMarket(id))}>
                        Publish course to marketplace…
                      </MenuItem>
                    )}
                    <MenuItem icon={c.private ? <Globe className="size-4" /> : <Lock className="size-4" />} onClick={() => (close(), void setCourseVisibility(c, !c.private).then((ok) => void (ok && load())))}>
                      {c.private ? 'Make course public' : 'Make course private…'}
                    </MenuItem>
                  </MenuSub>
                  <MenuItem icon={<Pencil className="size-4" />} onClick={() => (close(), void rename())}>
                    Rename course
                  </MenuItem>
                  <MenuItem danger icon={<Trash2 className="size-4" />} onClick={() => (close(), void del())}>
                    Delete course
                  </MenuItem>
                </>
              )}
            </Menu>
          </>
        }
      >
        <span>
          {c.weeks.length} week{c.weeks.length === 1 ? '' : 's'}
          {topics.length > 0 && ` · ${topics.length} topics · about ${Math.round(minutes / 5) * 5 || minutes} minutes · ${done} done`}
        </span>
        <ExamBadge date={c.exam_date} onClick={() => setExamOpen(true)} />
        {c.private && (
          <span className="ml-2 align-middle">
            <PrivatePill title="Private: none of this course’s weeks go on the marketplace. Make it public from the ⋯ menu." />
          </span>
        )}
      </PageTitle>

      {topics.length > 0 && <ProgressBar value={done / topics.length} className="mb-8" />}

      <CourseNote note={c.note} focus={c.focus} onEdit={() => setNoteOpen(true)} />

      {c.weeks.length > 1 && (
        <div className="mb-2 flex justify-end">
          <Segmented
            value={order}
            onChange={setOrder}
            options={[
              { value: 'asc', label: 'Week 1 first' },
              { value: 'desc', label: 'Latest week first' }
            ]}
          />
        </div>
      )}
      {duplicateWeekGroups(c.weeks).map((g) => (
        <div key={g.title} className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-[0.92rem]">
          <Copy className="size-4 shrink-0 text-warn" />
          <span className="min-w-0 flex-1">
            <span className="font-semibold">{g.title} is in this course {g.weeks.length} times</span>
            <span className="text-muted"> ({g.weeks.map((w) => w.label).join(', ')}). Merge them into one week with everything from each, repeats taken out.</span>
          </span>
          <Button size="sm" onClick={() => void mergeDuplicateWeeks(g.weeks, g.title).then((ok) => void (ok && load()))}>
            <Merge className="size-4" /> Merge into one
          </Button>
        </div>
      ))}
      <MissingReadingWeek c={c} onAdded={() => void load()} />
      {c.weeks.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {sortWeeks(c.weeks, order).map((w) => (
            <WeekRow key={w.id} c={c} w={w} made={made.has(w.id)} sheets={sheets.filter((s) => s.weekIds[0] === w.id)} reload={() => void load()} />
          ))}
        </ul>
      )}

      <button
        onClick={() => setAdding(true)}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line py-5 font-semibold text-muted transition-colors hover:border-accent hover:text-accent"
      >
        <Plus className="size-5" /> Add {c.weeks.length ? 'next week' : 'the first week'}
      </button>

      {topics.length > 0 && <CourseTestCard c={c} />}
      {topics.length > 0 && <CramCard c={c} />}

      {aiDeck && <DeckSettings deck={aiDeck} courseId={c.id} onClose={() => setAiDeck(null)} onSaved={() => setAiDeck(null)} />}
      {trimAll && (
        <TrimCardsModal
          courseId={c.id}
          title={c.name}
          onClose={() => {
            setTrimAll(false)
            void load()
          }}
        />
      )}
      {examOpen && (
        <ExamDateModal
          courseId={c.id}
          date={c.exam_date}
          onClose={(changed) => {
            setExamOpen(false)
            if (changed) {
              void load()
              useStore.getState().bump()
            }
          }}
        />
      )}

      {noteOpen && (
        <CourseNoteModal
          courseId={c.id}
          note={c.note}
          focus={c.focus}
          onClose={(changed) => {
            setNoteOpen(false)
            if (changed) void load()
          }}
        />
      )}

      {adding && (
        <AddWeekModal
          course={c}
          defaultLabel={nextWeekLabel(c.weeks)}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false)
            void load()
          }}
        />
      )}
    </Shell>
  )
}

/**
 * End-of-course tests: the test you're part way through (or the newest), and
 * ways into your tests, the questions you got wrong or guessed, and setting up
 * a new one. Everything happens on its own page.
 */
function CourseTestCard({ c }: { c: CourseFull }) {
  const go = useStore((s) => s.go)
  const open = (tab?: 'tests' | 'revise' | 'new', testId?: string) => go({ name: 'coursetest', courseId: c.id, ...(tab ? { tab } : {}), ...(testId ? { testId } : {}) })
  const planning = useRunningJob('course_test_plan', 'courseId', c.id)
  const writing = useRunningJob('course_test', 'courseId', c.id)
  const guiding = useRunningJob('course_revision_guide', 'courseId', c.id)
  // The one you're part way through, or the newest.
  const t = c.tests.find((x) => x.progress) ?? c.tests[0]
  // End-of-week tests' questions are on the same list.
  const toRevise = c.tests.reduce((n, x) => n + x.to_revise, 0) + c.weeks.reduce((n, w) => n + weekTestToRevise(w.id, w.test), 0)
  const pct = (s: { score: number; total: number }) => `${Math.round((s.score / Math.max(1, s.total)) * 100)}%`
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">End-of-course tests</h2>
      {(planning || writing) && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft/40 px-5 py-4">
          <GraduationCap className="size-5 text-accent" />
          <div className="min-w-0 flex-1 font-semibold">{planning ? 'Planning a test…' : 'Writing a test…'}</div>
          <Button size="sm" variant="soft" onClick={() => open('new')}>
            Open
          </Button>
        </div>
      )}
      {t ? (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center gap-3 px-5 py-4">
            <GraduationCap className={cx('size-5', t.progress ? 'text-accent' : 'text-muted')} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                {t.name} <span className="font-normal text-muted">· {[t.mcq ? `${t.mcq} multiple choice` : '', t.essay ? `${t.essay} essay${t.essay === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} · {t.marks} marks</span>
              </div>
              <div className="text-[0.88rem] text-muted">
                {t.progress ? (
                  <span className="font-semibold text-accent">
                    Part way through: {t.progress.answered} of {t.progress.of} answered
                  </span>
                ) : t.best ? (
                  `Best ${t.best.score}/${t.best.total} marks (${pct(t.best)})${t.last && t.last.at !== t.best.at ? ` · last time ${t.last.score}/${t.last.total}` : ''}`
                ) : (
                  'Across the whole course. Take it from memory once you’ve studied it.'
                )}
              </div>
            </div>
            <Button size="sm" variant={t.progress || !t.best ? 'primary' : 'soft'} onClick={() => open(undefined, t.id)}>
              {t.progress ? 'Carry on' : t.best ? 'Take it again' : 'Take the test'}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t border-line px-3 py-1.5">
            <Button size="sm" variant="ghost" onClick={() => open('tests')}>
              <History className="size-4" /> Your tests · {c.tests.length}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => open('revise')} title="Questions you got wrong or guessed, by week and topic, and revision guides from them">
              <ListChecks className={cx('size-4', toRevise > 0 && 'text-bad')} /> {guiding ? 'Writing a revision guide…' : toRevise ? `${toRevise} to revise` : 'To revise'}
            </Button>
            {!IS_MOBILE && (
              <Button size="sm" variant="ghost" onClick={() => open('new')}>
                <Plus className="size-4" /> New test
              </Button>
            )}
          </div>
        </div>
      ) : planning || writing ? null : c.test_draft?.plan ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4">
          <GraduationCap className="size-5 text-muted" />
          <div className="min-w-0 flex-1 text-[0.92rem]">
            <span className="font-semibold">The plan is ready.</span> <span className="text-muted">Check it and change anything, then write the test.</span>
          </div>
          <Button size="sm" variant="primary" onClick={() => open('new')}>
            Check the plan
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line px-5 py-4">
          <GraduationCap className="size-5 text-muted" />
          <div className="min-w-0 flex-1 text-[0.9rem] text-muted">
            Test yourself on the whole course: multiple choice and/or essay questions, written like example questions you give. Every test you make is kept, your place is saved, and what you get wrong becomes a revision guide.
          </div>
          {toRevise > 0 && (
            <Button size="sm" variant="ghost" onClick={() => open('revise')} title="Questions from your end-of-week tests">
              <ListChecks className="size-4 text-bad" /> {toRevise} to revise
            </Button>
          )}
          <Button size="sm" variant="soft" onClick={() => open('new')}>
            Set up a test…
          </Button>
        </div>
      )}
    </section>
  )
}

/** Cram mode: timed past papers in your examples' style. Shows how it's going, and where today's paper stands. */
function CramCard({ c }: { c: CourseFull }) {
  const go = useStore((s) => s.go)
  const open = () => go({ name: 'cram', courseId: c.id })
  const writing = useRunningJob('course_cram', 'courseId', c.id)
  const done = (c.cram?.papers ?? []).filter((p) => p.result)
  const last = done.at(-1)?.result
  const waiting = (c.cram?.papers ?? []).some((p) => !p.result)
  const plan = c.cram?.setup.mode === 'plan' ? c.cram.plan : null
  const t = isoToday()
  const planLeft = plan ? plan.days.filter((d) => d.date >= t).length : 0
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">Cram mode</h2>
      <div className={cx('flex flex-wrap items-center gap-3 rounded-xl px-5 py-4', writing || done.length || waiting ? 'border border-line bg-surface' : 'border border-dashed border-line')}>
        <Timer className={cx('size-5', writing ? 'text-accent' : 'text-muted')} />
        <div className="min-w-0 flex-1 text-[0.9rem]">
          {writing ? (
            <span className="font-semibold">Writing your paper…</span>
          ) : done.length ? (
            <>
              <div className="font-semibold">
                {done.length} paper{done.length === 1 ? '' : 's'} done · last {Math.round((last!.score / Math.max(1, last!.total)) * 100)}%
              </div>
              <div className="text-muted">{plan && planLeft ? `${planLeft} day${planLeft === 1 ? '' : 's'} left in your plan.` : waiting ? 'A paper is ready for you.' : 'Each new paper leans on what you got wrong.'}</div>
            </>
          ) : (
            <span className="text-muted">The past-paper method: say how much time you have, get a timed paper in the style of your past papers (add screenshots), mark it, go over the mistakes.</span>
          )}
        </div>
        <Button size="sm" variant={waiting && !writing ? 'primary' : 'soft'} onClick={open}>
          {writing ? 'Open' : waiting ? 'Start the paper' : done.length ? 'Cram again' : 'Start cramming…'}
        </Button>
      </div>
    </section>
  )
}

const isoToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The course's note to the AI and what kind of course it is, shown on the course page so you know what every prompt is told. */
function CourseNote({ note, focus, onEdit }: { note: string; focus: CourseFocus[]; onEdit: () => void }) {
  if (!note && !focus.length)
    return (
      <button
        onClick={onEdit}
        className="mb-6 flex w-full items-center gap-3 rounded-xl border border-dashed border-line px-4 py-3 text-left text-[0.9rem] text-muted transition-colors hover:border-accent hover:text-ink"
      >
        <StickyNote className="size-4 shrink-0" />
        <span>
          <span className="font-semibold text-ink">Tailor the AI to this course.</span> Tick whether it’s theory, practical/coding or formula heavy, and add a note. It goes into every prompt for this course.
        </span>
      </button>
    )
  return (
    <div className="mb-6 flex items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3">
      <StickyNote className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <div className="text-[0.78rem] font-semibold text-muted">Tailoring for the AI · added to every prompt for this course</div>
        {focus.length > 0 && <p className="text-[0.95rem] font-semibold">{focusText(focus)}</p>}
        {note && <p className="whitespace-pre-wrap text-[0.95rem]">{note}</p>}
      </div>
      <Button size="sm" variant="ghost" onClick={onEdit}>
        <Pencil className="size-4" /> Edit
      </Button>
    </div>
  )
}

function CourseNoteModal({ courseId, note, focus, onClose }: { courseId: string; note: string; focus: CourseFocus[]; onClose: (changed: boolean) => void }) {
  const [value, setValue] = useState(note)
  const [kinds, setKinds] = useState<CourseFocus[]>(focus)
  const [busy, setBusy] = useState(false)
  const save = async (v: string, f: CourseFocus[] = kinds) => {
    setBusy(true)
    try {
      await api.courses.setFocus({ courseId, focus: f })
      await api.courses.setNote({ courseId, note: v })
      toast(v.trim() || f.length ? 'Saved. Every prompt for this course is now tailored to it.' : 'Tailoring removed.', 'good')
      onClose(true)
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title="Tailor the AI to this course"
      footer={
        <>
          {(note || focus.length > 0) && (
            <Button variant="ghost" onClick={() => void save('', [])}>
              Remove
            </Button>
          )}
          <Button variant="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save(value)}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[0.92rem] text-muted">
        This is added automatically to everything the AI does for this course: planning weeks, writing topics and tests, marking your answers, trimming cards and explaining its cards.
      </p>
      <CourseFocusPicker value={kinds} onChange={setKinds} />
      <div className="mt-4 mb-1.5 text-[0.84rem] font-medium text-ink/80">Note for the AI (optional)</div>
      <Textarea
        rows={4}
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="e.g. This course is coding heavy and in C, so tailor the notes towards learning the theory and the coding at the same time."
      />
      <p className="mt-2 text-[0.82rem] text-muted">It applies to new AI calls. Topics already written stay as they are until you write them again.</p>
    </Modal>
  )
}

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** "Exam 14 Jan 2027 · in 53 days · revision from 3 Dec", or a prompt to set one. */
function ExamBadge({ date, onClick }: { date: string | null; onClick: () => void }) {
  const p = examPhase(date)
  const text =
    p.phase === 'none'
      ? 'Set an exam date'
      : p.phase === 'over'
        ? `Exam was ${fmtDate(date!)} · recall resting`
        : p.phase === 'steady'
          ? `Exam ${fmtDate(date!)} · in ${p.days} days · steady recall, revision from ${p.startsOn ? fmtDate(p.startsOn) : 'later'}`
          : `Exam ${fmtDate(date!)} · ${p.days === 0 ? 'today' : `in ${p.days} day${p.days === 1 ? '' : 's'}`} · revision: every card at least every ${revisionMaxGapDays(p.days)} day${revisionMaxGapDays(p.days) === 1 ? '' : 's'}`
  return (
    <button
      onClick={onClick}
      className="ml-2 align-middle"
      title={
        p.phase === 'none'
          ? 'With an exam date, recall stays steady until 6 weeks before it, then ramps up, and every card gets a last look before the exam.'
          : 'More than 6 weeks out, reviews keep going a little more spread out. In the last 6 weeks they ramp up: the longest gap between reviews shrinks from 10 days to every day, and every card is due once more at least 2 days before the exam. After the exam the course rests.'
      }
    >
      <Pill tone={p.phase === 'revision' ? 'warn' : 'neutral'}>
        <CalendarDays className="size-3" /> {text}
      </Pill>
    </button>
  )
}

function ExamDateModal({ courseId, date, onClose }: { courseId: string; date: string | null; onClose: (changed: boolean) => void }) {
  const [value, setValue] = useState(date ?? '')
  const save = async (d: string | null) => {
    try {
      await api.courses.setExamDate({ courseId, date: d })
      onClose(true)
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title="Exam date"
      footer={
        <>
          {date && (
            <Button variant="ghost" onClick={() => void save(null)}>
              Clear
            </Button>
          )}
          <Button variant="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!value} onClick={() => void save(value)}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[0.92rem] text-muted">
        Until 6 weeks before the exam, reviews keep going at a steady pace, a little more spread out than usual. Then revision starts and they ramp up: no card goes longer than 10 days without a review, shrinking to every day in the final days, and every card gets a last look at least 2 days before the exam. After the exam the course rests.
      </p>
      <Input type="date" value={value} onChange={(e) => setValue(e.target.value)} />
    </Modal>
  )
}

const ORDER_KEY = 'sw.weekOrder'

/**
 * Which way every course lists its weeks, by week number (so a week added
 * later, like one from the marketplace, sits in its place). Remembered on
 * this device.
 */
function useWeekOrder(): [WeekOrder, (o: WeekOrder) => void] {
  const [order, setOrder] = useState<WeekOrder>(() => (localStorage.getItem(ORDER_KEY) === 'desc' ? 'desc' : 'asc'))
  const set = (o: WeekOrder) => {
    setOrder(o)
    try {
      localStorage.setItem(ORDER_KEY, o)
    } catch {
      /* storage unavailable: still works until you leave the page */
    }
  }
  return [order, set]
}

/** Blank weeks (no topics) that someone has already published on the marketplace. */
function useMadeWeeks(c: CourseFull | null): Set<string> {
  const [made, setMade] = useState<Set<string>>(new Set())
  // A reading week is meant to be empty: nobody's published one to offer.
  const blank = (c?.weeks ?? []).filter((w) => !w.topics.length && w.status !== 'planning' && !isReadingWeek(w.label) && !declinedMarketWeek(w.id)).map((w) => w.id)
  const key = blank.join(',')
  useEffect(() => {
    let live = true
    void Promise.all(blank.map(async (id) => ((await marketMatches(id)).length ? id : null))).then((ids) => live && setMade(new Set(ids.filter((x): x is string => !!x))))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return made
}

function WeekRow({ c, w, made, sheets, reload }: { c: CourseFull; w: WeekFull; made: boolean; sheets: WorksheetSummary[]; reload: () => void }) {
  const go = useStore((s) => s.go)
  const planning = useAnyRunning((j) => j.kind === 'course_outline' && j.meta?.weekId === w.id) || w.status === 'planning'
  const writingSheet = useAnyRunning((j) => j.kind === 'course_worksheet' && j.meta?.weekId === w.id)
  const writingIds = useStore((s) => runningTopicIds(s.jobs))
  const writing = w.topics.filter((t) => t.status === 'writing' || writingIds.includes(`|${t.id}|`)).length
  const ready = w.topics.filter((t) => t.status === 'ready').length
  const done = w.topics.filter((t) => t.progress.done).length
  const hard = w.topics.filter((t) => t.struggling).length
  const reading = isReadingWeek(w.label)
  const status = planning
    ? { text: 'Planning…', tone: 'accent' as const }
    : w.status === 'error' && showError(w)
      ? { text: 'Planning failed', tone: 'bad' as const }
      : writing
        ? { text: `Writing ${writing}…`, tone: 'accent' as const }
        : !w.topics.length
          ? reading
            ? null
            : { text: w.files.length ? 'Not planned' : 'No files', tone: 'muted' as const }
          : done === w.topics.length
            ? { text: 'Done', tone: 'good' as const }
            : ready < w.topics.length
              ? { text: `${ready}/${w.topics.length} written`, tone: 'muted' as const }
              : null
  const facts = [
    w.topics.length ? `${w.topics.length} topic${w.topics.length === 1 ? '' : 's'}${done ? ` · ${done} done` : ''}` : null,
    reading && !w.files.length && !w.topics.length ? 'No lectures this week' : `${w.files.length} file${w.files.length === 1 ? '' : 's'}`,
    w.card_count ? `${w.card_count} flashcard${w.card_count === 1 ? '' : 's'}` : null
  ].filter(Boolean)
  return (
    <li>
      <div className="group flex items-center pl-2 transition-colors hover:bg-surface-2 sm:pl-3">
        <StruggleMark on={w.struggling} label={w.label} onChange={(v) => void markWeekStruggling(w.id, v).then((ok) => ok && reload())} />
        <button onClick={() => go({ name: 'week', courseId: c.id, weekId: w.id })} className="flex min-w-0 flex-1 items-center gap-4 py-3.5 pr-4 pl-2 text-left sm:pr-5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold">{w.label}</span>
              {w.recall_off && (
                <span className="shrink-0" title="Recall is off for this week: its cards don’t come up in recall or review. Turn it back on from the week’s ⋯ menu.">
                  <Pill>
                    <BellOff className="size-3" /> Recall off
                  </Pill>
                </span>
              )}
              {w.private && !c.private && <PrivatePill title="Private: this week never goes on the marketplace. Make it public from the week’s ⋯ menu." />}
              {reading && (
                <span className="shrink-0" title="Reading week: no lectures. Add files if you have readings, or rename it from the week’s ⋯ menu.">
                  <Pill tone="good">
                    <BookOpen className="size-3" /> Reading week
                  </Pill>
                </span>
              )}
              {status && (
                <Pill tone={status.tone === 'muted' ? 'neutral' : status.tone}>{status.text}</Pill>
              )}
              {made && (
                <span className="shrink-0" title="Someone has already published this week on the marketplace. Open it to add theirs, at no cost.">
                  <Pill tone="accent">
                    <Store className="size-3" /> Already made
                  </Pill>
                </span>
              )}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[0.88rem] text-muted">
              <span className="truncate">{facts.join(' · ')}</span>
              {hard > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 text-bad" title={`You’re struggling with ${hard} topic${hard === 1 ? '' : 's'} in this week`}>
                  <CircleAlert className="size-3.5" /> {hard} topic{hard === 1 ? '' : 's'}
                </span>
              )}
            </div>
          </div>
          {w.topics.length > 0 && <ProgressBar value={done / w.topics.length} className="hidden h-1.5 w-28 shrink-0 sm:block" />}
          <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5" />
        </button>
      </div>
      <WeekRowWorksheets label={w.label} list={sheets} writing={writingSheet} />
    </li>
  )
}

function AddWeekModal({ course, defaultLabel, onClose, onDone }: { course: CourseFull; defaultLabel: string; onClose: () => void; onDone: () => void }) {
  const courseId = course.id
  const [label, setLabel] = useState(defaultLabel)
  const [visibility, setVisibility] = useState<Visibility>(course.private ? 'private' : 'public')
  const [files, setFiles] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // Week 6 is usually reading week: offered whenever the name says week 6.
  const [reading, setReading] = useState(false)
  const canBeReading = weekNumber(label) === READING_WEEK || isReadingWeek(label)
  const markReading = (reading && canBeReading) || isReadingWeek(label)
  const create = async () => {
    setBusy(true)
    try {
      const w = await api.courses.addWeek({ courseId, label: markReading ? asReadingWeek(label) : label.trim(), files, private: visibility === 'private' })
      onDone()
      // A reading week has nothing to plan or look for, unless you gave it files.
      if (markReading && !files.length) return toast(`Added ${asReadingWeek(label)}. Add files to it any time if you have readings.`, 'good')
      // Files are added, not planned: ask first (that checks the marketplace too).
      if (files.length) await offerPlan(w, { added: files.length })
      // No files yet: has someone already made this week?
      else await offerMarketWeek(w)
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a week"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={create}>
            Add week
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Week 3, Reading week, Revision…" />
        </Field>
        {canBeReading && !isReadingWeek(label) && (
          <div className="-mt-1 rounded-xl border border-line bg-surface-2/60 px-4 py-3">
            <Toggle checked={reading} onChange={setReading} label={<span className="font-semibold">This is reading week</span>} />
            <p className="mt-1 text-[0.84rem] text-muted">No lectures this week. It’s added as “{asReadingWeek(label)}” with nothing to plan, and you can still add readings to it.</p>
          </div>
        )}
        <Field label="Files" hint={markReading ? 'Optional: any readings for the week. Add them and you’re asked whether to plan topics from them.' : 'This week’s slides, lecture transcripts and readings. Once they’re added you’re asked whether to plan the week’s topics now.'}>
          <FileDrop list={files} setList={setFiles} />
        </Field>
        <VisibilityField what="week" value={visibility} onChange={setVisibility} lockedBy={course.private ? course.name : undefined} />
      </div>
    </Modal>
  )
}

const NO_READING_KEY = 'sw.noReadingWeek'

/**
 * A course with weeks after week 6 but no week 6: usually reading week, never
 * added. Offers to add it as one, or to stop asking for this course.
 */
function MissingReadingWeek({ c, onAdded }: { c: CourseFull; onAdded: () => void }) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return (JSON.parse(localStorage.getItem(NO_READING_KEY) ?? '[]') as string[]).includes(c.id)
    } catch {
      return false
    }
  })
  const [busy, setBusy] = useState(false)
  if (dismissed || !missingReadingWeek(c.weeks)) return null
  const label = asReadingWeek(`Week ${READING_WEEK}`)
  const add = async () => {
    setBusy(true)
    try {
      await api.courses.addWeek({ courseId: c.id, label, files: [], private: c.private })
      toast(`Added ${label}`, 'good')
      onAdded()
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const dismiss = () => {
    try {
      const ids = JSON.parse(localStorage.getItem(NO_READING_KEY) ?? '[]') as string[]
      localStorage.setItem(NO_READING_KEY, JSON.stringify([...ids, c.id]))
    } catch {
      /* storage unavailable: hidden until you leave the page */
    }
    setDismissed(true)
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-[0.92rem]">
      <BookOpen className="size-4 shrink-0 text-good" />
      <span className="min-w-0 flex-1 basis-56">
        <span className="font-semibold">There’s no Week {READING_WEEK}.</span>
        <span className="text-muted"> Was it reading week? Add it as one so the weeks line up.</span>
      </span>
      <Button size="sm" loading={busy} onClick={() => void add()}>
        <Plus className="size-4" /> Add {label}
      </Button>
      <Button size="icon" variant="ghost" onClick={dismiss} aria-label="Don’t ask for this course" title="Don’t ask for this course">
        <X className="size-4" />
      </Button>
    </div>
  )
}
