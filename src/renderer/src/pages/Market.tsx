import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, BookOpen, Check, CheckCircle2, ChevronDown, ChevronRight, Download, FileText, Flag, ListChecks, ListPlus, Merge, RefreshCw, Search, Store, Trash2, Upload, Users, CodeXml, Zap, HandHeart } from 'lucide-react'
import { AUTO_TESTS_SETTING, authorsText, courseTestText, modelLabel, weekRanges, weeksByWeek, weeksNotPublished, type MarketCopy, type MarketCourse, type MarketCourseFull, type MarketCourseTest, type MarketSort, type MarketWeek, type WeekGroup, type WeekRequest } from '@shared/market'
import { NOTE_LEVELS, NOTE_LEVEL_INFO, isNoteLevel, weekNumber } from '@shared/course'
import { api, errorText } from '../lib/api'
import { addAllMarketCourseTests, addMarketCourseTest, marketTestRoute, addMarketWeek, testText, copyText, downloadMarketCourse, downloadMyWeeks, isOutdated, levelCounts, marketCopies, modelsText, publishAllToMarket, updateMarketWeek, updateMarketWeeks, weekSummary } from '../lib/market'
import { askText, chooseDialog, confirmDialog } from '../lib/dialogs'
import { canMergeNow } from '../lib/courseFlows'
import { toast, useStore } from '../lib/store'
import { Shell, PageTitle } from '../components/Shell'
import { IS_MOBILE, IS_SITE } from '../lib/platform'
import { newsCount, newsForMarketCourse, refreshMarketNews, seeMarketNews, useMarketNews } from '../lib/marketNews'
import { SiteSignIn } from '../components/PhoneSync'
import { MarketSetup } from '../components/MarketSetup'
import { DonateBanner, FinishButton, MissingWeeksTab, RequestsView, WeekStrip } from '../components/MarketRequests'
import { Button, Card, Empty, Input, Menu, MenuItem, Pill, Segmented, Spinner, Toggle, cx } from '../components/ui'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function BackToCourses() {
  const go = useStore((s) => s.go)
  return (
    <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => go({ name: 'courses' })}>
      <ArrowLeft className="size-3.5" /> Courses
    </button>
  )
}

/** Courses other people have generated, and the weeks in each. */
export function Market({ courseId }: { courseId?: string }) {
  const [ready, setReady] = useState<boolean | null>(null)
  const check = () =>
    void api.market
      .status()
      .then((s) => setReady(!!s.url && s.hasKey))
      .catch(() => setReady(false))
  useEffect(check, [])
  if (ready === null) return null
  if (!ready)
    return (
      <Shell>
        <PageTitle eyebrow={<BackToCourses />} title="Marketplace">Courses other people have made in Studywise. Add a week to your own course without generating anything.</PageTitle>
        <div className="max-w-2xl">
          {IS_SITE ? (
            <SiteSignIn onDone={check} />
          ) : IS_MOBILE ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-muted">The phone reaches the marketplace through your computer. Open Studywise there, connect it in Settings → Devices &amp; marketplace, and check your phone is paired.</p>
              <Button onClick={check}>Try again</Button>
            </div>
          ) : (
            <MarketSetup onConnected={check} />
          )}
        </div>
      </Shell>
    )
  return courseId ? <MarketCoursePage id={courseId} /> : <MarketList />
}

