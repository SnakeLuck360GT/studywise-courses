import { describe, expect, it } from 'vitest'
import { emptyProgress, questionText, type CourseQuestion, type TopicContent } from '@shared/course'
import { canKnowCheck, offerKnowCheck, knowNeeded, knowPassed, pickKnowQuestions } from '@shared/knowCheck'

const extra = { hint: '', why: '' }
const tf = (q: string): CourseQuestion => ({ type: 'true_false', q, answer: true, ...extra })
const mcq = (q: string): CourseQuestion => ({ type: 'mcq', q, options: ['a', 'b', 'c'], answer: 0, ...extra })
const explain = (q: string): CourseQuestion => ({ type: 'explain', q, model: 'm', points: ['p'], ...extra })
const section = (heading: string, questions: CourseQuestion[] = []) => ({ heading, notes: `All about ${heading}.`, figure: null, questions })
const topic = (check: CourseQuestion[], sections = [section('Photons'), section('Tunnelling'), section('Diffraction')]): TopicContent => ({ title: 'T', goal: '', sections, check })

describe('already know this topic?', () => {
  it('asks four of the topic test, at most one written answer (last), and guessable ones only if short', () => {
    const c = topic([tf('photons yes'), explain('why photons'), explain('why tunnelling'), mcq('photons colour'), mcq('tunnelling width'), mcq('diffraction gap'), tf('no')])
    for (let i = 0; i < 30; i++) {
      const got = pickKnowQuestions(c)
      expect(got.map((g) => g.q.type)).toEqual(['mcq', 'mcq', 'mcq', 'explain'])
    }
  })

  it('spreads over the sections and says which each is about', () => {
    const c = topic([mcq('photons one'), mcq('photons two'), mcq('photons three'), mcq('photons four'), mcq('tunnelling'), mcq('diffraction')])
    for (let i = 0; i < 30; i++) expect(new Set(pickKnowQuestions(c).map((g) => g.covers))).toEqual(new Set([0, 1, 2]))
  })

  it('tops up from the section questions, and asks one more for a long topic', () => {
    const c = topic([mcq('photons test')], [section('Photons', [mcq('p1'), mcq('p2')]), section('Tunnelling', [mcq('t1'), mcq('t2'), mcq('t3')])])
    const first = pickKnowQuestions(c)
    expect(first).toHaveLength(4)
    expect(first.some((g) => questionText(g.q).startsWith('photons test'))).toBe(true)
    const long = topic(Array.from({ length: 8 }, (_, i) => mcq(`q${i}`)), Array.from({ length: 6 }, (_, i) => section(`S${i}`)))
    expect(pickKnowQuestions(long)).toHaveLength(5)
  })

  it('leaves out written answers offline, and isn’t offered with too few questions', () => {
    const c = topic([explain('a'), mcq('b'), mcq('c')])
    expect(canKnowCheck(c)).toBe(true)
    expect(canKnowCheck(c, true)).toBe(false)
    expect(canKnowCheck(null)).toBe(false)
    expect(pickKnowQuestions(c, { offline: true }).some((g) => g.q.type === 'explain')).toBe(false)
  })

  it('is offered once, and only for a topic that isn’t done', () => {
    const content = topic([mcq('a'), mcq('b'), mcq('c')])
    expect(offerKnowCheck({ content, progress: emptyProgress() })).toBe(true)
    expect(offerKnowCheck({ content, progress: { ...emptyProgress(), knowFailed: true } })).toBe(false)
    expect(offerKnowCheck({ content, progress: { ...emptyProgress(), done: true } })).toBe(false)
  })

  it('needs three quarters', () => {
    expect([3, 4, 5].map(knowNeeded)).toEqual([3, 3, 4])
    expect(knowPassed(3, 4)).toBe(true)
    expect(knowPassed(2.5, 4)).toBe(false)
    expect(knowPassed(0, 0)).toBe(false)
  })
})
