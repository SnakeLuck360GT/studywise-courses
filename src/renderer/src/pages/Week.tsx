import { handoutFinished, handoutProgress } from '@shared/handout'
import { useEffect, useState } from 'react'
import {
  Scissors,
  BellOff,
  BellRing,
  AlertTriangle,
  Captions,
  Check,
  CheckCircle2,
  CircleCheckBig,
  CircleDashed,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileText,
  FolderOpen,
  Layers,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Play,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  Share2,
  Store,
  Globe,
  Lock,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
  FilePlus2,
  Merge,
  BookOpen, UploadCloud, Download, CodeXml } from 'lucide-react'
import { NOTE_LEVEL_INFO, NOTE_LEVELS, READING_WEEK, isNoteLevel, showError, WEEK_TEST_INFO, asReadingWeek, isReadingWeek, notReadingWeek, unreviewedSections, weekNumber, type CourseFile, type CourseFull, type NoteLevel, type Topic, type WeekFull } from '@shared/course'
import { estimateText, guessNote, topicSections, useUsageRate } from '../lib/usageEstimate'
import { looksLikeCoding, mergeWeekWith, offerPlan, switchLevel, switchWeekLevel, writeHandouts, writeQuickReview, topicWalk, writeTopics, writeWalkthrough, writeWeekTest, type WalkFor } from '../lib/courseFlows'
import { planUsageText, type JobInfo } from '@shared/types'
import { shareWeek, addSharedToWeek } from '../lib/weekShare'
import { chooseMarketWeek, declinedMarketWeek, findMarketWeek, marketMatches, modelsText, publishToMarket, setWeekVisibility, shareWalkthroughToMarket } from '../lib/market'
import type { MarketMatch } from '@shared/market'
import { weekTestId, weekTestToRevise } from '@shared/courseTests'
import { useStore, toast } from '../lib/store'
import { api, errorText } from '../lib/api'
import { askText, confirmDialog } from '../lib/dialogs'
import { chooseReviewAll } from '../lib/reviewAll'
import { useWrongCount } from '../lib/wrongCards'
import { Shell, PageTitle } from '../components/Shell'
import { offerKnowCheck } from '@shared/knowCheck'
import { Button, Dots, Field, Menu, MenuItem, MenuSub, Modal, Pill, ProgressBar, Segmented, Textarea, cx } from '../components/ui'
import { TrimCardsModal } from '../components/TrimCards'
import { AddNotesModal } from '../components/AddNotes'
import { JobBar, JobLive, JobPercent, JobStage } from '../components/JobLive'
import { useAnyRunning, useJobWhere, useRunningJob } from '../lib/jobs'
import { PrivatePill } from '../components/Visibility'
import { StruggleMark, markTopicStruggling, markWeekStruggling } from '../components/Struggling'
import { IS_MOBILE } from '../lib/platform'
import { WeekHandoutsPdf } from '../components/WeekHandouts'
import { AddWeekWorksheet, WeekWorksheets, useWeekWorksheets } from '../components/WeekWorksheets'

export { runningJob } from '../lib/jobs'

/** One week of a course: its topics (with their sections), its files and its flashcards. */
export function WeekPage({ courseId, weekId }: { courseId: string; weekId: string }) {
  const go = useStore((s) => s.go)
  // Course jobs bump `version` when they start and finish, so topics written in
  // the background show up without leaving the page.
  const version = useStore((s) => s.version)
  const [c, setC] = useState<CourseFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () =>
    api.courses
      .get({ id: courseId })
      .then(setC)
      .catch((e) => setError(errorText(e)))
  useEffect(() => void load(), [courseId, version])

  if (error)
    return (
      <Shell>
        <p className="text-muted">{error}</p>
      </Shell>
    )
  if (!c) return null
  const idx = c.weeks.findIndex((w) => w.id === weekId)
  const w = c.weeks[idx]
  if (!w)
    return (
      <Shell>
        <p className="text-muted">This week isn’t in the course any more.</p>
        <Button className="mt-4" variant="outline" onClick={() => go({ name: 'course', id: courseId })}>
          Back to {c.name}
        </Button>
      </Shell>
    )
  const prev = c.weeks[idx - 1]
  const next = c.weeks[idx + 1]
  return <WeekView key={w.id} course={c} week={w} prev={prev} next={next} reload={load} />
}