function MarketList() {
  const go = useStore((s) => s.go)
  const [view, setView] = useState<'all' | 'wanted' | 'missing' | 'mine'>('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<MarketSort>('recent')
  const [courses, setCourses] = useState<MarketCourse[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const missing = useMissingWeeks(view === 'all' ? courses : null)
  // What's new for courses you've added from the marketplace (looked at again each time you come here).
  const news = useMarketNews((s) => s.news)
  useEffect(() => void refreshMarketNews(), [])

  useEffect(() => {
    if (view !== 'all') return
    // Wait for typing to pause before searching; an older search answering late is ignored.
    let live = true
    const t = setTimeout(() => {
      api.market
        .courses({ q, sort })
        .then((c) => {
          if (!live) return
          setCourses(c)
          setError(null)
        })
        .catch((e) => live && setError(errorText(e)))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q, sort, view])

  return (
    <Shell>
      <PageTitle
        eyebrow={<BackToCourses />}
        title="Marketplace"
        actions={
          <>
            {/* Publishing sends the slides too, so it's done in the app (the website has none). */}
            {!IS_SITE && (
              <Button onClick={() => void publishAllToMarket()} title="Publish every week you’ve written, from all your courses">
                <Upload className="size-4" /> Publish all my courses
              </Button>
            )}
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: 'all', label: 'All courses' },
                { value: 'wanted', label: 'Wanted weeks' },
                { value: 'missing', label: 'Missing weeks' },
                { value: 'mine', label: 'Published by you' }
              ]}
            />
          </>
        }
      >
        Courses other people have made in Studywise, and which model wrote them. Add a week to one of your courses: nothing is generated, so it costs no tokens. To publish one of yours, open the week and use its ⋯ menu.
      </PageTitle>
      {view === 'mine' ? (
        <MyWeeks />
      ) : view === 'missing' ? (
        <MissingWeeksTab />
      ) : view === 'wanted' ? (
        <RequestsView />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="relative min-w-[16rem] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <Input autoFocus={!IS_MOBILE} className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search courses, modules, topics or people" />
            </div>
            <Segmented
              value={sort}
              onChange={setSort}
              options={[
                { value: 'recent', label: 'Recent' },
                { value: 'popular', label: 'Popular' }
              ]}
            />
          </div>
          {/* Always here: weeks people are waiting for (your usage can make them), and your own missing weeks. */}
          {!IS_SITE && <DonateBanner onWanted={() => setView('wanted')} onMissing={() => setView('missing')} />}
          {error && <div className="mb-4 rounded-lg bg-bad-soft px-3 py-2 text-[0.9rem] text-bad">{error}</div>}
          {!courses && !error && <Spinner />}
          {courses?.length === 0 && (
            <Empty icon={<Store className="size-8" />} title={q ? 'Nothing matches that' : 'Nothing published yet'}>
              {q ? 'Try the module code, or a topic from it.' : 'Publish one of your weeks from its ⋯ menu and it’ll be the first.'}
            </Empty>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {courses?.map((c) => (
              <Card key={c.id} onClick={() => go({ name: 'market', courseId: c.id })} className="flex flex-col gap-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[1.05rem] leading-snug font-semibold">{c.name}</h3>
                    {c.module && c.module !== c.name && <div className="text-[0.85rem] text-muted">{c.module}</div>}
                  </div>
                  <CardNews news={newsForMarketCourse(news, c.id)} />
                  {/* Its own clicks don't open the course. */}
                  <div onClick={(e) => e.stopPropagation()}>
                    <DownloadMenu course={c} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[0.85rem] text-muted">
                  <Users className="size-3.5" /> {authorsText(c.authors)}
                  {c.mine && <Pill tone="accent">Has your weeks</Pill>}
                </div>
                <div className="text-[0.88rem] text-muted">
                  {plural(c.weekCount, 'week')} · {plural(c.topicCount, 'topic')} · {plural(c.cardCount, 'flashcard')}
                </div>
                <MissingOnCard weeks={missing[c.id]} />
                <div className="flex flex-wrap gap-1.5">
                  {c.models.slice(0, 3).map((m) => (
                    <Pill key={`${m.provider}${m.model}${m.effort}`}>{modelLabel(m)}</Pill>
                  ))}
                  {!c.models.length && <Pill>Model not recorded</Pill>}
                </div>
                <div className="mt-auto text-[0.8rem] text-muted">
                  {plural(c.downloads, 'download')} · updated {when(c.updatedAt)}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </Shell>
  )
}

/** Missing weeks already worked out, by course and when it last changed, so coming back to the list is instant. */
const missingKnown = new Map<string, number[]>()

/** Each listed course's teaching weeks nobody has published. They come in a few courses at a time, after the cards show. */
function useMissingWeeks(courses: MarketCourse[] | null): Record<string, number[]> {
  const [map, setMap] = useState<Record<string, number[]>>({})
  useEffect(() => {
    if (!courses) return
    let live = true
    const key = (c: MarketCourse) => `${c.id}|${c.updatedAt}|${c.weekCount}|${(c.noContent ?? []).join(',')}`
    setMap(Object.fromEntries(courses.filter((c) => missingKnown.has(key(c))).map((c) => [c.id, missingKnown.get(key(c))!])))
    const todo = courses.filter((c) => !missingKnown.has(key(c)))
    const next = async () => {
      for (let c = todo.shift(); c && live; c = todo.shift()) {
        // A course that can't be read just doesn't say.
        const full = await api.market.course({ id: c.id }).catch(() => null)
        if (!full) continue
        const weeks = weeksNotPublished(full.weeks, full.noContent)
        missingKnown.set(key(c), weeks)
        if (live) setMap((m) => ({ ...m, [full.id]: weeks }))
      }
    }
    for (let i = 0; i < 4; i++) void next()
    return () => {
      live = false
    }
  }, [courses])
  return map
}

/** On a course's card: the weeks nobody has published yet. */
function MissingOnCard({ weeks }: { weeks: number[] | undefined }) {
  if (!weeks) return null
  return weeks.length ? (
    <div className="text-[0.88rem] text-warn" data-missing-weeks title="Teaching weeks nobody has published yet. Open the course to ask for one.">
      Missing {weeks.length === 1 ? 'week' : 'weeks'} {weekRanges(weeks)}
    </div>
  ) : (
    <div className="flex items-center gap-1 text-[0.88rem] text-good" data-missing-weeks>
      <Check className="size-3.5" /> Every week is here
    </div>
  )
}

function MarketCoursePage({ id }: { id: string }) {
  const go = useStore((s) => s.go)
  const [c, setC] = useState<MarketCourseFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const copies = useCopies()
  const load = () =>
    api.market
      .course({ id })
      .then(setC)
      .catch((e) => setError(errorText(e)))
  // Requests to finish its weeks' unwritten topics, by week; and for coding walkthroughs of them, by `walk:${weekId}`.
  const [finish, setFinish] = useState<Record<string, WeekRequest>>({})
  const loadFinish = () =>
    void api.market
      .requests({ courseId: id })
      .then((rs) => setFinish(Object.fromEntries(rs.filter((r) => (r.kind === 'write' || r.kind === 'walk') && r.status === 'open' && r.weekId).map((r) => [r.kind === 'walk' ? `walk:${r.weekId}` : r.weekId!, r]))))
      .catch(() => setFinish({}))
  // Again when the library changes, e.g. after merging copies of a week.
  const version = useStore((s) => s.version)
  useEffect(() => void load(), [id, version])
  useEffect(loadFinish, [id, version])
  // What was new here when you opened it stays marked while you're here; opening it counts as seeing it.
  const [fresh] = useState(() => new Set(newsForMarketCourse(useMarketNews.getState().news, id)?.newWeeks.map((w) => w.id) ?? []))
  useEffect(() => void seeMarketNews(id), [id])
  const added = () => {
    copies.reload()
    void refreshMarketNews()
  }

  const back = (
    <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => go({ name: 'market' })}>
      <ArrowLeft className="size-3.5" /> Marketplace
    </button>
  )
  if (error)
    return (
      <Shell>
        <PageTitle eyebrow={back} title="Course" />
        <div className="rounded-lg bg-bad-soft px-3 py-2 text-[0.9rem] text-bad">{error}</div>
      </Shell>
    )
  if (!c) return null
  return (
    <Shell>
      <PageTitle
        eyebrow={back}
        title={c.name}
        actions={
          <>
            <UpdateAllButton weeks={c.weeks} copies={copies.map} onDone={copies.reload} />
            <DownloadButtons onDownload={(mode) => void downloadMarketCourse(c, mode)} />
          </>
        }
      >
        <span>
          Weeks by {authorsText(c.authors)}
          {c.module && c.module !== c.name ? ` · ${c.module}` : ''}
          {c.level ? ` · for ${c.level}` : ''} · {plural(c.weekCount, 'week')} · {plural(c.topicCount, 'topic')} · {plural(c.downloads, 'download')}
        </span>
        <div className="mt-1.5 text-[0.88rem]">Written with {modelsText(c.models)}</div>
      </PageTitle>
      <WeekStrip course={c} weeks={c.weeks} onChange={() => void load()} />
      <div className="flex flex-col gap-3">
        {weeksByWeek(c.weeks).map((g) =>
          g.versions.length === 1 ? (
            <WeekRow key={g.versions[0].id} w={g.versions[0]} copy={copies.map[g.versions[0].id]} isNew={fresh.has(g.versions[0].id)} onAdded={added} onRemoved={load} finish={finish} onAsked={loadFinish} handouts={c.handouts} />
          ) : (
            <WeekGroupRow key={g.key} g={g} copies={copies.map} fresh={fresh} onAdded={added} onRemoved={load} finish={finish} onAsked={loadFinish} handouts={c.handouts} />
          )
        )}
      </div>
      <CourseTestsSection course={c} copies={copies.map} onAdded={added} />
      <TestsSection weeks={c.weeks} copies={copies.map} onAdded={added} />
    </Shell>
  )
}

/**
 * Several people have generated the same week: one row for the week, with how
 * many people made it. Open it to see every version, each with its own Add.
 */
function WeekGroupRow({ g, copies, fresh, onAdded, onRemoved, finish, onAsked, handouts }: { g: WeekGroup<MarketWeek>; handouts?: boolean; copies: Record<string, MarketCopy>; fresh?: Set<string>; onAdded: () => void; onRemoved: () => void; finish?: Record<string, WeekRequest>; onAsked?: () => void }) {
  const [open, setOpen] = useState(false)
  const [merging, setMerging] = useState(false)
  const downloads = g.versions.reduce((n, v) => n + v.downloads, 0)
  const authors = [...new Set(g.versions.flatMap((v) => v.authors ?? [v.author]))]
  const merge = async () => {
    if (!(await canMergeNow())) return
    const ok = await confirmDialog(
      `Merge the ${g.versions.length} versions of ${g.title} into one?`,
      `Everything from each version goes into one week: every topic, every depth (quick, standard, in-depth…), every section, question and flashcard, and every file. Where versions cover the same thing, Claude combines their notes: every detail, example and explanation is kept and only repeated or reworded points are taken out, so nothing is shortened or summarised. Questions asked twice in other words are kept once; every other question stays. The merged week replaces these ${g.versions.length} versions on the marketplace for everyone, credited to ${authorsText(authors)}. Copies people already added stay as they are.`,
      { confirmText: 'Merge into one' }
    )
    if (!ok) return
    setMerging(true)
    try {
      await api.market.merge({ ids: g.versions.map((v) => v.id), label: `${g.title} (${g.versions.length} versions)` })
      toast(`Merging ${g.versions.length} versions of ${g.title}. You can follow it in Jobs.`, 'info')
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setMerging(false)
    }
  }
  const mine = g.versions.some((v) => v.mine)
  const models = [...new Set(g.versions.map((v) => v.writtenWith[0] && modelLabel(v.writtenWith[0])).filter(Boolean))]
  return (
    <div className="rounded-xl border border-line bg-surface">
      <button className="flex w-full flex-wrap items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="size-4 shrink-0 text-muted" /> : <ChevronRight className="size-4 shrink-0 text-muted" />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{g.title}</div>
          <div className="text-[0.86rem] text-muted">
            {plural(g.versions.length, 'version')} · {plural(downloads, 'download')}
            {models.length > 0 && ` · ${models.slice(0, 3).join(', ')}${models.length > 3 ? ` and ${models.length - 3} more` : ''}`}
          </div>
        </div>
        {mine && <Pill tone="accent">Includes yours</Pill>}
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[0.82rem] font-medium text-accent">
          <Users className="size-3.5" />
          {g.people} {g.people === 1 ? 'person' : 'people'} generated
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-line p-3">
          {/* Merging needs the AI: not on the website. */}
          {!IS_SITE && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5 text-[0.88rem]">
              <span className="min-w-0 flex-1 text-muted">Several versions of the same week? Merge them into one with everything from each, for everyone.</span>
              <Button size="sm" loading={merging} onClick={merge}>
                <Merge className="size-4" /> Merge into one
              </Button>
            </div>
          )}
          {g.versions.map((v) => (
            <WeekRow key={v.id} w={v} copy={copies[v.id]} isNew={fresh?.has(v.id)} onAdded={onAdded} onRemoved={onRemoved} finish={finish} onAsked={onAsked} handouts={handouts} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Marketplace weeks you already have here, reloaded after you add one. */
function useCopies(): { map: Record<string, MarketCopy>; reload: () => void } {
  const version = useStore((s) => s.version)
  const [map, setMap] = useState<Record<string, MarketCopy>>({})
  const reload = () => void marketCopies().then(setMap)
  // Again whenever your library changes (a download job adding weeks, say).
  useEffect(reload, [version])
  return { map, reload }
}

/** Update every week here that has a newer version than the one you added (shown only when there are any). */
function UpdateAllButton({ weeks, copies, onDone }: { weeks: MarketWeek[]; copies: Record<string, MarketCopy>; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const items = weeks.filter((w) => isOutdated(w, copies[w.id])).map((w) => ({ w, copy: copies[w.id] }))
  if (!items.length) return null
  return (
    <Button
      variant="primary"
      loading={busy}
      title="Bring your copies up to date, keeping your progress"
      onClick={async () => {
        setBusy(true)
        if (await updateMarketWeeks(items)) onDone()
        setBusy(false)
      }}
    >
      <RefreshCw className="size-4" /> {items.length === 1 ? 'Update 1 week' : `Update ${items.length} weeks`}
    </Button>
  )
}

type Mode = 'all' | 'missing'

/** Download the weeks you don't have yet, or every week. */
function DownloadButtons({ onDownload, what = 'weeks' }: { onDownload: (mode: Mode) => void; what?: string }) {
  return (
    <>
      <Button onClick={() => onDownload('all')} title={`Download every one of the ${what}, except ones you’ve already added`}>
        <ListPlus className="size-4" /> Download all {what}
      </Button>
      <Button variant="primary" onClick={() => onDownload('missing')} title={`Download only the ${what} you don’t have yet`}>
        <Download className="size-4" /> Download missing {what}
      </Button>
    </>
  )
}

/** On a course's card in the list: download it without opening it. */
function DownloadMenu({ course }: { course: MarketCourse }) {
  return (
    <Menu
      trigger={(open) => (
        <Button variant="ghost" size="icon" onClick={open} aria-label={`Download ${course.name}`} title="Download this course">
          <Download className="size-4" />
        </Button>
      )}
    >
      {(close) => (
        <>
          <MenuItem icon={<Download className="size-4" />} onClick={() => (close(), void downloadMarketCourse(course, 'missing'))}>
            Download missing weeks…
          </MenuItem>
          <MenuItem icon={<ListPlus className="size-4" />} onClick={() => (close(), void downloadMarketCourse(course, 'all'))}>
            Download all weeks…
          </MenuItem>
        </>
      )}
    </Menu>
  )
}

/** What a week comes with, as boxes: lit when it's written (standard notes, a quick review, a coding walkthrough), greyed when it isn't. */
function WhatsWritten({ w, walkRequest, canAsk, onAsked, handouts }: { w: MarketWeek; handouts?: boolean; walkRequest?: WeekRequest; canAsk?: boolean; onAsked?: () => void }) {
  const [asking, setAsking] = useState(false)
  // No walkthrough: anyone can ask for one (or add their vote), for someone with usage to spare to write. Not on an older marketplace that doesn't list them.
  const askWalk = async () => {
    setAsking(true)
    try {
      if (walkRequest) await api.market.vote({ id: walkRequest.id, on: !walkRequest.voted })
      else {
        await api.market.askWalk({ weekId: w.id })
        toast(`Asked for a coding walkthrough of ${w.label}. Whoever writes it adds it to this week, for everyone who has it.`, 'good')
      }
      onAsked?.()
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setAsking(false)
    }
  }
  const askable = canAsk && w.walkthrough === null && w.writtenCount > 0
  const counts = levelCounts([w])
  const of = w.topics.length
  const topicsText = (n: number) => (n >= of ? (of === 1 ? 'Written' : `All ${of} topics`) : `${n} of ${of} topics`)
  const walk = w.walkthrough
  // The week's own (steps and language), or, when only topics have one, how many do.
  const walkText = !walk ? '' : walk.steps ? `${plural(walk.steps, 'step')}${walk.language ? ` · ${walk.language}` : ''}` : `In ${plural(walk.topics, 'topic')}`
  const boxes = [
    { key: 'standard', icon: FileText, label: 'Standard', on: !!counts.standard, text: counts.standard ? topicsText(counts.standard) : 'Not written' },
    { key: 'quick', icon: Zap, label: 'Quick review', on: !!counts.quick, text: counts.quick ? topicsText(counts.quick) : 'Not written' },
    { key: 'walk', icon: CodeXml, label: 'Coding walkthrough', on: !!walk, text: walk ? walkText : 'Not written' },
    // Handouts, on a course that has them or when there are some.
    ...(handouts || w.topics.some((t) => t.handout) ? [{ key: 'handout', icon: FileText, label: 'Handouts', on: w.topics.some((t) => t.handout), text: w.topics.some((t) => t.handout) ? topicsText(w.topics.filter((t) => t.handout).length) : 'Not written' }] : []),
    // In-depth notes only get a box when there are some.
    ...(counts.deep ? [{ key: 'deep', icon: BookOpen, label: 'In-depth', on: true, text: topicsText(counts.deep) }] : [])
  ]
  return (
    <div className={cx('grid gap-2', boxes.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')} data-whats-written>
      {boxes.map(({ key, icon: Icon, label, on, text }) => (
        <div
          key={key}
          className={cx('flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5', on ? 'border-accent/40 bg-accent-soft/50' : 'border-dashed border-line')}
          title={on ? `${label}: ${text}${key === 'walk' && walk?.steps && walk.topics ? `, and ${plural(walk.topics, 'topic')} with their own` : ''}` : `No ${label.toLowerCase()} in this week`}
        >
          <div className={cx('flex items-center gap-1.5 text-[0.86rem] font-semibold', on ? 'text-ink' : 'text-muted opacity-60')}>
            <Icon className={cx('size-4 shrink-0', on ? 'text-accent' : 'text-muted')} />
            <span className="truncate">{label}</span>
            {on && <Check className="ml-auto size-3.5 shrink-0 text-accent" />}
          </div>
          <div className={cx('truncate text-[0.8rem] text-muted', !on && 'opacity-60')}>{text}</div>
          {key === 'walk' && !on && askable && (
            <Button
              size="sm"
              variant={walkRequest?.voted ? 'soft' : 'ghost'}
              className="-ml-2 mt-0.5 self-start"
              loading={asking}
              onClick={() => void askWalk()}
              title={walkRequest ? (walkRequest.voted ? 'Take back your vote' : 'Add your vote: the most wanted get made first') : 'Ask for someone with usage to spare to write one. It’s added to this week, for everyone.'}
            >
              <HandHeart className="size-3.5" /> {walkRequest ? `${walkRequest.votes} asked${walkRequest.voted ? ' (you)' : ''}` : 'Ask for one'}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

/** finish: open requests to write the rest of a week, by week (a button to ask, or vote, shows on weeks with unwritten topics). */
function WeekRow({ w, copy, isNew, onAdded, onRemoved, finish, onAsked, handouts }: { w: MarketWeek; handouts?: boolean; copy?: MarketCopy; isNew?: boolean; onAdded: () => void; onRemoved: () => void; finish?: Record<string, WeekRequest>; onAsked?: () => void }) {
  const go = useStore((s) => s.go)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const add = async () => {
    setBusy(true)
    if (await addMarketWeek(w)) onAdded()
    setBusy(false)
  }
  const newer = isOutdated(w, copy)
  const [updating, setUpdating] = useState(false)
  const update = async () => {
    setUpdating(true)
    if (copy && (await updateMarketWeek(w, copy))) onAdded()
    setUpdating(false)
  }
  // Which depths its topics are written at, and how many of each.
  const counts = levelCounts([w])
  const depths = NOTE_LEVELS.filter((l) => counts[l]).map((l) => [l, counts[l]!] as const)
  const remove = async () => {
    if (!(await confirmDialog(`Take ${w.label} off the marketplace?`, 'People who already added it keep their copy. Your own course isn’t changed.', { confirmText: 'Take it down', danger: true }))) return
    try {
      await api.market.remove({ id: w.id })
      toast(`Took ${w.label} off the marketplace`, 'good')
      onRemoved()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  // Something wrong with someone else's week: it goes to the marketplace's admins.
  const report = async () => {
    const reason = await chooseDialog(
      `Report ${w.label} by ${authorsText(w.authors ?? [w.author])}?`,
      [
        { value: 'wrong', label: 'Wrong or misleading' },
        { value: 'copyright', label: 'Someone else’s work' },
        { value: 'spam', label: 'Spam or junk' },
        { value: 'offensive', label: 'Offensive' },
        { value: 'other', label: 'Something else…' }
      ],
      { label: 'What’s wrong with it?', confirmText: 'Report', message: 'The marketplace’s admins see your report and decide whether to take it down. Who made it isn’t told it was you.' }
    )
    if (!reason) return
    const note = reason === 'other' ? await askText('What’s wrong with it?', { confirmText: 'Report' }) : ''
    if (note === null) return
    try {
      await api.market.report({ id: w.id, reason: reason as 'wrong', note })
      toast('Reported. Thanks: the admins will take a look.', 'good')
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <div className="rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <button className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown className="mt-1 size-4 shrink-0 text-muted" /> : <ChevronRight className="mt-1 size-4 shrink-0 text-muted" />}
          <div className="min-w-0">
            <div className="font-semibold">
              {w.label}
              <span className="ml-2 text-[0.86rem] font-normal text-muted">
                by {authorsText(w.authors ?? [w.author])}
                {w.mine && !w.merged && ' (you)'}
              </span>
              {isNew && !copy && (
                <span className="ml-2 align-middle" title="New since you last looked: your course doesn’t have this week yet">
                  <Pill tone="accent">New</Pill>
                </span>
              )}
              {w.merged && (
                <span className="ml-2 align-middle" title={`${(w.authors ?? []).length || 'Several'} people’s versions merged into one${w.mine ? ', by you' : ''}`}>
                  <Pill tone="accent">
                    <Merge className="size-3" /> Merged
                  </Pill>
                </span>
              )}
            </div>
            <div className="text-[0.86rem] text-muted">
              {weekSummary(w)} · {mb(w.size)} · {plural(w.downloads, 'download')}
            </div>
            {depths.length > 0 && <div className="text-[0.85rem] text-muted">Depths: {depths.map(([l, n]) => `${NOTE_LEVEL_INFO[l].label} (${n})`).join(', ')}</div>}
            <div className="mt-1 text-[0.85rem]">
              <span className="text-muted">Written with </span>
              {modelsText(w.writtenWith)}
              {w.plannedWith && <span className="text-muted"> · planned with {modelLabel(w.plannedWith)}</span>}
            </div>
          </div>
        </button>
        {copy && (
          <button
            className="shrink-0"
            title={`${copy.how === 'published' ? 'You published this from' : 'You added this to'} ${copyText(copy)}. Open it.`}
            onClick={() => go({ name: 'week', courseId: copy.courseId, weekId: copy.weekId })}
          >
            <Pill tone={newer ? 'warn' : 'good'}>
              {newer ? <RefreshCw className="size-3" /> : <Check className="size-3" />} {newer ? 'Updated since you added it' : `In ${copy.course}`}
            </Pill>
          </button>
        )}
        {finish && <FinishButton week={w} request={finish[w.id]} onChange={onAsked} />}
        {w.mine && (
          <Button variant="ghost" size="sm" onClick={remove}>
            <Trash2 className="size-4" /> Take down
          </Button>
        )}
        {!w.mine && (
          <Button variant="ghost" size="icon" onClick={() => void report()} title="Report this week" aria-label={`Report ${w.label}`}>
            <Flag className="size-4" />
          </Button>
        )}
        {/* Your own too: on another device (or with another key) it's how you get it there. */}
        <Button variant={copy ? (newer ? 'ghost' : 'outline') : 'primary'} size="sm" loading={busy} onClick={add} title={copy ? 'Add a second, separate copy (with its own progress)' : undefined}>
          <Download className="size-4" /> {copy ? 'Add again' : 'Add to my courses'}
        </Button>
        {newer && (
          <Button variant="primary" size="sm" loading={updating} onClick={() => void update()} title="Bring your copy up to date, keeping your progress">
            <RefreshCw className="size-4" /> Update
          </Button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
          <WhatsWritten w={w} walkRequest={finish?.[`walk:${w.id}`]} canAsk={!!finish} onAsked={onAsked} handouts={handouts} />
          {w.topics.map((t, i) => (
            <div key={i}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cx('font-medium', !t.levels.length && 'text-muted')}>{t.title}</span>
                {t.levels.map((l) => (
                  <Pill key={l}>{isNoteLevel(l) ? NOTE_LEVEL_INFO[l].short : l}</Pill>
                ))}
                {!t.levels.length && <Pill tone="warn">Not written</Pill>}
              </div>
              {t.goal && <div className="text-[0.86rem] text-muted">{t.goal}</div>}
              {t.sections.length > 0 && (
                <ol className="mt-1 ml-5 list-decimal text-[0.86rem] text-muted">
                  {t.sections.map((s, j) => (
                    <li key={j}>{s}</li>
                  ))}
                </ol>
              )}
            </div>
          ))}
          {w.test && (
            <div className="flex items-center gap-1.5 border-t border-line pt-3 text-[0.88rem]">
              <ListChecks className="size-4 text-accent" />
              <span>
                <span className="font-medium">End-of-week test:</span> <span className="text-muted">{testText(w.test)}. It comes with the week.</span>
              </span>
            </div>
          )}
          {!!w.courseTests?.length && (
            <div className="flex items-start gap-1.5 border-t border-line pt-3 text-[0.88rem]">
              <ListChecks className="mt-0.5 size-4 shrink-0 text-accent" />
              <span>
                <span className="font-medium">{testsTitle(w.courseTests)}:</span>{' '}
                <span className="text-muted">
                  {w.courseTests.map((t) => `${t.name} (${courseTestText(t)})`).join(', ')}. {w.courseTests.length === 1 ? 'It comes' : 'They come'} with the week.
                </span>
              </span>
            </div>
          )}
          {w.files.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-[0.84rem] text-muted">
              {w.files.map((f) => (
                <span key={f.name} className="inline-flex items-center gap-1">
                  <FileText className="size-3.5" /> {f.name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** "3 new" on a marketplace course card: weeks your course doesn't have yet, and updates to ones you added. */
function CardNews({ news }: { news: ReturnType<typeof newsForMarketCourse> }) {
  if (!news) return null
  const what = [news.newWeeks.length && `${plural(news.newWeeks.length, 'new week')}`, news.updated.length && `${news.updated.length} updated`].filter(Boolean).join(' and ')
  return (
    <span title={`${what} since you last looked`} className="relative mt-0.5 inline-flex shrink-0 items-center rounded-full bg-accent px-2 py-0.5 text-[0.75rem] font-semibold text-accent-ink">
      <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-bad ring-2 ring-surface" />
      {newsCount(news)} new
    </span>
  )
}

/**
 * The course's end-of-course tests and cram papers: ones kept with the course
 * (add one to a course of yours) and ones that come inside weeks (add the
 * week). Grouped by the weeks they cover, or newest first, or most added
 * first; each says when it was written. Only when there are some.
 */
/** "End-of-course tests, cram papers and worksheets": whichever of them there are. */
function testsTitle(list: MarketCourseTest[], plural = false): string {
  const n = (kind: MarketCourseTest['kind']) => list.filter((t) => t.kind === kind).length
  const parts = ([[n(undefined), 'end-of-course test'], [n('cram'), 'cram paper'], [n('worksheet'), 'worksheet']] as const).filter(([k]) => k).map(([k, what]) => (k === 1 && !plural ? what : `${what}s`))
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

type TestsSort = 'weeks' | 'newest' | 'popular'

function CourseTestsSection({ course, copies, onAdded }: { course: MarketCourseFull; copies: Record<string, MarketCopy>; onAdded: () => void }) {
  const go = useStore((s) => s.go)
  const [busy, setBusy] = useState<string | null>(null)
  const [sort, setSort] = useState<TestsSort>('weeks')
  // Kept with the course: whole-course tests, tests for weeks their author didn't publish, cram papers.
  const kept = course.tests ?? []
  // Week tests, once each (a test for weeks 3 and 4 is in both), with the weeks that have it.
  const inWeeks = new Map<string, { t: MarketCourseTest; weeks: MarketWeek[] }>()
  for (const w of [...course.weeks].sort((a, b) => a.number - b.number)) {
    for (const t of w.courseTests ?? []) {
      const key = `${t.author}:${t.id}`
      const e = inWeeks.get(key)
      if (e) e.weeks.push(w)
      else inWeeks.set(key, { t, weeks: [w] })
    }
  }
  // The ones you've added already (by `${id}:${author}`), and the courses they're in, so each row says so.
  const [added, setAdded] = useState<Record<string, string>>({})
  const [courseNames, setCourseNames] = useState<Record<string, string>>({})
  const loadAdded = useCallback(() => {
    void api.market
      .addedCourseTests({ courseId: course.id })
      .then(setAdded)
      .catch(() => {})
    void api.courses
      .list()
      .then((cs) => setCourseNames(Object.fromEntries(cs.map((c) => [c.id, c.name]))))
      .catch(() => {})
  }, [course.id])
  useEffect(loadAdded, [loadAdded])
  const [showDone, setShowDone] = useState(false)
  // New tests and cram papers coming in by themselves (also in Settings → Course marketplace).
  const [auto, setAuto] = useState<boolean | null>(null)
  useEffect(() => {
    void api.settings
      .all()
      .then((s) => setAuto(s[AUTO_TESTS_SETTING] !== false))
      .catch(() => {})
  }, [])
  const setAutoTests = (v: boolean) => {
    setAuto(v)
    void api.settings.set({ key: AUTO_TESTS_SETTING, value: v }).then(() => (v ? refreshMarketNews() : undefined))
  }
  if (!kept.length && !inWeeks.size) return null
  const keyOf = (t: MarketCourseTest) => `${t.id}:${t.author ?? ''}`
  const missing = kept.filter((t) => !added[keyOf(t)])
  const addTest = async (t: MarketCourseTest) => {
    setBusy(t.id)
    if (await addMarketCourseTest(course, t)) onAdded()
    loadAdded()
    setBusy(null)
  }
  const addAll = async () => {
    setBusy('all')
    if (await addAllMarketCourseTests(course, missing)) onAdded()
    loadAdded()
    setBusy(null)
  }
  const addWeek = async (w: MarketWeek) => {
    setBusy(w.id)
    if (await addMarketWeek(w)) onAdded()
    setBusy(null)
  }

  interface Item {
    key: string
    t: MarketCourseTest
    /** The weeks it's for, by label (none: the whole course). */
    weeks: string[]
    where: string
    action: React.ReactNode
    /** In a course of yours already: listed under Added, collapsed, at the bottom. */
    done: boolean
  }
  const items: Item[] = [
    ...kept.map((t) => ({
      key: `c:${t.id}`,
      t,
      weeks: t.kind === 'cram' ? [] : (t.weeks ?? []),
      where: t.kind === 'cram' ? 'cram paper' : t.kind === 'worksheet' ? `worksheet for ${t.weeks?.length ? t.weeks.join(', ') : 'the whole course'}` : t.weeks?.length ? `for ${t.weeks.join(', ')}` : 'the whole course',
      done: !!added[keyOf(t)],
      action: added[keyOf(t)] ? (
        <span className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[0.86rem] font-medium text-good">
            <CheckCircle2 className="size-4" /> Added to {courseNames[added[keyOf(t)]] ?? 'your course'}
          </span>
          <Button size="sm" variant="ghost" onClick={() => go(marketTestRoute(t, added[keyOf(t)]))}>
            Open
          </Button>
        </span>
      ) : (
        <Button size="sm" variant="primary" loading={busy === t.id} disabled={busy === 'all'} onClick={() => void addTest(t)}>
          <Download className="size-4" /> Add to my course
        </Button>
      )
    })),
    ...[...inWeeks.entries()].map(([key, { t, weeks }]) => {
      const have = weeks.map((w) => copies[w.id]).find(Boolean)
      const first = weeks[0]
      const forWeeks = t.weeks?.length ? t.weeks : weeks.map((w) => w.label)
      const carried = weeks.map((w) => w.label)
      const same = forWeeks.length === carried.length && forWeeks.every((l) => carried.includes(l))
      return {
        key: `w:${key}`,
        t,
        weeks: forWeeks,
        where: `${t.kind === 'worksheet' ? 'worksheet ' : ''}for ${forWeeks.join(', ')} · ${same ? `comes with the ${carried.length === 1 ? 'week' : 'weeks'}` : `comes with ${carried.join(' or ')}`}`,
        done: !!have,
        action: have ? (
          <Button size="sm" variant="outline" onClick={() => go(marketTestRoute(t, have.courseId))} title={`In ${copyText(have)}`}>
            <ListChecks className="size-4" /> {t.kind === 'worksheet' ? 'Your worksheets' : 'Your tests'}
          </Button>
        ) : (
          <Button size="sm" variant="primary" loading={busy === first.id} onClick={() => void addWeek(first)}>
            <Download className="size-4" /> Add {first.label}
          </Button>
        )
      }
    })
  ]
  // The first week it covers, by number (whole course first, cram papers last).
  const firstWeek = (i: Item) => (i.t.kind === 'cram' ? Infinity : i.weeks.length ? Math.min(...i.weeks.map((l) => weekNumber(l) ?? 99)) : -1)
  const newest = (a: Item, b: Item) => (b.t.updatedAt ?? b.t.writtenAt).localeCompare(a.t.updatedAt ?? a.t.writtenAt)
  const sorted = [...items].sort(
    sort === 'newest' ? newest : sort === 'popular' ? (a, b) => (b.t.downloads ?? 0) - (a.t.downloads ?? 0) || newest(a, b) : (a, b) => firstWeek(a) - firstWeek(b) || a.weeks.length - b.weeks.length || newest(a, b)
  )
  const groupOf = (i: Item) => (i.t.kind === 'cram' ? 'Cram papers' : i.weeks.length ? i.weeks.join(', ') : 'The whole course')
  const written = (t: MarketCourseTest) => new Date(t.writtenAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  // Ones you still can add first; the ones you have, collapsed underneath.
  const toAdd = sorted.filter((i) => !i.done)
  const done = sorted.filter((i) => i.done)
  const rows = (list: Item[]) =>
    list.map((i, n) => {
      const g = groupOf(i)
      const heading = sort === 'weeks' && (n === 0 || groupOf(list[n - 1]) !== g)
      return (
        <div key={i.key}>
          {heading && <div className={cx('bg-surface-2/60 px-4 py-1.5 text-[0.8rem] font-semibold text-muted', n > 0 && 'border-t border-line')}>{g}</div>}
          <div className={cx('flex flex-wrap items-center gap-3 px-4 py-3', (n > 0 || heading) && 'border-t border-line')}>
            <div className="min-w-[14rem] flex-1">
              <div className="font-medium">
                {i.t.name}
                <span className="ml-2 text-[0.86rem] font-normal text-muted">by {i.t.author}</span>
              </div>
              <div className="text-[0.86rem] text-muted">
                {courseTestText(i.t)} · {i.where}
              </div>
              <div className="text-[0.82rem] text-muted">
                Written {written(i.t)}
                {i.t.downloads ? ` · added by ${i.t.downloads} ${i.t.downloads === 1 ? 'person' : 'people'}` : ''}
              </div>
            </div>
            {i.action}
          </div>
        </div>
      )
    })

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ListChecks className="size-5 text-accent" /> {testsTitle(items.map((i) => i.t), true)}
        </h2>
        <span className="flex-1" />
        {missing.length > 1 && (
          <Button size="sm" variant="primary" loading={busy === 'all'} disabled={!!busy && busy !== 'all'} onClick={() => void addAll()} title="Add every test, cram paper and worksheet kept with this course that you don't have yet">
            <Download className="size-4" /> Add all ({missing.length})
          </Button>
        )}
        {items.length > 1 && (
          <Segmented
            value={sort}
            onChange={setSort}
            options={[
              { value: 'weeks', label: 'By weeks' },
              { value: 'newest', label: 'Newest' },
              { value: 'popular', label: 'Most added' }
            ]}
          />
        )}
      </div>
      <p className="mt-1 mb-3 text-[0.9rem] text-muted">
        Add a test to a course of yours, ready to take; one written for particular weeks covers your weeks of the same names.{items.some((i) => i.t.kind === 'cram') ? ' Cram papers go into its cram papers, to sit against the clock.' : ''}{items.some((i) => i.t.kind === 'worksheet') ? ' Worksheets go into its worksheets, to do on paper and hand in for marking.' : ''} Ones that come with a week are added with it. Downloading the course brings them all.
      </p>
      {auto !== null && (
        <div className="mb-3 flex flex-col gap-0.5">
          <Toggle checked={auto} onChange={setAutoTests} label="Add new tests, cram papers and worksheets automatically" />
          <div className="text-[0.82rem] text-muted">New ones on courses you’ve added weeks from come into that course by themselves. One you delete isn’t added again.</div>
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        {rows(toAdd)}
        {done.length > 0 && (
          <>
            <button
              className={cx('flex w-full items-center gap-2 px-4 py-2.5 text-left text-[0.88rem] font-medium text-muted hover:bg-surface-2/60 hover:text-ink', toAdd.length > 0 && 'border-t border-line')}
              onClick={() => setShowDone(!showDone)}
              aria-expanded={showDone}
            >
              {showDone ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              <CheckCircle2 className="size-4 text-good" /> Added ({done.length})
            </button>
            {showDone && <div className="border-t border-line">{rows(done)}</div>}
          </>
        )}
      </div>
    </section>
  )
}

/**
 * The course's end-of-week tests, together: each comes with its week when you
 * add it (and an update brings a changed one). Only when some week has one.
 */
function TestsSection({ weeks, copies, onAdded }: { weeks: MarketWeek[]; copies: Record<string, MarketCopy>; onAdded: () => void }) {
  const go = useStore((s) => s.go)
  const [busy, setBusy] = useState<string | null>(null)
  const withTests = weeks.filter((w) => w.test).sort((a, b) => a.number - b.number || a.label.localeCompare(b.label, undefined, { numeric: true }))
  if (!withTests.length) return null
  const add = async (w: MarketWeek) => {
    setBusy(w.id)
    if (await addMarketWeek(w)) onAdded()
    setBusy(null)
  }
  return (
    <section className="mt-8">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <ListChecks className="size-5 text-accent" /> End-of-week tests
      </h2>
      <p className="mt-1 mb-3 text-[0.9rem] text-muted">Each comes with its week when you add it: open the week and take the test from there.</p>
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        {withTests.map((w, i) => {
          const copy = copies[w.id]
          return (
            <div key={w.id} className={cx('flex flex-wrap items-center gap-3 px-4 py-3', i > 0 && 'border-t border-line')}>
              <div className="min-w-[14rem] flex-1">
                <div className="font-medium">
                  {w.label}
                  <span className="ml-2 text-[0.86rem] font-normal text-muted">by {authorsText(w.authors ?? [w.author])}</span>
                </div>
                <div className="text-[0.86rem] text-muted">{testText(w.test!, true).replace(/^a /, 'A ')}</div>
              </div>
              {copy ? (
                <Button size="sm" variant="outline" onClick={() => go({ name: 'weektest', courseId: copy.courseId, weekId: copy.weekId })} title={`In ${copyText(copy)}`}>
                  <ListChecks className="size-4" /> Take it
                </Button>
              ) : (
                <Button size="sm" variant="primary" loading={busy === w.id} onClick={() => void add(w)}>
                  <Download className="size-4" /> Add the week
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function MyWeeks() {
  const go = useStore((s) => s.go)
  const [weeks, setWeeks] = useState<(MarketWeek & { courseName: string })[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const copies = useCopies()
  const load = () =>
    api.market
      .mine()
      .then(setWeeks)
      .catch((e) => setError(errorText(e)))
  useEffect(() => void load(), [])
  if (error) return <div className="rounded-lg bg-bad-soft px-3 py-2 text-[0.9rem] text-bad">{error}</div>
  if (!weeks) return <Spinner />
  if (!weeks.length)
    return (
      <Empty icon={<Store className="size-8" />} title="You haven’t published anything">
        {IS_SITE ? (
          <p>Publish your courses from the Studywise app on your computer.</p>
        ) : (
          <>
            <p className="mb-4">Publish every course you’ve made at once, or one week at a time from a week’s ⋯ menu.</p>
            <Button variant="primary" onClick={() => void publishAllToMarket()}>
              <Upload className="size-4" /> Publish all my courses
            </Button>
          </>
        )}
      </Empty>
    )
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-[0.88rem] text-muted">On another device? Download what you’ve published into your courses here.</span>
        <UpdateAllButton weeks={weeks} copies={copies.map} onDone={copies.reload} />
        <DownloadButtons what="my weeks" onDownload={(mode) => void downloadMyWeeks(mode)} />
      </div>
      {weeks.map((w) => (
        <div key={w.id}>
          <button className="mb-1 text-[0.85rem] font-semibold text-muted hover:text-ink" onClick={() => go({ name: 'market', courseId: w.courseId })}>
            {w.courseName}
          </button>
          <WeekRow w={w} copy={copies.map[w.id]} onAdded={copies.reload} onRemoved={load} />
        </div>
      ))}
    </div>
  )
}
