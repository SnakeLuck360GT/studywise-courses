import { AUTO_PUBLISH_SETTING, authorsText, modelLabel, sameCourse, type AddMode, type MarketCopy, type MarketCourseTest, type MarketMatch, type MarketModel, type MarketWeek, type PublishableWeek } from '@shared/market'
import { api, errorText } from './api'
import { askLevels, chooseDialog, confirmDialog, confirmOrElse, pickDialog } from './dialogs'
import { NOTE_LEVELS, WEEK_TEST_INFO, isNoteLevel, isWeekTestLevel, type NoteLevel } from '@shared/course'
import { importSharedWeek } from './weekShare'
import { toast, useStore } from './store'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** "opus · high (4), sonnet (1)". */
export function modelsText(models: MarketModel[]): string {
  if (!models.length) return 'Model not recorded'
  return models.map((m) => (models.length > 1 ? `${modelLabel(m)} (${m.count})` : modelLabel(m))).join(', ')
}

export const weekSummary = (w: MarketWeek) =>
  `${w.writtenCount} of ${plural(w.topicCount, 'topic')} written · ${plural(w.cardCount, 'flashcard')}${w.test ? ` · ${testText(w.test)}` : ''} · ${plural(w.files.length, 'file')}`

/** "A 12-question test (hard)". */
export const testText = (t: NonNullable<MarketWeek['test']>, a = false) =>
  `${a ? 'a ' : ''}${t.questions}-question test${isWeekTestLevel(t.difficulty) ? ` (${WEEK_TEST_INFO[t.difficulty].label.toLowerCase()})` : ''}`

/** Marketplace weeks you already have here, by marketplace week id (none if it can't tell). */
export const marketCopies = (): Promise<Record<string, MarketCopy>> => api.market.copies().catch(() => ({}))

/** "Week 3 in Algorithms". */
export const copyText = (c: MarketCopy) => `${c.week} in ${c.course}`

/**
 * Before downloading a marketplace week: if you already have it here, say
 * where, and only go on if you want a second copy. True to go on.
 */
