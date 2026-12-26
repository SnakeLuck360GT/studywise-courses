// "How cooked am I" for each course with an exam coming up (see @shared/cooked).

import { getDb } from '../db'
import { getSetting } from '../db/repo'
import { examPhase } from '@shared/course'
import { TARGET_SETTING, cooked, type Cooked } from '@shared/cooked'
import { topicMastery, type Evidence, type TopicMastery } from '@shared/mastery'
import { getCourse } from './course'
import { courseEvidence } from './mastery'

/** Every exam to come, soonest first (or just one course's). */
export function cookedMeters(courseId?: string, now = new Date()): Cooked[] {
  const targets = getSetting<Record<string, number>>(TARGET_SETTING, {})
  const courses = getDb().prepare('SELECT id, exam_date FROM courses WHERE exam_date IS NOT NULL').all() as { id: string; exam_date: string }[]
  const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return courses
    .flatMap((r): Cooked[] => {
      const phase = examPhase(r.exam_date, now)
      if ((courseId && r.id !== courseId) || (phase.phase !== 'steady' && phase.phase !== 'revision')) return []
      const c = getCourse(r.id)
      const topics = c.weeks.flatMap((w) => w.topics.map((t) => ({ t, week: w.label, title: t.content?.title ?? t.plan.title })))
      if (!topics.length) return []
      // Each topic's own test counts too: up to three questions' worth, at how it went.
      const checks = topics.flatMap(({ t, title }): Evidence[] => {
        const { checkScore, checkTotal, lastStudied } = t.progress
        return checkTotal && checkScore !== null && lastStudied ? Array.from({ length: Math.min(3, checkTotal) }, () => ({ topic: title, got: checkScore, of: checkTotal, at: lastStudied })) : []
      })
      const evidence = [...courseEvidence(c.id, c), ...checks]
      const titles = topics.map((x) => x.title)
      const known = (m: TopicMastery) => (m.questions ? m.mean : null)
      const nowMap = topicMastery(titles, evidence, now)
      const beforeMap = topicMastery(titles, evidence.filter((e) => new Date(e.at) < morning), now)
      return [
        cooked({
          courseId: c.id,
          name: c.name,
          examDate: r.exam_date,
          days: phase.days,
          target: targets[c.id],
          topics: topics.map(({ t, week, title }, i) => ({
            id: t.id,
            title,
            week,
            learnt: t.progress.done,
            learntBefore: t.progress.done && !(t.progress.lastStudied && new Date(t.progress.lastStudied) >= morning),
            known: known(nowMap[i]),
            knownBefore: known(beforeMap[i]),
            canTest: !!t.content?.check.length
          }))
        })
      ]
    })
    .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name))
}
