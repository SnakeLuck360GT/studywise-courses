// The course's topic map (see src/shared/mastery.ts): how well you know each
// topic, from every cram paper, end-of-course test, end-of-week test, coding
// test, handout and worksheet you've done on this course.

import { getSetting } from '../db/repo'
import { getCourse } from './course'
import { listTests, listWeekTests } from './courseTestStore'
import { getCram } from './cram'
import { listCodeTests } from './codeTests'
import { worksheetEvidence } from './worksheets'
import { CODE_TESTS_SETTING, cleanCodeTests } from '@shared/codeTest'
import { topicMastery, dueChecks, isStale, splitTopics, type AskedQuestion, type Evidence, type TopicMapData } from '@shared/mastery'
import { daysUntil, type Cram } from '@shared/cram'
import { handoutGoes, handoutMisses } from '@shared/handout'
import type { CourseFull } from '@shared/course'

/** The course's topic titles, in course order (each once). */
export function courseTopicTitles(c: Pick<CourseFull, 'weeks'>, weekIds: string[] = []): string[] {
  const weeks = weekIds.length ? c.weeks.filter((w) => weekIds.includes(w.id)) : c.weeks
  return [...new Set(weeks.flatMap((w) => w.topics.map((t) => t.content?.title ?? t.plan.title)))]
}

/** Every cram question you've handed in, for spaced re-checks. */
export function askedQuestions(cram: Pick<Cram, 'papers'>): AskedQuestion[] {
  return cram.papers.flatMap((p) => {
    const r = p.result
    if (!r) return []
    return p.questions.flatMap((q, i): AskedQuestion[] => {
      const a = r.answers[i]
      if (!a) return []
      return [{ key: `${p.id}:${i}`, recheck: p.rechecks?.[i] ?? null, topic: q.topic ?? '', kind: q.type === 'explain' ? 'essay' : q.type, q: q.q, at: r.at, got: a.got, of: a.of, sure: a.sure }]
    })
  })
}

/** Everything marked on the course, a question at a time. */
export function courseEvidence(courseId: string, c: CourseFull = getCourse(courseId), cram: Cram = getCram(courseId)): Evidence[] {
  const out: Evidence[] = []
  for (const p of cram.papers) {
    if (!p.result) continue
    p.questions.forEach((q, i) => {
      const a = p.result!.answers[i]
      if (a && q.topic) out.push({ topic: q.topic, got: a.got, of: a.of, at: p.result!.at, sure: a.sure })
    })
  }
  for (const t of [...listTests(courseId), ...listWeekTests(courseId)])
    for (const at of t.attempts)
      for (const a of at.answers) {
        const q = t.questions[a.i]
        if (q?.topic) out.push({ topic: q.topic, got: a.got, of: a.of, at: at.at, sure: a.guessed ? 'guess' : undefined })
      }
  // Coding tests Claude wrote: each question names its topic.
  for (const t of listCodeTests(courseId))
    for (const at of t.attempts)
      at.results.forEach((r, i) => {
        const topic = t.questions[i]?.topic
        if (topic) out.push({ topic, got: r.ok ? 1 : 0, of: 1, at: at.at })
      })
  // Older coding tests: each question's topic is its walkthrough step's (or the topic's, for a topic's walkthrough).
  const goes = cleanCodeTests(getSetting<unknown>(CODE_TESTS_SETTING, {}))[courseId] ?? []
  for (const g of goes)
    for (const q of g.questions) {
      const [weekId, topicId, step] = q.key.split(':')
      const w = c.weeks.find((x) => x.id === weekId)
      if (!w) continue
      const t = topicId ? w.topics.find((x) => x.id === topicId) : null
      const topic = t ? (t.content?.title ?? t.plan.title) : (w.walkthrough?.steps[Number(step)]?.topic ?? '')
      if (topic) out.push({ topic, got: q.ok ? 1 : 0, of: 1, at: g.at })
    }
  // Handout questions: every go at each, so one got right after getting it wrong isn't taken as known.
  for (const t of c.weeks.flatMap((w) => w.topics)) {
    if (t.handout) out.push(...handoutGoes(t.handout).map((g) => ({ topic: t.content?.title ?? t.plan.title, ...g })))
  }
  // Worksheets marked from photos of your work.
  out.push(...worksheetEvidence(courseId))
  return out
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** What you got wrong on the handouts of these topics, for a cram paper to test again ('' for nothing). */
export function handoutMissesText(c: Pick<CourseFull, 'weeks'>, topics: readonly string[]): string {
  const wanted = new Set(topics.flatMap(splitTopics).map((t) => t.toLowerCase()))
  const seen = new Set<string>()
  const lines = c.weeks
    .flatMap((w) => w.topics)
    .flatMap((t) => {
      const title = t.content?.title ?? t.plan.title
      if (!t.handout || !wanted.has(title.toLowerCase()) || seen.has(title.toLowerCase())) return []
      seen.add(title.toLowerCase())
      return handoutMisses(t.handout)
        .slice(0, 5)
        .map((m) => `- ${title}: missed "${clip(m.point, 160)}" on "${clip(m.q, 120)}"${m.since ? ' (got it on a later go)' : ''}`)
    })
  return lines.slice(0, 40).join('\n')
}

export type TopicMap = TopicMapData

/** The course's topic map. */
export function topicMap(courseId: string): TopicMap {
  const c = getCourse(courseId)
  const cram = getCram(courseId)
  const titles = courseTopicTitles(c)
  const weekOf = new Map(c.weeks.flatMap((w) => w.topics.map((t) => [(t.content?.title ?? t.plan.title).toLowerCase(), w.label])))
  const evidence = courseEvidence(courseId, c, cram)
  const now = new Date()
  const topics = topicMastery(titles, evidence, now).map((m) => ({ ...m, week: weekOf.get(m.topic.toLowerCase()) ?? '', stale: isStale(m, now) }))
  return { topics, due: dueChecks(askedQuestions(cram), { now, daysToExam: daysUntil(c.exam_date, now) }).length, marked: evidence.length > 0 }
}
