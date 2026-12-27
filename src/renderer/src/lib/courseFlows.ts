import { NOTE_LEVELS, NOTE_LEVEL_INFO, WEEK_TEST_INFO, clampMinutes, isNoteLevel, stepDownFrom, type CourseFull, type NoteLevel, type Topic, type WeekFull } from '@shared/course'
import { duplicateWeekGroups } from '@shared/weekMerge'
import { api, errorText } from './api'
import { askInstructions, askPlan, askWeekTest, askWrite, chooseDialog, confirmDialog } from './dialogs'
import { toast, useStore } from './store'
import { askAboutMatches } from '../components/MarketMatches'
import { useMarketWeekHere } from './market'
import { estimateText, guessNote, topicSections, usageRate } from './usageEstimate'
import { lastExamModel } from '../components/ModelPick'

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`

/**
 * The level(s) of coverage picked when a week was planned (and quick
 * revision's time), so writing its topics starts with them. Kept on this
 * device, by week.
 */
const COVERAGE_KEY = 'studywise.weekCoverage'
type Coverage = { levels: NoteLevel[]; minutes?: number }
const allCoverage = (): Record<string, Coverage> => {
  try {
    return JSON.parse(localStorage.getItem(COVERAGE_KEY) ?? '{}') as Record<string, Coverage>
  } catch {
    return {}
  }
}
function weekCoverage(weekId: string): Coverage | null {
  const c = allCoverage()[weekId]
  const levels = NOTE_LEVELS.filter((l) => c?.levels?.includes(l) && isNoteLevel(l))
  return levels.length ? { levels, minutes: clampMinutes(c?.minutes) } : null
}
function saveWeekCoverage(weekId: string, c: Coverage): void {
  localStorage.setItem(COVERAGE_KEY, JSON.stringify({ ...allCoverage(), [weekId]: c }))
}

/**
 * Ask whether to plan a week now (with optional instructions that take
 * priority), and start planning if so. Adding files never plans by itself.
 * Returns true when planning started.
 */
export async function offerPlan(week: { id: string; label: string; topics?: { status: string }[] }, opts: { added?: number } = {}): Promise<boolean> {
  const topics = week.topics?.length ?? 0
  // Before spending tokens on a new week: has someone published one made from the same slides?
  if (!topics) {
    const matches = await api.market.similar({ weekId: week.id }).catch(() => [])
    if (matches.length) {
      const a = await askAboutMatches(week.label, matches)
      if (a === null) return false
      if (a !== 'plan') return useMarketWeekHere({ id: a.use, mine: a.mine, courseId: a.courseId, topics: matches.find((m) => m.week.id === a.use)?.week.topics }, week)
    }
  }
  const written = week.topics?.filter((t) => t.status === 'ready').length ?? 0
  const message = [
    opts.added ? `Added ${files(opts.added)} to ${week.label}.` : '',
    topics
      ? `Planning again replaces its ${topics} topic${topics === 1 ? '' : 's'}${written ? `, including ${written} you’ve already written` : ''}. Recall cards you’ve made stay in the deck.`
      : 'Claude reads the files and splits them into topics. You can also add more files first and plan later from the week page.'
  ]
    .filter(Boolean)
    .join(' ')
  const had = weekCoverage(week.id)
  const r = await askPlan(topics ? `Plan ${week.label} again?` : `Plan ${week.label} now?`, {
    message,
    confirmText: topics ? 'Plan again' : 'Plan topics',
    danger: written > 0,
    levels: had?.levels,
    minutes: had?.minutes
  })
  if (r === null) return false
  saveWeekCoverage(week.id, { levels: r.levels, minutes: r.minutes })
  try {
    await api.courses.plan({ weekId: week.id, instructions: r.instructions, test: r.test })
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

const levelList = (levels: NoteLevel[]) => levels.map((l) => NOTE_LEVEL_INFO[l].inline).join(' and ')

type WalkWeek = Pick<WeekFull, 'id' | 'label' | 'walkthrough'>

/**
 * Whether a course looks like a coding one, so writing its weeks starts with
 * the coding walkthrough ticked: it's tailored as practical/coding heavy, a
 * week already has a walkthrough, or it was made a coding course in 1.17.
 */
export const looksLikeCoding = (c: Pick<CourseFull, 'focus' | 'code_lang'> & { weeks: { walkthrough: unknown }[] }): boolean =>
  c.focus.includes('practical') || c.code_lang !== null || c.weeks.some((w) => !!w.walkthrough)

/**
 * Pick the level(s) of detail and write topics. For one written topic, the
 * levels it already has are marked (writing one again replaces just that one).
 * Writing whole weeks (`weeks`) also offers a coding walkthrough of each, as
 * one more option alongside the levels; `coding` ticks it to start with. One
 * topic with `topicWalk` offers a walkthrough of just that topic.
 */
export async function writeTopics(topics: Topic[], opts: { title?: string; levels?: NoteLevel[]; weeks?: WalkWeek[]; coding?: boolean; topicWalk?: boolean } = {}): Promise<boolean> {
  const weeks = opts.weeks ?? []
  if (!topics.length && !weeks.length) return false
  const one = topics.length === 1 ? topics[0] : null
  const name = one ? (one.content?.title ?? one.plan.title) : topics.length ? `${topics.length} topics` : weeks.length === 1 ? weeks[0].label : `${weeks.length} weeks`
  const have = weeks.filter((w) => w.walkthrough)
  const walkTopic = opts.topicWalk && !weeks.length ? one : null
  // Roughly what it'll take of the 5-hour limit (per level written).
  const rate = await usageRate(useStore.getState().version)
  const sections = topics.reduce((n, t) => n + topicSections(t), 0)
  const estimate = estimateText(sections, rate)
  const cost = estimate ? `Writing ${sections} section${sections === 1 ? '' : 's'} should use ${estimate} for each level of detail${guessNote(rate)}.` : ''
  // A level with less coverage than one a topic already has is cut down from those notes, not written from the files again.
  const notes: Partial<Record<NoteLevel, string>> = {}
  for (const l of NOTE_LEVELS) {
    const cut = topics.filter((t) => t.status === 'ready' && stepDownFrom(l, t.levels))
    if (!cut.length) continue
    const from = stepDownFrom(l, cut[0].levels)!
    notes[l] = one ? `cut down from your ${NOTE_LEVEL_INFO[from].inline} notes, so it uses far less` : `${cut.length} of ${topics.length} cut down from fuller notes they have, so they use far less`
  }
  // All from one week that was planned at a level of coverage: start with that.
  const weekIds = [...new Set(topics.map((t) => t.week_id))]
  const planned = weekIds.length === 1 ? weekCoverage(weekIds[0]) : null
  const r = await askWrite(opts.title ?? `Write ${name}`, {
    message: [one?.levels.length ? `Already written as ${levelList(one.levels)}. Every level you write is kept, and you can switch between them.` : '', cost].filter(Boolean).join(' ') || undefined,
    levels: opts.levels ?? (topics.length ? planned?.levels : []),
    minutes: planned?.minutes,
    notes,
    written: one?.levels ?? [],
    coding: weeks.length
      ? {
          // Ticked for a coding course, but not when every week already has one (it would replace them).
          on: !!opts.coding && have.length < weeks.length,
          note: have.length ? (weeks.length === 1 ? 'already written, this replaces it' : `${have.length} of ${weeks.length} weeks have one, this replaces them`) : undefined
        }
      : walkTopic
        ? { on: false, note: walkTopic.walkthrough ? 'just this topic · already written, this replaces it' : 'just this topic' }
        : undefined,
    confirmText: 'Write'
  })
  if (!r) return false
  let started = false
  if (r.levels.length && topics.length) {
    try {
      await api.courses.write({ topicIds: topics.map((t) => t.id), levels: r.levels, instructions: r.instructions, minutes: r.minutes })
      started = true
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  if (r.coding) for (const w of weeks) if (await writeWalkthrough(w, r.instructions)) started = true
  if (r.coding && walkTopic && (await writeWalkthrough(topicWalk(walkTopic), r.instructions))) started = true
  if (started) useStore.getState().bump()
  return started
}

/**
 * Write (or write again) a week's end-of-week test: pick the difficulty first.
 * Returns true when writing started.
 */
export async function writeWeekTest(week: Pick<WeekFull, 'id' | 'label' | 'test'>): Promise<boolean> {
  const again = !!week.test
  const r = await askWeekTest(again ? `Write ${week.label}’s test again?` : `End-of-week test for ${week.label}`, {
    message: again
      ? `You get new questions in place of the ${WEEK_TEST_INFO[week.test!.difficulty].label.toLowerCase()} test you have, and its scores go.`
      : 'Multiple choice only, across every topic of the week, from the week’s files. Take it from memory once you’ve studied the week.',
    confirmText: again ? 'Write it again' : 'Write test',
    initial: week.test?.difficulty
  })
  if (!r) return false
  try {
    await api.courses.writeWeekTest({ weekId: week.id, difficulty: r.difficulty, instructions: r.instructions, model: lastExamModel('week') })
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** What a coding walkthrough is of: a whole week, or one topic in it. */
export type WalkFor = Pick<WeekFull, 'id' | 'label' | 'walkthrough'> & { topicId?: string }
export const topicWalk = (t: Topic): WalkFor => ({ id: t.week_id, topicId: t.id, label: t.content?.title ?? t.plan.title, walkthrough: t.walkthrough })

/**
 * Write (or write again) a week's or a topic's coding walkthrough, with optional
 * instructions ("focus on pointers"). Writing it again loses where you'd got
 * to, so that's asked first. Returns true when writing started.
 */
export async function writeWalkthrough(of: WalkFor, instructions = ''): Promise<boolean> {
  const w = of.walkthrough
  if (w && w.progress.done.length && !(await confirmDialog(`Write ${of.label}’s walkthrough again?`, `You get new steps and exercises in place of these, and where you’d got to (${w.progress.done.length} of ${w.steps.length} steps done) goes.`, { confirmText: 'Write it again' }))) return false
  try {
    await api.courses.writeWalkthrough({ weekId: of.id, ...(of.topicId ? { topicId: of.topicId } : {}), instructions })
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/**
 * Write a quick review of written topics, saved alongside the notes they
 * already have: those stay as they are (and stay shown), the recall cards are
 * reused, and you can switch between the two. Sharing or publishing the week
 * takes both. A topic that already has a quick review gets it rewritten.
 */
export async function writeQuickReview(topics: Topic[], name: string): Promise<boolean> {
  if (!topics.length) return false
  const redo = topics.filter((t) => t.levels.includes('quick')).length
  const r = await askWrite(`Quick review of ${name}`, {
    message: `Just the main ideas, in a few short sections: a topic takes about a third of the time, or the time you give below. Minor details, extra examples and side points are left out. It’s cut down from the standard or in-depth notes you have rather than written from the files again, so it uses far less of your limit. It’s saved alongside them: they stay as they are, the recall cards are reused, and you can switch between them on the week page.${redo ? ` ${redo === topics.length ? 'Its quick review is' : `${redo} of them already have a quick review, which is`} written again.` : ''} Publishing or sharing the week includes both.`,
    levels: ['quick'],
    multi: false,
    written: topics.length === 1 ? topics[0].levels : [],
    confirmText: 'Write quick review'
  })
  if (!r) return false
  try {
    await api.courses.write({ topicIds: topics.map((t) => t.id), levels: r.levels, instructions: r.instructions, keepShown: true, minutes: r.minutes })
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Write (or write again) topics' handouts: aims, short notes, and questions to do on paper or an iPad. Returns true when writing started. */
export async function writeHandouts(topics: Topic[], name: string): Promise<boolean> {
  if (!topics.length) return false
  const have = topics.filter((t) => t.handout)
  const instructions = await askInstructions(have.length ? `Write the handout for ${name} again?` : topics.length === 1 ? `Handout for ${name}` : `Handouts for ${name}`, {
    message: have.length
      ? 'You get new questions in place of these, and your marks on them go. Codes on copies you’ve printed stop working.'
      : `Short notes, worked examples, practice and exam questions, with full answers at the back. Do ${topics.length === 1 ? 'it' : 'them'} on paper or in Goodnotes and get marked as you go. Finishing it ticks the topic off.${topics.length > 1 ? ' One AI call for each topic.' : ''}`,
    placeholder: 'e.g. More proofs, harder exam questions.',
    confirmText: have.length ? 'Write it again' : topics.length === 1 ? 'Write handout' : `Write ${topics.length} handouts`
  })
  if (instructions === null) return false
  try {
    await api.courses.writeHandouts({ topicIds: topics.map((t) => t.id), instructions })
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Show every written topic of a week at a level, where it's written at that level. */
export async function switchWeekLevel(topics: Topic[], level: NoteLevel): Promise<boolean> {
  const change = topics.filter((t) => t.status === 'ready' && t.level !== level && t.levels.includes(level))
  try {
    for (const t of change) await api.courses.setLevel({ topicId: t.id, level })
    useStore.getState().bump()
    return change.length > 0
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Show a topic at another level of detail it's written at. */
export async function switchLevel(topic: Topic, level: NoteLevel): Promise<Topic | null> {
  if (topic.level === level) return topic
  try {
    const t = await api.courses.setLevel({ topicId: topic.id, level })
    useStore.getState().bump()
    return t
  } catch (e) {
    toast(errorText(e), 'bad')
    return null
  }
}

// ---------------------------------------------------------------------------
// Merging duplicate weeks (the same week added twice, or two people's versions)

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const writtenIn = (w: WeekFull) => w.topics.filter((t) => t.status === 'ready').length
const WHAT_MERGES =
  'Every topic, every depth (quick, standard, in-depth…), every section, question and flashcard, its files and its recall cards go into one week. Where both copies cover the same thing, Claude combines their notes into one section: every detail, example and explanation from both is kept, and only points that are repeated or reworded are taken out, so nothing is shortened or summarised. Questions that ask the same thing in other words are kept once (the fuller one, word for word); every other question stays. Your progress and card reviews are kept. Merging needs a connection, since Claude does the combining.'

/**
 * Merging needs Claude to combine the copies, so it can't be done in offline
 * mode. Offline, this says so and offers to turn offline mode off; true when
 * merging can go ahead.
 */
export async function canMergeNow(): Promise<boolean> {
  if (!useStore.getState().offline) return true
  const on = await confirmDialog(
    'Merging needs a connection',
    'Claude combines the copies when they’re merged: it puts their notes together keeping every detail, and takes out only what’s repeated, so merging can’t be done in offline mode. Turn off offline mode to merge now (you need to be online, with Claude set up), or merge later.',
    { confirmText: 'Turn off offline mode' }
  )
  if (!on) return false
  useStore.getState().setOffline(false)
  return true
}

async function runMerge(target: WeekFull, others: WeekFull[]): Promise<boolean> {
  try {
    toast('Merging: Claude is combining the notes and checking the questions. This can take a few minutes.', 'info')
    const r = await api.courses.mergeWeeks({ weekId: target.id, otherIds: others.map((o) => o.id) })
    const parts = [
      r.merged && `${plural(r.merged, 'topic')} combined`,
      r.added && `${plural(r.added, 'topic')} added`,
      r.combined && `notes of ${plural(r.combined, 'section')} combined`,
      r.cards && `${plural(r.cards, 'recall card')} moved over`,
      r.repeats && `${plural(r.repeats, 'repeated question')} kept once`
    ].filter(Boolean)
    toast(`Merged into ${target.label}${parts.length ? `: ${parts.join(', ')}` : ''}.`, 'good')
    useStore.getState().bump()
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

/** Merge copies of the same week in a course into one: the copy with the most written. True when merged. */
export async function mergeDuplicateWeeks(weeks: WeekFull[], title: string): Promise<boolean> {
  if (!(await canMergeNow())) return false
  const target = [...weeks].sort((a, b) => writtenIn(b) - writtenIn(a) || a.position - b.position)[0]
  const others = weeks.filter((w) => w.id !== target.id)
  const ok = await confirmDialog(
    `Merge the ${weeks.length} copies of ${title} into one?`,
    `${WHAT_MERGES} Everything goes into ${target.label} (it has the most written), and ${others.map((w) => w.label).join(', ')} ${others.length === 1 ? 'is' : 'are'} then removed.`,
    { confirmText: 'Merge into one' }
  )
  return ok ? runMerge(target, others) : false
}

/** Pick another week of the course to merge into this one. True when merged. */
export async function mergeWeekWith(course: CourseFull, week: WeekFull): Promise<boolean> {
  const others = course.weeks.filter((w) => w.id !== week.id)
  if (!others.length) {
    toast('This course has no other week to merge in.', 'info')
    return false
  }
  if (!(await canMergeNow())) return false
  // Its duplicate, if it has one, comes picked.
  const dup = duplicateWeekGroups(course.weeks).find((g) => g.weeks.some((w) => w.id === week.id))
  const choice = await chooseDialog(
    `Merge another week into ${week.label}`,
    others.map((w) => ({ value: w.id, label: `${w.label} (${plural(w.topics.length, 'topic')})` })),
    { message: `${WHAT_MERGES} The week you pick is removed afterwards.`, confirmText: 'Merge', initial: dup?.weeks.find((w) => w.id !== week.id)?.id }
  )
  const other = others.find((w) => w.id === choice)
  return other ? runMerge(week, [other]) : false
}
