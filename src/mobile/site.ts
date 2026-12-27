// What the website does itself, with no computer to ask: the marketplace, the
// leaderboards, and looking after your own courses. You signed in with your
// marketplace account, so its address and key are the marketplace's here too,
// and the desktop's code runs as it is, in the browser.
//
// A week added here comes in without its slides and files (the website has no
// disk and can't show them; the app brings them in when you update the week
// there). Anything that uploads files (publishing, slides for a request), the AI
// (tasks, merging) and updating a week in place stay in the app.

import { getSetting, setSetting } from '../main/db/repo'
import { getSecret, setSecret } from '../main/secrets'
import * as market from '../main/services/market'
import * as weekShare from '../main/services/weekShare'
import * as marketTasks from '../main/services/marketTasks'
import * as profileBoard from '../main/services/profileBoard'
import * as course from '../main/services/course'
import * as noteOrder from '../main/services/noteOrder'
import { cancelJob, clearFinishedJobs, getJob, listJobs, onJobEvent, startJob } from '../main/jobs'
import type { AddMode } from '@shared/market'
import { setCatchUp } from '../main/services/catchUp'
import { caughtUp, cloudAccount } from './phoneSync'

type Fn = (input: never) => unknown
type Targets = { targets: { marketCourseId: string; courseId: string | null }[]; mode: AddMode; onlyMine?: boolean; levels?: string[] }

/** The signed-in account, as the marketplace's address and key (and none once signed out). */
function useAccount(): void {
  const a = cloudAccount()
  const url = a?.url ?? ''
  if (getSetting<string>('market.url', '') !== url) setSetting('market.url', url || null)
  if ((getSecret('secret.marketKey') ?? '') !== (a?.key ?? '')) setSecret('secret.marketKey', a?.key ?? null)
}
const signedIn = <I, O>(fn: (i: I) => O) => (i: I) => {
  useAccount()
  return fn(i)
}

/** You earned something: the leaderboard hears about it a little later, like in the app. */
export function tellLeaderboard(): void {
  try {
    useAccount()
    profileBoard.pushSoon()
  } catch {
    // Not open yet, or signed out: the next look at the leaderboard sends it.
  }
}