async function checkNotAdded(remoteWeekId: string, whereTo?: string): Promise<boolean> {
  const c = (await marketCopies())[remoteWeekId]
  if (!c) return true
  return confirmDialog(
    `You already have this week: ${copyText(c)}`,
    `${c.how === 'published' ? 'You published it from this device.' : `You added it on ${new Date(c.at!).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.`} Adding it ${whereTo ? `to ${whereTo} ` : 'again '}makes a second copy, with its own progress.`,
    { confirmText: 'Add another copy' }
  )
}

/** How many topics of these weeks are written at each level of detail. */
export function levelCounts(weeks: Pick<MarketWeek, 'topics'>[]): Partial<Record<NoteLevel, number>> {
  const n: Partial<Record<NoteLevel, number>> = {}
  for (const t of weeks.flatMap((w) => w.topics)) for (const l of t.levels) if (isNoteLevel(l)) n[l] = (n[l] ?? 0) + 1
  return n
}

/**
 * Which levels of detail to download, when the weeks have more than one:
 * undefined for all of them (also when there's only one), null when cancelled.
 */
export async function pickLevels(weeks: Pick<MarketWeek, 'topics'>[], what: string): Promise<NoteLevel[] | undefined | null> {
  const counts = levelCounts(weeks)
  const have = NOTE_LEVELS.filter((l) => counts[l])
  if (have.length < 2) return undefined
  const written = weeks.reduce((n, w) => n + w.topics.filter((t) => t.levels.length).length, 0)
  const picked = await askLevels(`Which depths of ${what}?`, counts, {
    topics: written,
    message: `Its topics are written at ${have.length} depths. Download them all, or just the ones you’ll use.`
  })
  if (!picked) return null
  return picked.length === have.length ? undefined : picked
}

const fellBackText = (n: number) => (n ? ` ${plural(n, 'topic')} didn’t have a depth you picked, so ${n === 1 ? 'it came' : 'they came'} in at the depth ${n === 1 ? 'it has' : 'they have'}.` : '')

/** Republished (or merged) since you added it: your copy is the older version. */
export { isOutdated } from '@shared/market'

const WHAT_UPDATES =
  'The notes, questions, flashcards and files become the new version’s, in the same week. Your progress carries over: you carry on at the first section you haven’t studied, and a topic you finished stays finished unless it gained sections. Flashcards keep their reviews. Topics the new version no longer has are removed; depths only you have, and cards you made yourself, stay. Nothing is generated.'

/** "10 topics updated, 2 added, 5 new recall cards". */
const updateText = (r: { updated: number; added: number; removed: number; cards: number; files: number }) =>
  [
    r.updated && `${plural(r.updated, 'topic')} updated`,
    r.added && `${plural(r.added, 'new topic')}`,
    r.removed && `${plural(r.removed, 'topic')} removed`,
    r.cards && `${plural(r.cards, 'new recall card')}`,
    r.files && `${plural(r.files, 'new file')}`
  ]
    .filter(Boolean)
    .join(', ')

/**
 * Bring a week you added up to date with its newer version on the
 * marketplace, in place: your progress and card reviews stay. True when updated.
 */
export async function updateMarketWeek(w: MarketWeek, copy: MarketCopy): Promise<boolean> {
  const ok = await confirmDialog(`Update ${copyText(copy)} to the newest version?`, WHAT_UPDATES, { confirmText: 'Update' })
  if (!ok) return false
  const levels = await pickLevels([w], w.label)
  if (levels === null) return false
  try {
    toast(`Updating ${copy.week}…`, 'info')
    const r = await api.market.update({ id: w.id, mine: w.mine, courseId: w.courseId, levels })
    const what = updateText(r)
    toast(`Updated ${copyText(copy)}${what ? `: ${what}` : ''}.${fellBackText(r.fellBack)}`, 'good')
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Update several weeks you added to their newer versions, one after another (see updateMarketWeek). */
export async function updateMarketWeeks(items: { w: MarketWeek; copy: MarketCopy }[]): Promise<boolean> {
  if (items.length === 1) return updateMarketWeek(items[0].w, items[0].copy)
  const ok = await confirmDialog(
    `Update ${items.length} weeks to their newest versions?`,
    `${items.map((i) => i.copy.week).join(', ')}. ${WHAT_UPDATES}`,
    { confirmText: `Update ${items.length} weeks` }
  )
  if (!ok) return false
  const levels = await pickLevels(
    items.map((i) => i.w),
    'these weeks'
  )
  if (levels === null) return false
  toast(`Updating ${items.length} weeks…`, 'info')
  let done = 0
  const failed: string[] = []
  for (const { w, copy } of items) {
    try {
      await api.market.update({ id: w.id, mine: w.mine, courseId: w.courseId, levels })
      done++
    } catch (e) {
      failed.push(`${copy.week}: ${errorText(e)}`)
    }
  }
  useStore.getState().bump()
  if (done) toast(`Updated ${plural(done, 'week')}${failed.length ? `; ${failed.length} didn’t: ${failed.join('; ')}` : ''}.`, failed.length ? 'info' : 'good')
  else toast(failed[0] ?? 'Nothing was updated.', 'bad')
  return done > 0
}

/** Download a published week, then ask which course it goes in (like a shared week). True when it was added. */
export async function addMarketWeek(w: { id: string; mine: boolean; courseId: string; label?: string; topics?: MarketWeek['topics'] }): Promise<boolean> {
  try {
    if (!(await checkNotAdded(w.id))) return false
    const levels = w.topics ? await pickLevels([{ topics: w.topics }], w.label ?? 'this week') : undefined
    if (levels === null) return false
    // The course you put this course's weeks in before: straight there, no "which course?".
    const linked = await linkedCourse(w.courseId)
    const { file } = await api.market.download({ id: w.id })
    return await importSharedWeek({ file, courseId: linked ?? undefined, remembered: !!linked, market: { id: w.id, mine: w.mine, courseId: w.courseId }, levels, afterAdd: fellBackText })
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Instead of planning a week yourself, fill it with a published one. */
export async function useMarketWeekHere(remote: { id: string; mine: boolean; courseId?: string; topics?: MarketWeek['topics'] }, week: { id: string; label: string }): Promise<boolean> {
  try {
    if (!(await checkNotAdded(remote.id, week.label))) return false
    const levels = remote.topics ? await pickLevels([{ topics: remote.topics }], week.label) : undefined
    if (levels === null) return false
    const { file } = await api.market.download({ id: remote.id })
    const r = await api.courses.importWeek({ file, courseId: null, weekId: week.id, market: { id: remote.id, mine: remote.mine, courseId: remote.courseId }, levels })
    toast(`Added ${plural(r.topics, 'topic')} and ${plural(r.cards, 'card')} to ${week.label}. Nothing was generated.${fellBackText(r.fellBack)}`, 'good')
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Publish a week (with its slides and transcripts), or publish it again to update it. */
export async function publishToMarket(week: { id: string; label: string }): Promise<void> {
  try {
    const status = await api.market.status()
    if (!status.url || !status.hasKey) {
      toast('Connect to a marketplace first: add its address and your API key here.', 'info')
      useStore.getState().go({ name: 'settings', tab: 'market' })
      return
    }
    const already = (await api.market.published())[week.id]
    // Someone else's copy of this week is up already: say so, so it isn't there twice by accident.
    const other = already ? undefined : (await marketMatches(week.id).catch(() => [])).sort((a, b) => b.week.writtenCount - a.week.writtenCount)[0]
    const theirs = other ? `${other.week.author} has already published this week (${other.week.writtenCount} of ${other.week.topicCount} topics written). ` : ''
    const ok = await confirmDialog(
      already ? `Publish ${week.label} again?` : other ? `${week.label} is on the marketplace already` : `Publish ${week.label} to the marketplace?`,
      `${already ? 'This replaces the copy you published before. ' : theirs}Everyone on ${new URL(status.url).host} can see and add it: its topics, questions and flashcards, and its slides and transcripts. Your progress isn't included. Only publish material you’re allowed to share.`,
      { confirmText: already ? 'Publish again' : other ? 'Publish mine too' : 'Publish' }
    )
    if (!ok) return
    toast(`Publishing ${week.label}…`, 'info')
    const r = await api.market.publish({ weekId: week.id })
    toast(`${r.replaced ? 'Updated' : 'Published'} ${week.label} on the marketplace`, 'good')
  } catch (e) {
    toast(errorText(e), 'bad')
  }
}

/**
 * Put a week's coding walkthrough on the marketplace, for everyone who has
 * that week: into the marketplace week it's a copy of, else the same week
 * someone else published (when that has none). True when it went up.
 */
export async function shareWalkthroughToMarket(week: { id: string; label: string }): Promise<boolean> {
  try {
    const status = await api.market.status()
    if (!status.url || !status.hasKey) {
      toast('Connect to a marketplace first: add its address and your API key here.', 'info')
      useStore.getState().go({ name: 'settings', tab: 'market' })
      return false
    }
    let remote: string | undefined
    let target = `${week.label} on the marketplace`
    if (!(await api.market.linkedWeek({ weekId: week.id }))) {
      // Not a copy of one: the same week someone else published.
      const same = (await marketMatches(week.id, true)).filter((m) => m.sameWeek || m.score >= 0.5)
      if (!same.length) {
        toast(`${week.label} isn’t on the marketplace yet. Publish it from its ⋯ menu: the walkthrough goes with it.`, 'info')
        return false
      }
      const free = same.filter((m) => !m.week.walkthrough?.steps).sort((a, b) => Number(b.sameWeek) - Number(a.sameWeek) || b.score - a.score || b.week.writtenCount - a.week.writtenCount)
      if (!free.length) {
        toast(`${same[0].week.label} on the marketplace has a coding walkthrough already.`, 'info')
        return false
      }
      remote = free[0].week.id
      target = `${authorsText(free[0].week.authors ?? [free[0].week.author])}’s ${free[0].week.label} of ${free[0].course.name}`
    }
    const ok = await confirmDialog(
      `Add your coding walkthrough to ${target}?`,
      `It joins that week for everyone: whoever has the week gets it in an update. Where you’ve got to in it isn’t included. Only walkthroughs for weeks that have none can be added.`,
      { confirmText: 'Add it' }
    )
    if (!ok) return false
    toast('Adding your coding walkthrough…', 'info')
    await api.market.shareWalkthrough({ weekId: week.id, remoteWeekId: remote })
    toast(`Your coding walkthrough is on the marketplace with ${week.label}`, 'good')
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** What changing visibility did, as a toast. */
async function visibilityToast(name: string, isPrivate: boolean, r: { removed: number; failed: string[] }): Promise<void> {
  if (isPrivate) {
    if (r.failed.length) toast(`${name} is private, but ${r.failed.length === 1 ? 'a week' : `${r.failed.length} weeks`} couldn’t be taken down from the marketplace: ${r.failed[0]} Take ${r.failed.length === 1 ? 'it' : 'them'} down from Marketplace → Published by you.`, 'bad')
    else toast(`${name} is private${r.removed ? `, and ${plural(r.removed, 'week')} ${r.removed === 1 ? 'was' : 'were'} taken down from the marketplace` : ''}. It won’t be published.`, 'good')
    return
  }
  const auto = (await api.settings.all().catch(() => ({}) as Record<string, unknown>))[AUTO_PUBLISH_SETTING] === true
  toast(auto ? `${name} is public. Written weeks are published automatically.` : `${name} is public. Publish it from its ⋯ menu when you’re ready.`, 'good')
}

/** Make a course public or private. Private takes its published weeks down from the marketplace. */
export async function setCourseVisibility(course: { id: string; name: string }, isPrivate: boolean): Promise<boolean> {
  try {
    if (isPrivate) {
      const on = await api.market.published().catch(() => ({}) as Record<string, string>)
      const c = await api.courses.get({ id: course.id })
      const up = c.weeks.filter((w) => on[w.id]).length
      if (up && !(await confirmDialog(`Make ${course.name} private?`, `${plural(up, 'week')} of it ${up === 1 ? 'is' : 'are'} on the marketplace and will be taken down. Nobody can add ${up === 1 ? 'it' : 'them'} after that, but anyone who already has ${up === 1 ? 'it' : 'them'} keeps their copy.`, { confirmText: 'Make private', danger: true })))
        return false
    }
    const r = await api.courses.setVisibility({ courseId: course.id, private: isPrivate })
    useStore.getState().bump()
    await visibilityToast(course.name, isPrivate, r)
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Make a week public or private. Private takes it down from the marketplace if it's there. */
export async function setWeekVisibility(week: { id: string; label: string }, isPrivate: boolean): Promise<boolean> {
  try {
    if (isPrivate && (await api.market.published().catch(() => ({}) as Record<string, string>))[week.id]) {
      const ok = await confirmDialog(`Make ${week.label} private?`, 'It’s on the marketplace and will be taken down. Nobody can add it after that, but anyone who already has it keeps their copy.', { confirmText: 'Make private', danger: true })
      if (!ok) return false
    }
    const r = await api.courses.setWeekVisibility({ weekId: week.id, private: isPrivate })
    useStore.getState().bump()
    await visibilityToast(week.label, isPrivate, r)
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/**
 * Publish every week you've written something in (or one course's), as a job.
 * Weeks already on the marketplace are only uploaded again if they've changed
 * since; the rest are skipped.
 */
export async function publishAllToMarket(courseId?: string): Promise<boolean> {
  try {
    const status = await api.market.status()
    if (!status.url || !status.hasKey) {
      toast('Connect to a marketplace first: add its address and your API key here.', 'info')
      useStore.getState().go({ name: 'settings', tab: 'market' })
      return false
    }
    const all = await api.market.publishable(courseId ? { courseId } : undefined)
    if (!all.length) {
      toast('There’s nothing to publish: write some topics first, and only public courses and weeks are published.', 'info')
      return false
    }
    const weeks = all.filter((w) => w.state !== 'same')
    const same = all.length - weeks.length
    if (!weeks.length) {
      toast(`${courseId ? `${all[0].course} is` : 'Everything is'} already on the marketplace and up to date (${plural(all.length, 'week')}).`, 'good')
      return false
    }
    // Pick which weeks go. Weeks you added from the marketplace, and weeks someone
    // else has already published, start unticked (tick one if yours is better).
    const theirs = (w: PublishableWeek) => !!w.onMarket && w.state === 'new' && w.onMarket.written > 0
    const note = (w: PublishableWeek) =>
      w.added ? 'added from the marketplace' : theirs(w) ? `on the marketplace by ${w.onMarket!.by}${w.onMarket!.written < w.onMarket!.topics ? ` (${w.onMarket!.written} of ${w.onMarket!.topics} written)` : ''}` : w.state === 'changed' ? 'changed since you published it' : 'new'
    const courses = [...new Set(weeks.map((w) => w.course))]
    const picked = await pickDialog(
      courseId ? `Publish ${courses[0]} to the marketplace?` : 'Publish your courses to the marketplace?',
      weeks.map((w) => ({ value: w.weekId, label: w.label, note: note(w), group: courseId ? undefined : w.course, on: !w.added && !theirs(w) })),
      {
        message: `Tick the weeks to publish, with their topics, questions, flashcards, slides and transcripts. Weeks already on the marketplace start unticked, so they aren’t there twice.${same ? ` ${plural(same, 'week')} you published ${same === 1 ? 'is' : 'are'} up to date and not shown.` : ''} Everyone on ${new URL(status.url).host} can see and add them. Your progress isn’t included. Only publish material you’re allowed to share.`,
        confirmText: (n) => (n ? `Publish ${plural(n, 'week')}` : 'Publish')
      }
    )
    if (!picked?.length) return false
    await api.market.publishAll({ ...(courseId ? { courseId } : {}), weekIds: picked })
    toast(`Publishing ${plural(picked.length, 'week')}. You can follow it in Jobs.`, 'info')
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/**
 * Just added a week with nothing in it yet: if someone has already published
 * that week of what looks like the same course, offer theirs.
 */
export async function offerMarketWeek(week: { id: string; label: string }): Promise<void> {
  const matches = await marketMatches(week.id, true)
  if (matches.length) await chooseMarketWeek(week, matches)
}

// What the marketplace has for each blank week, kept for a few minutes so the
// course and week pages don't ask again on every visit.
const FRESH_MS = 5 * 60_000
const found = new Map<string, { at: number; matches: Promise<MarketMatch[]> }>()
/** Weeks you answered "I'll make it myself" for, this session: no banner for them. */
const declined = new Set<string>()

/** Published weeks someone else already made of this week (none when not connected). */
export function marketMatches(weekId: string, fresh = false): Promise<MarketMatch[]> {
  const f = found.get(weekId)
  if (!fresh && f && Date.now() - f.at < FRESH_MS) return f.matches
  const matches = api.market.similar({ weekId }).catch(() => [] as MarketMatch[])
  found.set(weekId, { at: Date.now(), matches })
  return matches
}

export const declinedMarketWeek = (weekId: string) => declined.has(weekId)

/** Show what's been made of this week and, if you pick one, fill the week with it. True when it did. */
export async function chooseMarketWeek(week: { id: string; label: string }, matches: MarketMatch[]): Promise<boolean> {
  const { askAboutMatches } = await import('../components/MarketMatches')
  const a = await askAboutMatches(week.label, matches, { planning: false })
  if (a === 'plan') declined.add(week.id)
  if (!a || a === 'plan') return false
  found.delete(week.id)
  return useMarketWeekHere({ id: a.use, mine: a.mine, courseId: a.courseId, topics: matches.find((m) => m.week.id === a.use)?.week.topics }, week)
}

/** From a week's ⋯ menu: look now, and say so when nobody has made it. */
export async function findMarketWeek(week: { id: string; label: string }): Promise<boolean> {
  const status = await api.market.status().catch(() => null)
  if (!status?.url || !status.hasKey) {
    toast('Connect to a marketplace first: add its address and your API key here.', 'info')
    useStore.getState().go({ name: 'settings', tab: 'market' })
    return false
  }
  const matches = await marketMatches(week.id, true)
  if (!matches.length) {
    toast(`Nobody has published ${week.label} of this course yet.`, 'info')
    return false
  }
  declined.delete(week.id)
  return chooseMarketWeek(week, matches)
}

export const matchPercent = (m: MarketMatch) => `${Math.round(m.score * 100)}%`

// ---------------------------------------------------------------------------
// Downloading a whole course, or the weeks of it you don't have

type Target = { marketCourseId: string; courseId: string | null }

/** Your course a marketplace course goes into by default: the same course under its name or module code. */
const matching = <T extends { name: string; module: string }>(courses: T[], c: { name: string; module?: string }) => courses.find((x) => sameCourse(x, c))

const list = (labels: string[], max = 10) => (labels.length > max ? `${labels.slice(0, max).join(', ')} and ${labels.length - max} more` : labels.join(', '))

/** The course of yours a marketplace course's weeks went into before (null when there isn't one). */
async function linkedCourse(marketCourseId: string): Promise<string | null> {
  const links = await api.market.linkedCourses({ ids: [marketCourseId] }).catch((): Record<string, string> => ({}))
  return links[marketCourseId] ?? null
}

/**
 * Say what's coming, then download it as a job: 'started', or false. With
 * `remembered` (the remembered course's name), the confirm offers
 * "Somewhere else…", which answers 'alt'.
 */
async function confirmAndAdd(targets: Target[], mode: AddMode, onlyMine: boolean, remembered?: string): Promise<'started' | 'alt' | false> {
  const plans = await api.market.planAdd({ targets, mode, onlyMine })
  const n = plans.reduce((s, p) => s + p.items.length, 0)
  const skipped = plans.reduce((s, p) => s + p.skipped, 0)
  if (!n) {
    toast(skipped ? `You already have ${skipped === 1 ? 'that week' : `all ${skipped} of those weeks`}${remembered ? ` in ${remembered}` : ''}.` : 'There are no weeks to download.', 'info')
    return false
  }
  const where = plans
    .filter((p) => p.items.length)
    .map((p) => `${p.target ? `Into ${p.target}` : `Into a new course for ${p.name}`}: ${list(p.items.map((i) => (i.into ? `${i.label} (fills your blank ${i.into.label})` : i.label)))}.`)
  const message = [
    ...where,
    remembered ? `${remembered} is where you put this course’s weeks before.` : '',
    skipped ? `${plural(skipped, 'week')} you already have ${skipped === 1 ? 'is' : 'are'} left out.` : '',
    onlyMine ? '' : 'Where several people published the same week, yours is used if you published one, otherwise the most complete.',
    'Nothing is generated, so it costs no tokens.'
  ]
    .filter(Boolean)
    .join(' ')
  const title = `Download ${plural(n, 'week')}?`
  const confirmText = `Download ${plural(n, 'week')}`
  const a = remembered ? await confirmOrElse(title, message, { confirmText, altText: 'Somewhere else…' }) : (await confirmDialog(title, message, { confirmText })) ? 'ok' : null
  if (a !== 'ok') return a === 'alt' ? 'alt' : false
  // Which depths: asked once for every week going in, when they're written at more than one.
  const wanted = new Set(plans.flatMap((p) => p.items.map((i) => i.id)))
  const weeks = (await Promise.all(plans.filter((p) => p.items.length).map((p) => api.market.course({ id: p.marketCourseId }).catch(() => null)))).flatMap((c) => c?.weeks.filter((w) => wanted.has(w.id)) ?? [])
  const levels = await pickLevels(weeks, n === 1 ? 'this week' : `these ${n} weeks`)
  if (levels === null) return false
  await api.market.addMany({ targets, mode, onlyMine, levels })
  toast(`Downloading ${plural(n, 'week')}. You can follow it in Jobs.`, 'info')
  return 'started'
}

/**
 * Download a marketplace course: every week, or just the weeks your course
 * doesn't have yet. Asks which of your courses they go into (the same course
 * if you have it), then what's coming.
 */
export async function downloadMarketCourse(course: { id: string; name: string; module?: string }, mode: AddMode): Promise<boolean> {
  try {
    const courses = await api.courses.list()
    // Where you put this course's weeks before: straight there, with "Somewhere else…" in the confirm.
    const linked = await linkedCourse(course.id)
    const remembered = courses.find((c) => c.id === linked)
    if (remembered) {
      const r = await confirmAndAdd([{ marketCourseId: course.id, courseId: remembered.id }], mode, false, remembered.name)
      if (r !== 'alt') return r === 'started'
    }
    const choice = await chooseDialog(
      mode === 'all' ? `Download all of ${course.name}` : `Download the weeks of ${course.name} you don’t have`,
      [{ value: '', label: 'A new course' }, ...courses.map((c) => ({ value: c.id, label: `Add to ${c.name}` }))],
      {
        message:
          mode === 'all'
            ? 'Every week goes in, except ones you’ve already added to that course from the marketplace. Blank weeks of yours with the same number are filled.'
            : 'Weeks that course already has (by week number) are left out, and blank ones are filled.',
        confirmText: 'Next',
        initial: matching(courses, course)?.id ?? ''
      }
    )
    if (choice === null) return false
    return (await confirmAndAdd([{ marketCourseId: course.id, courseId: choice || null }], mode, false)) === 'started'
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/**
 * Download everything you've published (or what this device is missing of it),
 * say on a new computer: each course into your course of the same name, or a
 * new one.
 */
export async function downloadMyWeeks(mode: AddMode): Promise<boolean> {
  try {
    const [mine, courses] = await Promise.all([api.market.mine(), api.courses.list()])
    const names = new Map(mine.map((w) => [w.courseId, w.courseName]))
    if (!names.size) {
      toast('You haven’t published anything yet.', 'info')
      return false
    }
    // Each into the course you put it in before, else your course of the same name, else a new one.
    const linked = await api.market.linkedCourses({ ids: [...names.keys()] })
    const targets = [...names].map(([marketCourseId, name]) => ({ marketCourseId, courseId: linked[marketCourseId] ?? matching(courses, { name })?.id ?? null }))
    return (await confirmAndAdd(targets, mode, true)) === 'started'
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Which of your courses a marketplace course's tests go into: the one its weeks went into before, else the one you pick. Null when you have none or cancel. */
async function courseForTests(course: { id: string; name: string; module?: string }, title: string, message: string): Promise<{ id: string; name: string } | null> {
  const courses = await api.courses.list()
  if (!courses.length) {
    toast('A test goes into one of your courses: add a week of this course first.', 'info')
    return null
  }
  let into = await linkedCourse(course.id)
  if (!into || !courses.some((c) => c.id === into)) {
    const choice = await chooseDialog(
      title,
      courses.map((c) => ({ value: c.id, label: `Add to ${c.name}` })),
      { message, confirmText: 'Add', initial: matching(courses, course)?.id ?? courses[0].id }
    )
    if (!choice) return null
    into = choice
  }
  return { id: into, name: courses.find((c) => c.id === into)?.name ?? 'your course' }
}

/** Where one you've added is in your course. */
export const marketTestRoute = (t: Pick<MarketCourseTest, 'kind'>, courseId: string) =>
  t.kind === 'worksheet' ? ({ name: 'worksheets', courseId } as const) : ({ name: 'coursetest', courseId, tab: t.kind === 'cram' ? 'cram' : 'tests' } as const)

/**
 * Add a whole-course test from a marketplace course to one of your courses:
 * the one its weeks went into before, else the one you pick. Answers the
 * course it went into, or null.
 */
export async function addMarketCourseTest(course: { id: string; name: string; module?: string }, test: MarketCourseTest): Promise<string | null> {
  try {
    const cram = test.kind === 'cram'
    const sheet = test.kind === 'worksheet'
    const into = await courseForTests(
      course,
      `Add ${test.name}`,
      sheet ? 'Which of your courses is it for? It joins that course’s worksheets, ready to do on paper and hand in.' : cram ? 'Which of your courses is it for? It joins that course’s cram papers, ready to sit against the clock.' : 'Which of your courses is it for? It joins that course’s end-of-course tests, ready to take.'
    )
    if (!into) return null
    const n = await api.market.addCourseTest({ courseId: course.id, testId: test.id, into: into.id, author: test.author })
    toast(n ? `Added ${test.name} to ${into.name}` : `${into.name} has that ${sheet ? 'worksheet' : cram ? 'paper' : 'test'} already`, n ? 'good' : 'info', {
      label: 'Open',
      run: () => useStore.getState().go(marketTestRoute(test, into.id))
    })
    return into.id
  } catch (e) {
    toast(errorText(e), 'bad')
    return null
  }
}

/** Every one of these tests and cram papers you don't have yet, into one of your courses (picked once). Answers the course, or null. */
export async function addAllMarketCourseTests(course: { id: string; name: string; module?: string }, tests: MarketCourseTest[]): Promise<string | null> {
  if (!tests.length) return null
  try {
    const into = await courseForTests(course, `Add all ${tests.length}`, 'Which of your courses are they for? Tests, cram papers and worksheets each join the ones it has.')
    if (!into) return null
    let tested = 0
    let papers = 0
    let sheets = 0
    let failed = 0
    for (const t of tests) {
      const n = await api.market.addCourseTest({ courseId: course.id, testId: t.id, into: into.id, author: t.author }).catch(() => -1)
      if (n < 0) failed++
      else if (n > 0 && t.kind === 'cram') papers++
      else if (n > 0 && t.kind === 'worksheet') sheets++
      else if (n > 0) tested++
    }
    const parts = [tested && `${tested} test${tested === 1 ? '' : 's'}`, papers && `${papers} cram paper${papers === 1 ? '' : 's'}`, sheets && `${sheets} worksheet${sheets === 1 ? '' : 's'}`].filter(Boolean).join(', ')
    toast(parts ? `Added ${parts} to ${into.name}${failed ? ` (${failed} couldn’t be added)` : ''}` : failed ? 'Those couldn’t be added. Try again.' : `${into.name} has them all already`, failed && !parts ? 'bad' : parts ? 'good' : 'info', {
      label: 'Open',
      run: () => useStore.getState().go(marketTestRoute({ kind: tested ? undefined : papers ? 'cram' : sheets ? 'worksheet' : undefined }, into.id))
    })
    return into.id
  } catch (e) {
    toast(errorText(e), 'bad')
    return null
  }
}
