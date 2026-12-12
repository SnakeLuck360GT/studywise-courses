import { describe, it, expect } from 'vitest'
import { isMultiSelect, markCourseAnswer, mcqAnswers, reorderMcq, sanitizeQuestion, shuffleMcqs, expectedText, type CourseQuestion } from '../../src/shared/course'
import { dealtQuestion, rightAnswer } from '../../src/shared/courseTests'

const base = { type: 'mcq' as const, q: 'Which are noble gases? Select all that apply.', options: ['Neon', 'Oxygen', 'Argon', 'Iron'], answer: 0, hint: '', why: '' }

describe('select all that apply', () => {
  it('keeps two or more right options, in order, with answer the first', () => {
    const q = sanitizeQuestion({ ...base, answers: [2, 0, 2, 9] })!
    expect(q).toMatchObject({ answer: 0, answers: [0, 2] })
    expect(isMultiSelect(q)).toBe(true)
    expect(rightAnswer(q as never)).toBe('Neon; Argon')
    expect(expectedText(q)).toBe('Neon; Argon')
  })
  it('is a normal question with one right option (or none listed)', () => {
    const one = sanitizeQuestion({ ...base, answers: [2] })!
    expect(one).toMatchObject({ answer: 2 })
    expect('answers' in one).toBe(false)
    expect(isMultiSelect(sanitizeQuestion({ ...base, answers: [] })!)).toBe(false)
    expect(mcqAnswers({ answer: 1 })).toEqual([1])
  })
  it('is only right with every right option and nothing else', () => {
    const q = sanitizeQuestion({ ...base, answers: [0, 2] })!
    expect(markCourseAnswer(q, { type: 'multi_select', indices: [2, 0] })?.verdict).toBe('correct')
    expect(markCourseAnswer(q, { type: 'multi_select', indices: [0] })?.verdict).toBe('wrong')
    expect(markCourseAnswer(q, { type: 'multi_select', indices: [0, 1, 2] })?.verdict).toBe('wrong')
    expect(markCourseAnswer(q, { type: 'multiple_choice', index: 0 })?.verdict).toBe('wrong')
  })
  it('keeps the right options right when the options are shuffled', () => {
    const q = sanitizeQuestion({ ...base, answers: [0, 2] }) as Extract<CourseQuestion, { type: 'mcq' }>
    const moved = reorderMcq(q, [3, 2, 1, 0])
    expect(moved.options).toEqual(['Iron', 'Argon', 'Oxygen', 'Neon'])
    expect(mcqAnswers(moved).map((k) => moved.options[k])).toEqual(['Argon', 'Neon'])
    const dealt = dealtQuestion({ ...q, topic: 'x' }, [1, 0, 3, 2]) as typeof q
    expect(mcqAnswers(dealt).map((k) => dealt.options[k]).sort()).toEqual(['Argon', 'Neon'])
    for (const s of shuffleMcqs([q], () => 0.3)) {
      const m = s as typeof q
      expect(mcqAnswers(m).map((k) => m.options[k]).sort()).toEqual(['Argon', 'Neon'])
    }
  })
})