function WeekView({ course: c, week: w, prev, next, reload }: { course: CourseFull; week: WeekFull; prev?: WeekFull; next?: WeekFull; reload: () => void }) {
  const go = useStore((s) => s.go)
  const planJob = useRunningJob('course_outline', 'weekId', w.id)
  const planning = w.status === 'planning' || !!planJob
  // Planning failed in the last day: warned about. Older, it's just a week to plan again.
  const planFailed = w.status === 'error' && showError(w)
  // Adding new notes to the week (Claude works what's new into its topics).
  const notesJob = useRunningJob('course_update', 'weekId', w.id)
  const [addingNotes, setAddingNotes] = useState(false)
  const canAddNotes = w.topics.length > 0 && !planning && !notesJob
  // Sections added later that you haven't reviewed yet, across the week.
  const newSections = w.topics.reduce((n, t) => n + unreviewedSections(t).length, 0)
  const unwritten = w.topics.filter((t) => t.status === 'planned' || t.status === 'error')
  const done = w.topics.filter((t) => t.progress.done).length
  const nextUp = w.topics.find((t) => t.status === 'ready' && !t.progress.done)
  const worksheets = useWeekWorksheets(c.id, w.id)
  const sheetJob = useRunningJob('course_worksheet', 'weekId', w.id)
  // Written topics, and the ones that don't have a quick review yet.
  const written = w.topics.filter((t) => t.status === 'ready')
  const noQuick = written.filter((t) => !t.levels.includes('quick'))
  // And the ones without a handout.
  const noHandout = written.filter((t) => !t.handout)
  const writingHandouts = useAnyRunning((j) => j.kind === 'course_handout' && j.meta?.weekId === w.id)
  // Every level any written topic has: more than one, and the week can switch them all at once.
  const weekLevels = NOTE_LEVELS.filter((l) => written.some((t) => t.levels.includes(l)))
  const shownLevels = [...new Set(written.map((t) => t.level))]
  // Some written topics lack a level others have (a week merged from a quick-revision version and a standard one, say):
  // picking a level then shows just the topics written at it, and All shows every topic.
  const patchy = weekLevels.some((l) => written.some((t) => !t.levels.includes(l)))
  const [depth, setDepth] = useWeekDepth(w.id)
  const only = depth && patchy && weekLevels.includes(depth) ? depth : null
  const shown = only ? w.topics.filter((t) => t.status !== 'ready' || t.levels.includes(only)) : w.topics
  const hidden = only ? written.filter((t) => !t.levels.includes(only)) : []
  // Trimming recall cards: the whole week, or one topic. cut: Cut down flashcards (pick how far first).
  const [trim, setTrim] = useState<{ topicId?: string; title: string; cut?: boolean } | null>(null)
  // Cards in this week you said you didn't know and haven't got right since.
  const wrong = useWrongCount({ deckId: w.deck_id })
  // The end-of-week test being written (on its own, or straight after planning).
  const testJob = useRunningJob('course_week_test', 'weekId', w.id)
  // The week's test, taken like an end-of-course one: a go part way through, your last go to go over, and what's left to revise.
  const testState = (() => {
    const t = w.test
    if (!t) return { part: null, lastGo: null, toRevise: 0 }
    const p = t.progress
    const part = p && p.order.length && (p.at > 0 || Object.values(p.slots).some((s) => s.mark || s.answer)) ? { answered: Object.values(p.slots).filter((s) => s.mark).length, of: p.order.length } : null
    const lastGo = [...(t.attempts ?? [])].reverse().find((a) => a.answers.length) ?? null
    return { part, lastGo, toRevise: weekTestToRevise(w.id, t) }
  })()
  // Going up to the marketplace (published automatically once it's written, or by hand).
  const publishJob = useJobWhere((jobs) => jobs.find((j) => j.status === 'running' && j.meta?.publishing && j.meta?.weekId === w.id))
  const canWriteTest = !planning && !testJob && (w.files.length > 0 || written.length > 0)
  // A coding walkthrough (explain, show, then you try): written alongside the notes, from the write options. The language comes from the slides.
  const coding = looksLikeCoding(c)
  const walkJob = useJobWhere((jobs) => jobs.find((j) => j.kind === 'course_walkthrough' && j.status === 'running' && j.meta?.weekId === w.id && !j.meta?.topicId))
  // One topic's own walkthrough, being asked for.
  const [topicWalkAsk, setTopicWalkAsk] = useState<Topic | null>(null)
  const canWriteWalk = !planning && !walkJob && (w.files.length > 0 || written.length > 0)
  const [walkAsk, setWalkAsk] = useState(false)
  // Reading week (usually week 6): no lectures, so nothing to plan or look for unless it gets files.
  const reading = isReadingWeek(w.label)
  const canBeReading = reading || weekNumber(w.label) === READING_WEEK
  // A blank week someone has already published: offered on the page.
  const blank = !w.topics.length && !planning && !reading
  const [made, setMade] = useState<MarketMatch[]>([])
  useEffect(() => {
    setMade([])
    if (!blank || declinedMarketWeek(w.id)) return
    let live = true
    void marketMatches(w.id).then((m) => live && setMade(m))
    return () => {
      live = false
    }
  }, [w.id, blank, w.files.length])
  const takeMade = async () => {
    if (await chooseMarketWeek(w, made)) reload()
    else if (declinedMarketWeek(w.id)) setMade([])
  }
  const toggleRecall = async () => {
    try {
      await api.courses.setWeekRecall({ weekId: w.id, on: w.recall_off })
      toast(w.recall_off ? `Recall is back on for ${w.label}` : `Recall off for ${w.label}: its cards won’t come up in recall, course review or due counts. Nothing is deleted.`, 'good')
      useStore.getState().bump()
      reload()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const minutes = w.topics.reduce((n, t) => n + (t.plan.minutes || 0), 0)
  // Roughly what writing the rest will take of the 5-hour limit.
  const rate = useUsageRate()
  const unwrittenSections = unwritten.reduce((n, t) => n + topicSections(t), 0)
  const writeEstimate = estimateText(unwrittenSections, rate)

  // Pick the level(s) of detail first; every level written is kept. Writing the week's topics also offers its coding walkthrough.
  const write = async (topics: Topic[]) => {
    if (await writeTopics(topics, { weeks: canWriteWalk ? [w] : [], coding })) reload()
  }
  // One topic on its own: just its notes.
  const writeNotes = async (topics: Topic[]) => {
    if (await writeTopics(topics, { topicWalk: !planning })) reload()
  }
  const quickReview = async (topics: Topic[], name: string) => {
    if (await writeQuickReview(topics, name)) reload()
  }
  const showWeekAt = async (level: NoteLevel | 'all') => {
    if (level === 'all') return setDepth(null)
    setDepth(level)
    if (await switchWeekLevel(written, level)) reload()
  }
  // Planning always asks first, with room for instructions that take priority.
  const plan = async () => {
    if (await offerPlan(w)) reload()
  }
  const addFiles = async () => {
    let n: number
    try {
      const files = await api.app.pickFiles({ kind: 'course' })
      if (!files.length) return
      n = (await api.courses.addFiles({ weekId: w.id, files })).length - w.files.length
    } catch (e) {
      return toast(errorText(e), 'bad')
    }
    reload()
    if (n <= 0) return toast('None of those files can be added to a week.', 'bad')
    // Adding files doesn't plan by itself: ask.
    if (await offerPlan(w, { added: n })) reload()
  }
  const rename = async () => {
    const label = await askText('Rename week', { initial: w.label, confirmText: 'Rename' })
    if (label) await api.courses.renameWeek({ weekId: w.id, label }).then(reload)
  }
  const toggleReading = async () => {
    const label = reading ? notReadingWeek(w.label) : asReadingWeek(w.label)
    await api.courses.renameWeek({ weekId: w.id, label })
    toast(reading ? `${label} is a normal week again` : `${label}: no lectures, nothing to plan`, 'good')
    reload()
  }
  const del = async () => {
    if (!(await confirmDialog(`Delete ${w.label}?`, 'Its files, topics and their recall cards go.', { confirmText: 'Delete week', danger: true }))) return
    await api.courses.deleteWeek({ weekId: w.id })
    useStore.getState().bump()
    go({ name: 'course', id: c.id })
  }
  const saveNote = async (t: Topic) => {
    // Notes are made when the topic is written; this also makes them if they were deleted.
    const noteId = await api.courses.saveNote({ topicId: t.id })
    go({ name: 'notes', id: noteId })
  }

  return (
    <Shell>
      <PageTitle
        eyebrow={
          <span className="flex min-w-0 items-center gap-1.5">
            <button className="hover:text-ink" onClick={() => go({ name: 'courses' })}>
              Courses
            </button>
            <ChevronRight className="size-3.5 shrink-0" />
            <button className="truncate hover:text-ink" onClick={() => go({ name: 'course', id: c.id })}>
              {c.name}
            </button>
          </span>
        }
        title={w.label}
        actions={
          <>
            {nextUp && (
              <Button variant="primary" onClick={() => go({ name: 'topic', id: nextUp.id })}>
                <Play className="size-4" /> {nextUp.progress.section > 0 || nextUp.progress.step ? 'Continue' : 'Start'} {nextUp.content?.title ?? nextUp.plan.title}
              </Button>
            )}
            {!planning && w.files.length > 0 && !w.topics.length && !planFailed && (
              <Button variant="primary" onClick={plan}>
                <Sparkles className="size-4" /> Plan topics
              </Button>
            )}
            {!planning && unwritten.length > 0 && (
              <Button variant={nextUp ? 'outline' : 'primary'} onClick={() => write(unwritten)}>
                <Sparkles className="size-4" /> Write {unwritten.length === w.topics.length ? `all ${unwritten.length}` : `${unwritten.length} more`}
              </Button>
            )}
            {canAddNotes && (
              <Button onClick={() => setAddingNotes(true)} title="Paste or add new material: anything new is added after what you’ve already reviewed">
                <FilePlus2 className="size-4" /> Add new notes
              </Button>
            )}
            {!planning && noQuick.length > 0 && (
              <Button
                onClick={() => quickReview(noQuick, noQuick.length === 1 ? (noQuick[0].content?.title ?? noQuick[0].plan.title) : `${noQuick.length} topics`)}
                title="Just the main ideas, in about a third of the time. Saved alongside the notes you have; publishing the week includes both."
              >
                <Zap className="size-4" /> Quick review{noQuick.length < written.length ? ` of ${noQuick.length} more` : ''}
              </Button>
            )}
            {!planning && !IS_MOBILE && noHandout.length > 0 && !writingHandouts && (
              <Button onClick={() => void writeHandouts(noHandout, noHandout.length === 1 ? (noHandout[0].content?.title ?? noHandout[0].plan.title) : `${noHandout.length} topics`).then((ok) => ok && reload())} title="Notes and questions to do on paper or in Goodnotes, marked as you go. Full answers at the back.">
                <FileText className="size-4" /> {noHandout.length === 1 ? 'Handout' : 'Handouts'}
                {noHandout.length < written.length ? ` for ${noHandout.length} more` : ''}
              </Button>
            )}
            {!IS_MOBILE && <WeekHandoutsPdf course={c} week={w} />}
            {!planning && written.length > 0 && !worksheets.length && !sheetJob && <AddWeekWorksheet courseId={c.id} weekId={w.id} topics={w.topics.length} />}
            {coding && canWriteWalk && !w.walkthrough && (
              <Button onClick={() => setWalkAsk(true)} title="Step by step through the week’s code: each step explains and shows some, then you write some yourself. One AI call.">
                <CodeXml className="size-4" /> Coding walkthrough
              </Button>
            )}
            <StruggleMark on={w.struggling} label={w.label} onChange={(v) => void markWeekStruggling(w.id, v).then((ok) => ok && reload())} />
            <Menu
              trigger={(open) => (
                <Button variant="ghost" size="icon" onClick={open} aria-label={`${w.label} options`}>
                  <MoreHorizontal className="size-5" />
                </Button>
              )}
            >
              {(close) => (
                <>
                  {w.files.length > 0 && !planning && (
                    <MenuItem icon={<RefreshCw className="size-4" />} onClick={() => (close(), void plan())}>
                      {w.topics.length ? 'Plan again' : 'Plan topics'}
                    </MenuItem>
                  )}
                  <MenuSub label="Add to this week" icon={<Upload className="size-4" />}>
                    <MenuItem icon={<Upload className="size-4" />} onClick={() => (close(), void addFiles())}>
                      Add files
                    </MenuItem>
                    {canAddNotes && (
                      <MenuItem icon={<FilePlus2 className="size-4" />} onClick={() => (close(), setAddingNotes(true))}>
                        Add new notes…
                      </MenuItem>
                    )}
                    <MenuItem icon={<Download className="size-4" />} onClick={() => (close(), void addSharedToWeek(w.id, w.label).then((ok) => ok && reload()))}>
                      Add a shared week here…
                    </MenuItem>
                  </MenuSub>
                  {(canWriteWalk || canWriteTest) && (
                    <MenuSub label="Write for this week" icon={<Sparkles className="size-4" />}>
                      {canWriteWalk && (
                        <MenuItem icon={<CodeXml className="size-4" />} onClick={() => (close(), setWalkAsk(true))}>
                          {w.walkthrough ? 'Coding walkthrough again…' : 'Coding walkthrough…'}
                        </MenuItem>
                      )}
                      {canWriteTest && (
                        <MenuItem icon={<ClipboardCheck className="size-4" />} onClick={() => (close(), void writeWeekTest(w).then((ok) => ok && reload()))}>
                          {w.test ? 'End-of-week test again…' : 'End-of-week test…'}
                        </MenuItem>
                      )}
                    </MenuSub>
                  )}
                  <MenuSub label="Recall cards" icon={<Layers className="size-4" />}>
                    {w.card_count > 0 && (
                      <MenuItem icon={<Scissors className="size-4" />} onClick={() => (close(), setTrim({ title: w.label }))}>
                        Trim recall cards…
                      </MenuItem>
                    )}
                    {w.card_count > 0 && (
                      <MenuItem icon={<Scissors className="size-4" />} onClick={() => (close(), setTrim({ title: w.label, cut: true }))}>
                        Cut down flashcards to key content…
                      </MenuItem>
                    )}
                    <MenuItem icon={w.recall_off ? <BellRing className="size-4" /> : <BellOff className="size-4" />} onClick={() => (close(), void toggleRecall())}>
                      {w.recall_off ? 'Turn recall back on' : 'Turn off recall for this week'}
                    </MenuItem>
                  </MenuSub>
                  <MenuSub label="Share & marketplace" icon={<Share2 className="size-4" />}>
                    <MenuItem desktopOnly icon={<Share2 className="size-4" />} onClick={() => (close(), void shareWeek(w.id))}>
                      Share this week…
                    </MenuItem>
                    {blank && (
                      <MenuItem icon={<Search className="size-4" />} onClick={() => (close(), void findMarketWeek(w).then((ok) => ok && reload()))}>
                        Find on marketplace…
                      </MenuItem>
                    )}
                    {w.topics.some((t) => t.status === 'ready') && !w.private && !c.private && (
                      <MenuItem icon={<Store className="size-4" />} onClick={() => (close(), void publishToMarket(w))}>
                        Publish to marketplace…
                      </MenuItem>
                    )}
                    {w.walkthrough && !w.private && !c.private && (
                      <MenuItem icon={<CodeXml className="size-4" />} onClick={() => (close(), void shareWalkthroughToMarket(w))}>
                        Put coding walkthrough on marketplace…
                      </MenuItem>
                    )}
                    {!c.private && (
                      <MenuItem icon={w.private ? <Globe className="size-4" /> : <Lock className="size-4" />} onClick={() => (close(), void setWeekVisibility(w, !w.private).then((ok) => ok && reload()))}>
                        {w.private ? 'Make week public' : 'Make week private…'}
                      </MenuItem>
                    )}
                  </MenuSub>
                  <MenuSub label="Edit week" icon={<Pencil className="size-4" />}>
                    <MenuItem icon={<Pencil className="size-4" />} onClick={() => (close(), void rename())}>
                      Rename week
                    </MenuItem>
                    {canBeReading && (
                      <MenuItem icon={<BookOpen className="size-4" />} onClick={() => (close(), void toggleReading())}>
                        {reading ? 'Not a reading week' : 'Mark as reading week'}
                      </MenuItem>
                    )}
                    {c.weeks.length > 1 && (
                      <MenuItem icon={<Merge className="size-4" />} onClick={() => (close(), void mergeWeekWith(c, w).then((ok) => ok && reload()))}>
                        Merge another week into this one…
                      </MenuItem>
                    )}
                  </MenuSub>
                  <MenuItem danger icon={<Trash2 className="size-4" />} onClick={() => (close(), void del())}>
                    Delete week
                  </MenuItem>
                </>
              )}
            </Menu>
          </>
        }
      >
        <span>
          {w.topics.length ? `${w.topics.length} topic${w.topics.length === 1 ? '' : 's'} · about ${Math.round(minutes / 5) * 5 || minutes} minutes · ${done} done` : 'No topics yet'}
          {writeEstimate && !planning && (
            <span title={`${unwrittenSections} section${unwrittenSections === 1 ? '' : 's'} to write${guessNote(rate)}`}>
              {' '}· writing the {unwritten.length === w.topics.length ? 'topics' : `${unwritten.length} left`} ≈ {writeEstimate.replace(/^about /, '')}
            </span>
          )}
          {` · ${w.files.length} file${w.files.length === 1 ? '' : 's'} · ${w.card_count} flashcard${w.card_count === 1 ? '' : 's'}`}
        </span>
        {newSections > 0 && (
          <span className="ml-2 align-middle">
            <NewPill title="Sections added since you studied these topics. Everything without this mark you’ve already reviewed.">
              {newSections} new section{newSections === 1 ? '' : 's'} to review
            </NewPill>
          </span>
        )}
        {w.recall_off && (
          <button onClick={() => void toggleRecall()} className="ml-2 align-middle" title="Its cards don’t come up in recall, course review or due counts. Click to turn recall back on.">
            <Pill>
              <BellOff className="size-3" /> Recall off · turn on
            </Pill>
          </button>
        )}
        {(w.private || c.private) && (
          <span className="ml-2 align-middle">
            <PrivatePill title={c.private ? `Private: ${c.name} is private, so this week never goes on the marketplace. Make the course public from its ⋯ menu.` : 'Private: this week never goes on the marketplace. Make it public from the ⋯ menu.'} />
          </span>
        )}
      </PageTitle>

      {w.topics.length > 0 && <ProgressBar value={done / w.topics.length} className={weekLevels.length > 1 ? 'mb-4' : 'mb-8'} />}
      {weekLevels.length > 1 && (
        <div className="mb-8 flex flex-wrap items-center gap-2 text-[0.88rem]">
          <span className="text-muted">Show the week’s notes as</span>
          <Segmented<NoteLevel | 'all'>
            value={only ?? (patchy ? 'all' : shownLevels.length === 1 ? shownLevels[0] : ('' as NoteLevel))}
            onChange={(l) => void showWeekAt(l)}
            options={[...weekLevels.map((l) => ({ value: l as NoteLevel | 'all', label: NOTE_LEVEL_INFO[l].label })), ...(patchy ? [{ value: 'all' as const, label: 'All topics' }] : [])]}
          />
          {!patchy && shownLevels.length > 1 && <span className="text-muted">(mixed)</span>}
          {only && hidden.length > 0 && (
            <span className="text-muted">
              {plural(hidden.length, 'topic')} {hidden.length === 1 ? 'isn’t' : 'aren’t'} written as {NOTE_LEVEL_INFO[only].inline}, so {hidden.length === 1 ? 'it’s' : 'they’re'} hidden.{' '}
              {!IS_MOBILE && (
                <button className="font-medium text-accent hover:underline" onClick={() => void writeTopics(hidden, { levels: [only], title: `Write ${plural(hidden.length, 'topic')} as ${NOTE_LEVEL_INFO[only].inline}` }).then((ok) => ok && reload())}>
                  Write {hidden.length === 1 ? 'it' : 'them'}
                </button>
              )}
            </span>
          )}
        </div>
      )}

      <div className="flex flex-col gap-10">
        <section>
          <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">Topics</h2>
          {publishJob && (
            <div className="mb-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-5" data-publishing>
              <div className="flex items-center gap-2 font-semibold">
                <UploadCloud className="size-4 text-accent" /> Publishing {w.label} to the marketplace <Dots />
              </div>
              <div className="mt-3 flex items-center gap-3">
                <JobBar job={publishJob} className="flex-1" />
                <JobPercent job={publishJob} className="tabular w-10 text-right text-[0.8rem] font-semibold text-muted" />
              </div>
              <JobStage job={publishJob} className="mt-1.5 block text-[0.86rem] text-muted" />
            </div>
          )}
          {notesJob && (
            <div className="mb-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
              <div className="flex items-center gap-2 font-semibold">
                <FilePlus2 className="size-4 text-accent" /> Adding your new notes to {w.label} <Dots />
              </div>
              <p className="mt-1 text-[0.9rem] text-muted">Claude is working out what’s new and where it goes. What you’ve already studied stays as it is. You can leave this page; it keeps going.</p>
              <div className="mt-4">
                <JobLive job={notesJob} />
              </div>
            </div>
          )}
          {planning && (
            <div className="rounded-xl border border-line bg-surface p-5">
              <div className="flex items-center gap-2 font-semibold">
                <Sparkles className="size-4 text-accent" /> Planning {w.label} <Dots />
              </div>
              <p className="mt-1 text-[0.9rem] text-muted">This takes a minute or two. You can leave this page; it keeps going.</p>
              <div className="mt-4">
                {planJob ? (
                  <JobLive job={planJob} />
                ) : (
                  <div className="flex flex-col gap-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="skeleton h-14" />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {planFailed && !planning && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-bad/40 bg-bad-soft px-5 py-4">
              <AlertTriangle className="size-5 text-bad" />
              <div className="min-w-0 flex-1 text-[0.92rem]">
                <div className="font-semibold">Planning didn’t finish</div>
                <div className="text-muted">{w.error}</div>
              </div>
              <Button size="sm" variant="ink" onClick={plan}>
                Try again
              </Button>
              <button
                onClick={() => void api.courses.dismissError({ weekId: w.id }).then(reload)}
                className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                aria-label="Dismiss"
                title="Dismiss: the week stays as it is"
              >
                <X className="size-4" />
              </button>
            </div>
          )}
          {!planning && w.topics.length > 0 && (
            <ol className="flex flex-col gap-2">
              {shown.map((t) => (
                <TopicRow key={t.id} t={t} n={w.topics.indexOf(t) + 1} write={writeNotes} canWalk={!planning} onWalk={() => setTopicWalkAsk(t)} saveNote={saveNote} reload={reload} onTrim={() => setTrim({ topicId: t.id, title: t.content?.title ?? t.plan.title })} />
              ))}
            </ol>
          )}
          {blank && made.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-5 py-4">
              <Store className="size-5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1 text-[0.92rem]">
                <div className="font-semibold">Someone has already made {w.label}</div>
                <div className="text-muted">
                  {made[0].course.name} · {made[0].week.label} by {made[0].week.author}: {made[0].week.writtenCount} of {made[0].week.topicCount} topics written{made[0].week.writtenWith.length ? `, with ${modelsText(made[0].week.writtenWith)}` : ''}.
                  {made.length > 1 ? ` And ${made.length - 1} more.` : ''} Adding it costs no tokens.
                </div>
              </div>
              <Button size="sm" variant="ink" onClick={takeMade}>
                Use this week…
              </Button>
            </div>
          )}
          {!planning && !w.topics.length && !planFailed && reading && !w.files.length ? (
            <div className="flex items-start gap-3 rounded-xl border border-good/30 bg-good-soft px-5 py-4">
              <BookOpen className="mt-0.5 size-5 shrink-0 text-good" />
              <div className="text-[0.92rem]">
                <div className="font-semibold">Reading week</div>
                <div className="text-muted">No lectures this week, so there’s nothing to plan. A good time to catch up on earlier weeks. If you have readings, add them below and plan topics from them.</div>
              </div>
            </div>
          ) : (
            !planning &&
            !w.topics.length &&
            !planFailed && (
              <p className="rounded-xl border border-dashed border-line px-5 py-6 text-center text-[0.92rem] text-muted">
                {w.files.length ? 'Plan this week to split its files into topics you learn in short sections.' : 'Add this week’s files, then plan its topics.'}
              </p>
            )
          )}
        </section>

        <WeekWorksheets courseId={c.id} weekId={w.id} topics={written.length ? w.topics.length : 0} list={worksheets} job={sheetJob} />

        {(w.test || testJob || (canWriteTest && w.topics.length > 0)) && (
          <section>
            <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">End-of-week test</h2>
            {testJob ? (
              <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
                <div className="flex items-center gap-2 font-semibold">
                  <ClipboardCheck className="size-4 text-accent" /> Writing the end-of-week test <Dots />
                </div>
                <p className="mt-1 text-[0.9rem] text-muted">Multiple choice across the whole week. You can leave this page; it keeps going.</p>
                <div className="mt-4">
                  <JobLive job={testJob} />
                </div>
              </div>
            ) : w.test ? (
              <div className={cx('flex flex-wrap items-center gap-3 rounded-xl border bg-surface px-5 py-4', testState.part ? 'border-accent/50' : 'border-line')}>
                <ClipboardCheck className={cx('size-5', testState.part ? 'text-accent' : 'text-muted')} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {w.test.questions.length} multiple-choice questions · {WEEK_TEST_INFO[w.test.difficulty].label}
                  </div>
                  <div className="text-[0.88rem] text-muted">
                    {testState.part && (
                      <span className="font-semibold text-accent">
                        Part way through: {testState.part.answered} of {testState.part.of} answered{w.test.best ? ' · ' : ''}
                      </span>
                    )}
                    {w.test.best
                      ? `Best ${w.test.best.score}/${w.test.best.total} (${Math.round((w.test.best.score / Math.max(1, w.test.best.total)) * 100)}%)${w.test.last && w.test.last.at !== w.test.best.at ? ` · last time ${w.test.last.score}/${w.test.last.total}` : ''}`
                      : testState.part
                        ? ''
                        : 'Across every topic of the week. Take it from memory once you’ve studied them.'}
                  </div>
                  {(testState.toRevise > 0 || testState.lastGo) && (
                    <div className="mt-1 flex flex-wrap gap-x-3 text-[0.86rem]">
                      {testState.lastGo && (
                        <button className="font-medium text-accent hover:underline" onClick={() => go({ name: 'weektest', courseId: c.id, weekId: w.id, attemptId: testState.lastGo!.id })}>
                          Go over your last go
                        </button>
                      )}
                      {testState.toRevise > 0 && (
                        <button className="font-medium text-warn hover:underline" onClick={() => go({ name: 'coursetest', courseId: c.id, tab: 'revise', testId: weekTestId(w.id) })}>
                          {testState.toRevise} to revise
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <Button size="sm" variant={testState.part || !w.test.best ? 'primary' : 'soft'} onClick={() => go({ name: 'weektest', courseId: c.id, weekId: w.id })}>
                  {testState.part ? 'Carry on' : w.test.best ? 'Take it again' : 'Take the test'}
                </Button>
                {canWriteTest && (
                  <Button size="sm" variant="ghost" onClick={() => void writeWeekTest(w).then((ok) => ok && reload())} title="New questions, at the same or another difficulty">
                    <RefreshCw className="size-4" /> Write again
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line px-5 py-4">
                <ClipboardCheck className="size-5 text-muted" />
                <div className="min-w-0 flex-1 text-[0.9rem] text-muted">Test yourself on the whole week: multiple choice only, easy, medium or hard. Optional, one AI call.</div>
                <Button size="sm" variant="soft" onClick={() => void writeWeekTest(w).then((ok) => ok && reload())}>
                  Write a test…
                </Button>
              </div>
            )}
          </section>
        )}

        {(w.walkthrough || walkJob || (coding && (w.topics.length > 0 || w.files.length > 0))) && (
          <section>
            <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">Coding walkthrough</h2>
            {walkJob ? (
              <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-5">
                <div className="flex items-center gap-2 font-semibold">
                  <CodeXml className="size-4 text-accent" /> Writing the coding walkthrough <Dots />
                </div>
                <p className="mt-1 text-[0.9rem] text-muted">Step by step through the week’s code, with exercises. You can leave this page; it keeps going.</p>
                <div className="mt-4">
                  <JobLive job={walkJob} />
                </div>
              </div>
            ) : w.walkthrough ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4" data-walkthrough-card>
                <CodeXml className="size-5 text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {w.walkthrough.title || 'Coding walkthrough'}
                    {w.walkthrough.language && <span className="font-normal text-muted"> · {w.walkthrough.language}</span>}
                  </div>
                  <div className="text-[0.88rem] text-muted">
                    {w.walkthrough.progress.done.length >= w.walkthrough.steps.length
                      ? `All ${w.walkthrough.steps.length} steps done.`
                      : w.walkthrough.progress.done.length
                        ? `${w.walkthrough.progress.done.length} of ${w.walkthrough.steps.length} steps done.`
                        : `${w.walkthrough.steps.length} steps: each explains a bit of code, then you write some yourself.`}
                  </div>
                </div>
                <Button size="sm" variant={w.walkthrough.progress.done.length ? 'soft' : 'primary'} onClick={() => go({ name: 'walkthrough', courseId: c.id, weekId: w.id })}>
                  {w.walkthrough.progress.done.length >= w.walkthrough.steps.length ? 'Go through it again' : w.walkthrough.progress.done.length ? 'Carry on' : 'Start'}
                </Button>
                {canWriteWalk && (
                  <Button size="sm" variant="ghost" onClick={() => setWalkAsk(true)} title="New steps and exercises">
                    <RefreshCw className="size-4" /> Write again
                  </Button>
                )}
                {!w.private && !c.private && (
                  <Button size="sm" variant="ghost" onClick={() => void shareWalkthroughToMarket(w)} title="Add it to this week on the marketplace, for everyone who has the week (when it has no walkthrough there yet)">
                    <Store className="size-4" /> Put on marketplace
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line px-5 py-4">
                <CodeXml className="size-5 text-muted" />
                <div className="min-w-0 flex-1 text-[0.9rem] text-muted">
                  A walkthrough of this week’s code, in the language the slides use, like a W3Schools tutorial: each step explains and shows some code, then you write, fill in, fix or predict code yourself, or write small pieces from scratch, and it’s checked. One AI call.
                </div>
                {canWriteWalk && (
                  <Button size="sm" variant="soft" onClick={() => setWalkAsk(true)}>
                    Coding walkthrough…
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
        {walkAsk && <WalkthroughModal of={w} onClose={(started) => (setWalkAsk(false), started && reload())} />}
        {topicWalkAsk && <WalkthroughModal of={topicWalk(topicWalkAsk)} onClose={(started) => (setTopicWalkAsk(null), started && reload())} />}

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[1.1rem] font-semibold tracking-tight">Files</h2>
            {!planning && (
              <span className="flex items-center gap-2">
                <span className="hidden text-[0.82rem] text-muted sm:inline">or drop files (or a shared week) on this page</span>
                <Button size="sm" variant="ghost" onClick={addFiles}>
                  <Plus className="size-4" /> Add files
                </Button>
              </span>
            )}
          </div>
          {w.files.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {w.files.map((f) => (
                <FileRow key={f.id} f={f} canRemove={!planning} reload={reload} />
              ))}
            </ul>
          ) : (
            <button onClick={addFiles} className="flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed border-line px-5 py-6 text-center transition-colors hover:border-accent">
              <Upload className="size-5 text-muted" />
              <span className="font-semibold">{reading ? 'Add readings (optional)' : `Add ${w.label}’s files`}</span>
              <span className="text-[0.88rem] text-muted">Slides, lecture transcripts, readings or pictures{IS_MOBILE ? '. They go to your computer.' : ', or a week a friend shared. Click, or drop them anywhere on this page.'}</span>
            </button>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-[1.1rem] font-semibold tracking-tight">Flashcards</h2>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4">
            <Layers className="size-5 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                {w.card_count} card{w.card_count === 1 ? '' : 's'} in {c.name} · {w.label}
              </div>
              <div className="text-[0.88rem] text-muted">Recall cards from this week’s topics, plus any you’ve imported or added.</div>
            </div>
            {w.deck_id && w.card_count > 0 && (
              <Button size="sm" variant="soft" onClick={() => go({ name: 'flashcards', deckId: w.deck_id!, mode: 'due' })}>
                Review due
              </Button>
            )}
            {w.deck_id && w.card_count > 0 && (
              <Button size="sm" variant="ghost" onClick={() => void chooseReviewAll(w.deck_id!)} title="Every card in this week, in order or shuffled. Your place is saved.">
                Review all
              </Button>
            )}
            {w.deck_id && !!wrong && (
              <Button size="sm" variant="ghost" className="text-bad" onClick={() => go({ name: 'flashcards', deckId: w.deck_id!, mode: 'wrong' })} title="Cards you said you didn’t know and haven’t got right since">
                Review wrong · {wrong}
              </Button>
            )}
            {w.card_count > 1 && (
              <Button size="sm" variant="ghost" onClick={() => setTrim({ title: w.label, cut: true })} title="Keep only the key content: pick how far to cut, then check the list before anything goes">
                <Scissors className="size-4" /> Cut down…
              </Button>
            )}
            {w.deck_id && (
              <Button size="sm" variant="ghost" onClick={() => go({ name: 'deck', id: w.deck_id! })}>
                Open deck
              </Button>
            )}
          </div>
        </section>
      </div>

      {(prev || next) && (
        <nav className="mt-10 flex items-center justify-between gap-3 border-t border-line pt-5">
          {prev ? (
            <Button variant="ghost" onClick={() => go({ name: 'week', courseId: c.id, weekId: prev.id })}>
              <ChevronLeft className="size-4" /> {prev.label}
            </Button>
          ) : (
            <span />
          )}
          {next && (
            <Button variant="ghost" onClick={() => go({ name: 'week', courseId: c.id, weekId: next.id })}>
              {next.label} <ChevronRight className="size-4" />
            </Button>
          )}
        </nav>
      )}
      <AddNotesModal open={addingNotes} onClose={() => setAddingNotes(false)} week={w} onStarted={reload} />
      {trim && (
        <TrimCardsModal
          weekId={w.id}
          topicId={trim.topicId}
          title={trim.title}
          cut={trim.cut}
          cards={w.card_count}
          onClose={() => {
            setTrim(null)
            reload()
          }}
        />
      )}
    </Shell>
  )
}

const fileIcon = (name: string) => {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (ext === '.pptx') return Presentation
  if (ext === '.vtt' || ext === '.srt') return Captions
  return FileText
}

function FileRow({ f, canRemove, reload }: { f: CourseFile; canRemove: boolean; reload: () => void }) {
  const Icon = fileIcon(f.name)
  const open = (reveal: boolean) => api.courses.openFile({ fileId: f.id, reveal }).catch((e) => toast(errorText(e), 'bad'))
  const remove = async () => {
    if (!(await confirmDialog(`Remove ${f.name}?`, 'Topics already written from it stay as they are.', { confirmText: 'Remove' }))) return
    await api.courses.removeFile({ fileId: f.id }).then(reload, (e) => toast(errorText(e), 'bad'))
  }
  // The files themselves stay on the computer.
  if (IS_MOBILE)
    return (
      <li className="flex items-center gap-3 px-4 py-3">
        <Icon className="size-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate">{f.name}</span>
        {f.pages ? <span className="shrink-0 text-[0.85rem] text-muted">{f.pages} pages</span> : null}
        {canRemove && (
          <Button size="icon" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => void remove()}>
            <X className="size-4" />
          </Button>
        )}
      </li>
    )
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <Icon className="size-4 shrink-0 text-muted" />
      <button className="min-w-0 flex-1 truncate text-left hover:text-accent" onClick={() => void open(false)} title={`Open ${f.name}`}>
        {f.name}
      </button>
      {f.pages ? <span className="shrink-0 text-[0.85rem] text-muted">{f.pages} pages</span> : null}
      <Button size="icon" variant="ghost" onClick={() => void open(true)} aria-label={`Show ${f.name} in its folder`} title="Show in folder">
        <FolderOpen className="size-4" />
      </Button>
      {canRemove && (
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Remove ${f.name}`}
          title="Remove from the course"
          onClick={() => void remove()}
        >
          <X className="size-4" />
        </Button>
      )}
    </li>
  )
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/**
 * Which level of detail a week's topics are shown at (null: all of them), kept
 * per week on this device.
 */
function useWeekDepth(weekId: string): [NoteLevel | null, (l: NoteLevel | null) => void] {
  const key = `sw.weekDepth.${weekId}`
  const read = (): NoteLevel | null => {
    try {
      const v = localStorage.getItem(key)
      return v && isNoteLevel(v) ? v : null
    } catch {
      return null
    }
  }
  const [depth, setDepth] = useState<NoteLevel | null>(read)
  useEffect(() => setDepth(read()), [weekId])
  const set = (l: NoteLevel | null) => {
    setDepth(l)
    try {
      if (l) localStorage.setItem(key, l)
      else localStorage.removeItem(key)
    } catch {
      /* storage unavailable: just for now */
    }
  }
  return [depth, set]
}

/** `n`: its place in the week (1-based), whatever its key says after merging. */
function TopicRow({ t, n, write, canWalk, onWalk, saveNote, reload, onTrim }: { t: Topic; n: number; write: (topics: Topic[]) => void; canWalk: boolean; onWalk: () => void; saveNote: (t: Topic) => void; reload: () => void; onTrim: () => void }) {
  const go = useStore((s) => s.go)
  const offline = useStore((s) => s.offline)
  const job = useRunningJob('course_topic', 'topicId', t.id)
  const walkJob = useRunningJob('course_walkthrough', 'topicId', t.id)
  const handoutJob = useRunningJob('course_handout', 'topicId', t.id)
  const sheet = t.handout ? handoutProgress(t.handout) : null
  const finished = t.handout ? handoutFinished({ ...t.handout, results: t.handout.results ?? {} }) : null
  const walk = t.walkthrough
  const walkItem = (close: () => void) =>
    canWalk &&
    !walkJob && (
      <MenuItem icon={<CodeXml className="size-4" />} onClick={() => (close(), onWalk())}>
        {walk ? 'Coding walkthrough again…' : 'Coding walkthrough…'}
      </MenuItem>
    )
  // Removing one is asked first: its exercises and how far you got go.
  const removeWalk = async () => {
    if (!(await confirmDialog('Remove this topic’s coding walkthrough?', 'Its notes, questions and recall cards stay.', { confirmText: 'Remove', danger: true }))) return
    await api.courses.deleteWalkthrough({ weekId: t.week_id, topicId: t.id }).catch((e) => toast(errorText(e), 'bad'))
    reload()
  }
  // The last write of this topic since the app started, for its share of the 5-hour limit.
  // As text, so the row only re-renders when it changes (not with every job's progress).
  const usage = useStore((s) => {
    const pu = s.jobs.find((j) => j.kind === 'course_topic' && j.status === 'done' && j.meta?.topicId === t.id)?.planUsage
    return pu ? `${pu.measuring ? 'm' : ''}|${planUsageText(pu, true) ?? ''}|${planUsageText(pu) ?? ''}` : ''
  })
  const [measuring, used, usedLong] = usage ? [usage.startsWith('m'), usage.split('|')[1] || null, usage.split('|')[2]] : [false, null, '']
  // Not written yet: roughly what writing it will take, from what sections have taken before.
  const rate = useUsageRate()
  const estimate = estimateText(topicSections(t), rate, true)
  const writing = t.status === 'writing' || !!job
  const ready = t.status === 'ready' && !!t.content
  const [open, setOpen] = useState(ready)
  const p = t.progress
  // Until you've had your go or done the topic, this takes the Test button's place (the full test is in the menu).
  const knowIt = offerKnowCheck(t, offline)
  const headings = ready ? t.content!.sections.map((s) => s.heading) : t.plan.sections
  // Added by "Add new notes": sections you haven't reviewed yet, or a whole new topic.
  const fresh = new Set(unreviewedSections(t))
  // Mark it complete without going through it (you know it already), or not complete again.
  // Either way, Undo puts back exactly where you were.
  const setDone = async (done: boolean) => {
    const before = p
    const after = done ? { ...p, done: true, marked: true, section: t.content?.sections.length ?? p.section, step: null } : { ...p, done: false, marked: false, section: 0, step: null }
    try {
      await api.courses.progress({ topicId: t.id, progress: after })
      reload()
      toast(done ? 'Marked as complete' : 'Marked as not complete', 'good', {
        label: 'Undo',
        run: () => void api.courses.progress({ topicId: t.id, progress: before }).then(reload, (e) => toast(errorText(e), 'bad'))
      })
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <li className="rounded-xl border border-line bg-surface transition-[border-color,box-shadow] duration-300 ease-out-soft hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 sm:gap-x-4 sm:px-5 sm:py-4">
        {ready ? (
          <button
            type="button"
            onClick={() => void setDone(!p.done)}
            aria-pressed={p.done}
            aria-label={p.done ? 'Mark as not complete' : 'Mark as complete'}
            title={p.done ? 'Complete. Click to mark as not complete' : 'Mark as complete'}
            className={cx(
              'group/done grid size-8 shrink-0 place-items-center rounded-full text-[0.9rem] font-semibold transition-colors duration-300 sm:size-9',
              p.done ? 'bg-good text-white hover:bg-good/80' : 'bg-surface-2 hover:bg-good/15 hover:text-good'
            )}
          >
            {p.done ? (
              <CheckCircle2 className="size-5" />
            ) : (
              <>
                <span className="group-hover/done:hidden">{n}</span>
                <Check className="hidden size-4 group-hover/done:block" />
              </>
            )}
          </button>
        ) : (
          <div className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-[0.9rem] font-semibold sm:size-9">{n}</div>
        )}
        <button className="min-w-[min(12rem,100%)] flex-1 text-left" onClick={() => headings.length && setOpen((v) => !v)} aria-expanded={open}>
          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
            {t.content?.title ?? t.plan.title}
            {headings.length > 0 && <ChevronDown className={cx('size-4 shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />}
            {fresh.size > 0 && <NewPill title="Added since you studied this topic. Continue picks up at the first new section.">{fresh.size} new section{fresh.size === 1 ? '' : 's'}</NewPill>}
            {!ready && t.plan.added && <NewPill title="A topic from notes you added later">New topic</NewPill>}
          </div>
          <div className="truncate text-[0.88rem] text-muted">{t.content?.goal ?? t.plan.goal}</div>
          {writing && !job && (
            <div className="mt-1 flex items-center gap-1.5 text-[0.85rem] text-accent">
              <Sparkles className="size-3.5" /> Writing…
            </div>
          )}
          {t.error && !writing && showError(t) && (
            <div className="mt-1 flex items-center gap-1.5 text-[0.85rem] text-bad">
              <span className="min-w-0">{t.status === 'ready' ? `Last write didn’t finish: ${t.error}` : t.error}</span>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => (e.stopPropagation(), void api.courses.dismissError({ topicId: t.id }).then(reload))}
                onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), void api.courses.dismissError({ topicId: t.id }).then(reload))}
                className="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-surface-2 hover:text-ink"
                aria-label="Dismiss"
                title="Dismiss this warning"
              >
                <X className="size-3.5" />
              </span>
            </div>
          )}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-2 text-[0.85rem] text-muted">
          <StruggleMark on={t.struggling} label={t.content?.title ?? t.plan.title} onChange={(v) => void markTopicStruggling(t.id, v).then((ok) => ok && reload())} />
          {t.plan.minutes > 0 && (
            <span className="hidden items-center gap-1 sm:flex">
              <Clock className="size-3.5" /> {t.plan.minutes} min
            </span>
          )}
          {!job && !ready && !writing && estimate && (
            <span className="hidden text-[0.8rem] sm:inline" title={`Writing its ${topicSections(t)} section${topicSections(t) === 1 ? '' : 's'} should use ${estimateText(topicSections(t), rate)}${guessNote(rate)}`}>
              ≈ {estimate.replace(/^about /, '')}
            </span>
          )}
          {!job && measuring && <span className="text-[0.8rem]">Measuring usage…</span>}
          {!job && used && (
            <span className="hidden text-[0.8rem] sm:inline" title={`Writing this topic used ${usedLong}`}>
              Used {used}
            </span>
          )}
          {p.checkTotal ? (
            <Pill tone={p.checkScore != null && p.checkScore / p.checkTotal >= 0.8 ? 'good' : 'warn'}>
              Test {p.checkScore}/{p.checkTotal}
            </Pill>
          ) : null}
          {ready ? (
            <>
              <Button size="sm" variant={p.done ? 'ghost' : 'soft'} onClick={() => go({ name: 'topic', id: t.id })}>
                {p.done ? <RotateCcw className="size-4" /> : <Play className="size-4" />} {p.done ? 'Again' : p.section > 0 || p.step ? 'Continue' : 'Start'}
              </Button>
              {knowIt ? (
                <Button size="sm" variant="ghost" onClick={() => go({ name: 'topic', id: t.id, known: true })} title="Already know this? A few harder questions. Get most of them right and it’s ticked off.">
                  <CircleCheckBig className="size-4" /> Already know it?
                </Button>
              ) : !!t.content?.check.length && (
                <Button size="sm" variant="ghost" onClick={() => go({ name: 'topic', id: t.id, test: true })} title={`Topic test: ${t.content.check.length} questions, from memory`}>
                  <ClipboardCheck className="size-4" /> Test
                </Button>
              )}
              <Menu
                trigger={(openMenu) => (
                  <Button size="icon" variant="ghost" onClick={openMenu} aria-label="Topic options">
                    <MoreHorizontal className="size-4" />
                  </Button>
                )}
              >
                {(close) => (
                  <>
                    <MenuItem icon={<NotebookPen className="size-4" />} onClick={() => (close(), void saveNote(t))}>
                      Open notes
                    </MenuItem>
                    {knowIt && !!t.content?.check.length && (
                      <MenuItem icon={<ClipboardCheck className="size-4" />} onClick={() => (close(), go({ name: 'topic', id: t.id, test: true }))}>
                        Take the full topic test
                      </MenuItem>
                    )}
                    <MenuItem icon={p.done ? <CircleDashed className="size-4" /> : <CircleCheckBig className="size-4" />} onClick={() => (close(), void setDone(!p.done))}>
                      {p.done ? 'Mark as not complete' : 'Mark as complete'}
                    </MenuItem>
                    <MenuItem icon={<RotateCcw className="size-4" />} onClick={() => (close(), void api.courses.resetProgress({ topicId: t.id }).then(reload))}>
                      Reset progress
                    </MenuItem>
                    {t.card_count > 0 && (
                      <MenuItem icon={<Scissors className="size-4" />} onClick={() => (close(), onTrim())}>
                        Trim its recall cards…
                      </MenuItem>
                    )}
                    <MenuItem icon={<Layers className="size-4" />} onClick={() => (close(), write([t]))}>
                      Write at another level…
                    </MenuItem>
                    {walkItem(close)}
                    {walk && (
                      <MenuItem icon={<X className="size-4" />} onClick={() => (close(), void removeWalk())}>
                        Remove coding walkthrough
                      </MenuItem>
                    )}
                    <MenuItem
                      icon={<RefreshCw className="size-4" />}
                      onClick={async () => {
                        close()
                        const lvl = NOTE_LEVEL_INFO[t.level].inline
                        const note = t.levels.length > 1 ? `Only the ${lvl} notes are replaced; your other levels and the recall cards stay.` : 'You get new notes and questions, and its recall cards are replaced (with their review history).'
                        if (await confirmDialog(`Write the ${lvl} notes again?`, note, { confirmText: 'Rewrite', danger: true })) {
                          try {
                            await api.courses.write({ topicIds: [t.id], levels: [t.level] })
                            reload()
                          } catch (e) {
                            toast(errorText(e), 'bad')
                          }
                        }
                      }}
                    >
                      Write again
                    </MenuItem>
                  </>
                )}
              </Menu>
            </>
          ) : (
            !writing && (
              <>
                <Button size="sm" variant="soft" onClick={() => write([t])}>
                  <Sparkles className="size-4" /> {t.status === 'error' ? 'Try again' : 'Write'}
                </Button>
                {canWalk && !walkJob && (
                  <Menu
                    trigger={(openMenu) => (
                      <Button size="icon" variant="ghost" onClick={openMenu} aria-label="Topic options">
                        <MoreHorizontal className="size-4" />
                      </Button>
                    )}
                  >
                    {(close) => (
                      <>
                        {walkItem(close)}
                        {walk && (
                          <MenuItem icon={<X className="size-4" />} onClick={() => (close(), void removeWalk())}>
                            Remove coding walkthrough
                          </MenuItem>
                        )}
                      </>
                    )}
                  </Menu>
                )}
              </>
            )
          )}
          {job && (
            <Button size="sm" variant="ghost" onClick={() => api.jobs.cancel({ id: job.id })}>
              Cancel
            </Button>
          )}
        </div>
        {ready && !writing && (
          <div className="flex basis-full flex-wrap items-center gap-2 sm:pl-13">
            <span className="text-[0.8rem] text-muted">Notes:</span>
            {t.levels.length > 1 ? (
              <Segmented
                value={t.level}
                onChange={(l) => void switchLevel(t, l).then((x) => x && reload())}
                options={t.levels.map((l) => ({ value: l, label: NOTE_LEVEL_INFO[l].label }))}
              />
            ) : (
              <Pill tone="accent">{NOTE_LEVEL_INFO[t.level].label}</Pill>
            )}
            {!t.levels.includes('quick') && (
              <Button size="sm" variant="ghost" onClick={() => void writeQuickReview([t], t.content?.title ?? t.plan.title).then((ok) => ok && reload())} title="Just the main ideas, in about a third of the time. Saved alongside these; publishing the week includes both.">
                <Zap className="size-3.5" /> Add a quick review
              </Button>
            )}
            {!t.handout && !handoutJob && !IS_MOBILE && (
              <Button size="sm" variant="ghost" onClick={() => void writeHandouts([t], t.content?.title ?? t.plan.title).then((ok) => ok && reload())} title="Short notes and questions to do on paper or in Goodnotes, marked as you go. Full answers at the back.">
                <FileText className="size-3.5" /> Add a handout
              </Button>
            )}
          </div>
        )}
        {sheet && !handoutJob && (
          <div className="flex basis-full flex-wrap items-center gap-2 sm:pl-13" data-topic-handout>
            <FileText className="size-4 text-muted" />
            <span className="text-[0.86rem] text-muted">
              Handout · {!sheet.total ? 'you know it already' : sheet.right >= sheet.total ? 'all right' : `${sheet.right} of ${sheet.total} questions right`}
              {sheet.tried > 0 && !finished && ` · ${sheet.total - sheet.tried} still to try`}
              {finished && finished.level !== 'good' && <span className={cx('font-medium', finished.level === 'weak' ? 'text-bad' : 'text-warn')}> · {finished.percent}% of the marks: worth another go</span>}
            </span>
            <Button size="sm" variant="ghost" onClick={() => go({ name: 'handout', topicId: t.id })}>
              <Play className="size-3.5" /> {sheet.right >= sheet.total ? 'Go over it' : finished ? 'Try it again' : sheet.tried || [...Object.values(t.handout?.ticks ?? {}), ...Object.values(t.handout?.known ?? {})].some((x) => x.on) ? 'Carry on' : 'Open the handout'}
            </Button>
          </div>
        )}
        {handoutJob && (
          <div className="basis-full sm:pl-13">
            <div className="mb-2 flex items-center gap-1.5 text-[0.85rem] text-accent">
              <FileText className="size-3.5" /> Writing its handout <Dots />
            </div>
            <JobLive job={handoutJob} />
          </div>
        )}
        {walk && !walkJob && (
          <div className="flex basis-full flex-wrap items-center gap-2 sm:pl-13" data-topic-walkthrough>
            <CodeXml className="size-4 text-muted" />
            <span className="text-[0.86rem] text-muted">
              Coding walkthrough{walk.language ? ` · ${walk.language}` : ''} · {walk.progress.done.length >= walk.steps.length ? 'all done' : `${walk.progress.done.length} of ${walk.steps.length} steps done`}
            </span>
            <Button size="sm" variant="ghost" onClick={() => go({ name: 'walkthrough', courseId: t.course_id, weekId: t.week_id, topicId: t.id })}>
              <Play className="size-3.5" /> {walk.progress.done.length >= walk.steps.length ? 'Go through it again' : walk.progress.done.length ? 'Carry on coding' : 'Start coding'}
            </Button>
          </div>
        )}
        {walkJob && (
          <div className="basis-full sm:pl-13">
            <div className="mb-2 flex items-center gap-1.5 text-[0.85rem] text-accent">
              <CodeXml className="size-3.5" /> Writing its coding walkthrough <Dots />
            </div>
            <JobLive job={walkJob} />
          </div>
        )}
        {job && (
          <div className="basis-full pl-13">
            <JobLive job={job} />
          </div>
        )}
      </div>
      {open && headings.length > 0 && (
        <ol className="flex flex-col border-t border-line px-2 py-2 sm:pl-14">
          {headings.map((h, i) => {
            const passed = p.done || p.section > i
            return (
              <li key={i}>
                {ready ? (
                  <button
                    onClick={() => go({ name: 'topic', id: t.id, section: i })}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[0.92rem] transition-colors hover:bg-surface-2"
                    title={`Review “${h}”`}
                  >
                    {passed ? <CheckCircle2 className="size-4 shrink-0 text-good" /> : <span className="grid size-4 shrink-0 place-items-center text-[0.75rem] text-muted tabular">{i + 1}</span>}
                    <span className="min-w-0 flex-1 truncate">{h}</span>
                    {fresh.has(i) && <NewPill title="Added since you studied this topic: not reviewed yet">New</NewPill>}
                    <ChevronRight className="size-3.5 shrink-0 text-muted" />
                  </button>
                ) : (
                  <div className="flex items-center gap-2.5 px-3 py-1.5 text-[0.92rem] text-muted">
                    <span className="grid size-4 shrink-0 place-items-center text-[0.75rem] tabular">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{h}</span>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </li>
  )
}

/** Marks what was added by "Add new notes" and isn't reviewed yet. */
function NewPill({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-px text-[0.72rem] font-semibold text-accent-ink">
      <Sparkles className="size-3" /> {children}
    </span>
  )
}

/** Write (or write again) a week's or a topic's coding walkthrough, with anything to focus on. */
function WalkthroughModal({ of, onClose }: { of: WalkFor; onClose: (started: boolean) => void }) {
  const [instructions, setInstructions] = useState('')
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    const ok = await writeWalkthrough(of, instructions)
    setBusy(false)
    if (ok) onClose(true)
  }
  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title={of.walkthrough ? `Write ${of.label}’s walkthrough again` : `Coding walkthrough for ${of.label}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void start()} disabled={busy}>
            {of.walkthrough ? 'Write it again' : 'Write walkthrough'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[0.92rem] text-muted">
          Claude goes through the {of.topicId ? 'topic' : 'week'}’s code step by step, in the language the slides use, like a W3Schools chapter. Each step explains one thing and shows a small example with what it prints, then gives you an exercise: write it yourself, fill in the blanks, fix the bug, predict the output or write a small piece from scratch, picked at random. Or switch to From scratch to do every step’s drills: small pieces of code from memory, like a print statement. Fill-in and predict are marked straight away; for code you write, the app checks the key parts and Claude can review it properly when you ask.
        </p>
        <Field label="Anything to focus on? (optional)" hint="It comes before the usual rules, e.g. “more on pointers”, “use the lab sheet’s examples”, “harder exercises”.">
          <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Leave empty for the usual walkthrough" />
        </Field>
      </div>
    </Modal>
  )
}