export function siteHandlers(emit: (ev: unknown) => void): Record<string, Fn> {
  weekShare.noFilesOnDisk()
  // A tab reopened after weeks has an old library: nothing automatic happens to it until it has synced.
  setCatchUp({ first: caughtUp, shared: () => true })
  // Downloads run as jobs, like in the app: the Jobs list and the "Added n weeks" message come from these.
  onJobEvent((ev) => emit(ev.type === 'delta' ? { type: 'job:delta', jobId: ev.jobId, text: ev.text } : { type: 'job', job: ev.job }))
  const handlers: Record<string, (i: never) => unknown> = {
    'market.status': () => market.marketStatus(),
    'market.courses': (i?: { q?: string; sort?: 'recent' | 'popular' }) => market.listCourses(i ?? {}),
    'market.course': (i: { id: string }) => market.getCourse(i.id),
    'market.addCourseTest': (i: { courseId: string; testId: string; into: string; author?: string }) => market.addCourseTest(i.courseId, i.testId, i.into, i.author),
    'market.mine': () => market.mine(),
    'market.published': () => market.publishedWeeks(),
    'market.copies': () => market.copies(),
    'market.linkedCourses': (i: { ids: string[] }) => market.linkedCourses(i.ids),
    'market.addedCourseTests': (i: { courseId: string }) => market.addedCourseTests(i.courseId),
    'market.news': () => market.news(),
    'market.seeNews': async (i: { id: string }) => market.seeNews(await market.getCourse(i.id)),
    'market.announcement': () => market.announcement(),
    'market.report': (i: { id: string; reason: string; note?: string }) => market.report(i.id, i.reason, i.note ?? ''),
    'market.similar': (i: { weekId: string }) => market.similar(i.weekId),
    'market.download': async (i: { id: string }) => {
      const file = await market.download(i.id)
      return { file, ...(await weekShare.previewWeek(file)) }
    },
    'market.update': (i: { id: string; mine: boolean; courseId?: string; levels?: string[] }) => market.updateFromMarket(i.id, { mine: i.mine, marketCourseId: i.courseId, levels: i.levels }),
    'market.planAdd': (i: Targets) => market.planAdds(i.targets, i.mode, !!i.onlyMine),
    'market.addMany': async (i: Targets) => {
      const plans = await market.planAdds(i.targets, i.mode, !!i.onlyMine)
      const n = plans.reduce((s, p) => s + p.items.length, 0)
      if (!n) throw new Error('You already have every one of those weeks.')
      return startJob('other', plans.length === 1 ? `Download ${plans[0].name}` : `Download ${n} weeks`, (ctx) => market.addPlanned(plans, ctx, i.levels))
    },
    // Weeks people want: asking, voting, and adding the ones that are done.
    'market.requests': (i?: { courseId?: string }) => marketTasks.listRequests(i?.courseId),
    'market.ask': (i: { courseId?: string; course?: { name: string; module?: string; level?: string }; number: number }) => marketTasks.askForWeek(i),
    'market.askFinish': (i: { weekId: string }) => marketTasks.askToFinish(i.weekId),
    'market.linkedWeek': (i: { weekId: string }) => market.linkedRemoteWeek(i.weekId),
    'market.shareWalkthrough': (i: { weekId: string; remoteWeekId?: string }) => market.shareWalkthrough(i.weekId, i.remoteWeekId),
    'market.askWalk': (i: { weekId: string }) => marketTasks.askForWalkthrough(i.weekId),
    'market.vote': (i: { id: string; on: boolean }) => marketTasks.vote(i.id, i.on),
    'market.removeRequest': (i: { id: string }) => marketTasks.removeRequest(i.id),
    'market.missing': () => marketTasks.missingWeeks(),
    'market.setAutoRequest': (i: { on: boolean }) => marketTasks.setAutoRequest(i.on),
    'market.addReady': (i: { id: string }) => marketTasks.addReady(i.id),
    'market.notNow': (i: { id: string }) => marketTasks.notNow(i.id),
    // Your published weeks: taking one down, and which courses and weeks are kept off the marketplace.
    'market.remove': (i: { id: string }) => market.remove(i.id),
    'market.setHandouts': (i: { courseId: string; on: boolean }) => market.setHandouts(i.courseId, i.on),
    'market.setNoContent': (i: { courseId: string; number: number; on: boolean }) => market.setNoContent(i.courseId, i.number, i.on),
    'courses.setVisibility': (i: { courseId: string; private: boolean }) => market.setCourseVisibility(i.courseId, i.private),
    'courses.setWeekVisibility': (i: { weekId: string; private: boolean }) => market.setWeekVisibility(i.weekId, i.private),
    // The leaderboards, and people's profiles from them.
    'profile.whoami': () => profileBoard.whoami(),
    'profile.leaderboard': () => profileBoard.leaderboard(),
    'profile.player': (i: { name: string }) => profileBoard.player(i.name),
    // A week from the marketplace (downloaded above) into your library: what's in it, then adding it.
    'courses.previewWeek': async (i?: { file?: string }) => (i?.file ? { file: i.file, ...(await weekShare.previewWeek(i.file)) } : null),
    'courses.importWeek': async (i: { file: string; courseId: string | null; weekId?: string; market?: { id: string; mine: boolean; courseId?: string }; levels?: string[] }) => {
      try {
        const r = await weekShare.importWeek(i.file, i.weekId ? { weekId: i.weekId } : i.courseId ? { courseId: i.courseId } : { newCourse: true }, { levels: i.levels })
        if (i.market) market.recordAdded(i.market.id, r.weekId, i.market.mine, i.market.courseId)
        return r
      } finally {
        market.discardDownload(i.file)
      }
    }
  }
  // Your own courses, decks and notes: tidying up needs no AI and no computer.
  const own: Record<string, (i: never) => unknown> = {
    'courses.delete': (i: { id: string; keepDeck?: boolean }) => course.deleteCourse(i.id, !!i.keepDeck),
    'courses.deleteWeek': (i: { weekId: string }) => course.deleteWeek(i.weekId),
    'courses.dismissError': (i: { weekId: string } | { topicId: string }) => course.dismissError(i),
    'courses.duplicates': () => course.duplicateCourses(),
    'courses.removeCards': (i: { cardIds: string[] }) => course.removeTopicCards(i.cardIds),
    'notes.revisionOrder': (i?: { folderId?: string | null }) => ({ ordered: noteOrder.putInRevisionOrder(i?.folderId ?? null) })
  }
  const out: Record<string, Fn> = { ...(own as Record<string, Fn>) }
  for (const [ch, fn] of Object.entries(handlers)) out[ch] = signedIn(fn as (i: unknown) => unknown) as Fn
  // The jobs those downloads run as.
  out['jobs.list'] = (() => listJobs()) as Fn
  out['jobs.get'] = ((i: { id: string }) => getJob(i.id)) as Fn
  out['jobs.cancel'] = ((i: { id: string }) => cancelJob(i.id)) as Fn
  out['jobs.cancelAll'] = (() => listJobs().forEach((j) => j.status === 'running' && cancelJob(j.id))) as Fn
  out['jobs.clear'] = (() => clearFinishedJobs()) as Fn
  return out
}
