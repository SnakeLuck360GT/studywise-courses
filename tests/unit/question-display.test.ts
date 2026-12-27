// What a question shows: the wrong word found, things to sort mixed, and code not drawn as maths or highlights.
import { describe, expect, it } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { blankTexts, markCourseAnswer, parseBlanks, reshuffleQuestion, shuffleMcqs, wordTokens, wrongWordIndex, type CourseQuestion } from '@shared/course'
import { mixedOrder, seededRandom } from '@shared/questions'
import { inlineText, tameMarkdown } from '@shared/markdownTame'
import { remarkObsidian } from '../../src/renderer/src/components/obsidianMarkdown'

const draw = (s: string) => renderToStaticMarkup(h(ReactMarkdown, { remarkPlugins: [remarkObsidian] }, s))

describe('spot the wrong word', () => {
  it.each([
    ['BM25 normally uses k = 2 and b = 0.5 as its values.', '0.5', '0.5'],
    ['Bit 31 holds imm[12] and bit 7 holds imm[10].', 'imm[10]', 'imm[10].'],
    ['What is left has total probability p(φ).', 'p(φ)', 'p(φ).'],
    ['The delete list of go(Object,Room1,Room2) says so.', 'go', 'go(Object,Room1,Room2)'],
    ['A function called 10,000 times is worth it.', '10,000', '10,000'],
    ['It `opens the file` first.', 'opens', '`opens`'],
    ['The highest frequency frees electrons.', 'highest', 'highest']
  ])('finds it in “%s”', (text, wrong, word) => {
    const i = wrongWordIndex(text, wrong)
    expect(wordTokens(text)[i]).toBe(word)
    const q = { type: 'wrong_word', text, wrong, correct: 'x', why: '', hint: '' } as unknown as CourseQuestion
    expect(markCourseAnswer(q, { type: 'wrong_word', index: i })?.verdict).toBe('correct')
    expect(markCourseAnswer(q, { type: 'wrong_word', index: i === 0 ? 1 : 0 })?.verdict).toBe('wrong')
  })

  it('keeps maths as one word and formatting on each word', () => {
    expect(wordTokens('So $a + b$ is **very big** in `int x`, for $5 or $6.')).toEqual(['So', '$a + b$', 'is', '**very**', '**big**', 'in', '`int`', '`x`,', 'for', '$5', 'or', '$6.'])
  })
})

describe('sort questions', () => {
  it('never come group by group, taking turns, or as written, when there’s another way', () => {
    for (const groups of [['a', 'a', 'a', 'b', 'b', 'b'], ['a', 'b', 'a', 'b', 'a', 'b'], ['a', 'b', 'c', 'a', 'b', 'c']])
      for (let s = 0; s < 200; s++) {
        const o = mixedOrder(groups, seededRandom(`s${s}`))
        expect([...o].sort()).toEqual(groups.map((_, i) => i))
        expect(['aaabbb', 'bbbaaa', 'ababab', 'bababa', 'abcabc', 'bcabca', 'cabcab', 'acbacb']).not.toContain(o.map((i) => groups[i]).join(''))
      }
    expect(mixedOrder(['a', 'b'], () => 0.5)).toHaveLength(2)
  })

  it('are mixed when a topic starts and when they come back, each item keeping its group', () => {
    const q = { type: 'sort', q: 'Which?', buckets: ['A', 'B'], items: 'aaabbb'.split('').map((b, i) => ({ item: `${b}${i}`, bucket: b.toUpperCase() })), why: '', hint: '' } as unknown as Extract<CourseQuestion, { type: 'sort' }>
    const seen = new Set<string>()
    for (let i = 0; i < 30; i++)
      for (const r of [shuffleMcqs([q])[0], reshuffleQuestion(q)] as (typeof q)[]) {
        expect(r.items.every((x) => x.item[0].toUpperCase() === x.bucket)).toBe(true)
        expect(['AAABBB', 'BBBAAA', 'ABABAB', 'BABABA']).not.toContain(r.items.map((x) => x.bucket).join(''))
        seen.add(r.items.map((x) => x.item).join())
      }
    expect(seen.size).toBeGreaterThan(5)
  })
})

describe('code in the text', () => {
  it('isn’t highlighted between two ==, while a highlight still is', () => {
    for (const s of ['x == 1 and y == 2', '`a` a==b and c==d', '== different from ===', "(X == 2'b10) || (X == 2'b11)"]) expect(draw(s)).not.toContain('<mark>')
    expect(draw('This is ==the key idea==.')).toContain('<mark>the key idea</mark>')
    expect(draw('==Start== and ==two words==')).toBe('<p><mark>Start</mark> and <mark>two words</mark></p>')
  })

  it('isn’t maths when the dollars are MongoDB’s', () => {
    for (const s of ['{"$or": [{"pyears": {"$gte": 3}}]}', '{"$group":{"_id":"$brand"}}', 'Use $and/$or here', "{'$avg': '$price'}"]) expect(tameMarkdown(s).replace(/\\\$/g, '')).not.toContain('$')
    for (const s of ['$x^2$', 'the $n$th and $i$-th', '$\\{a, b\\}$', '$a<b$', '$\\frac{1}{2}$']) expect(tameMarkdown(s)).toBe(s)
  })

  it('draws the few tags people write, and leaves others as text', () => {
    expect(draw('Student(<u>stuid</u>, age)<br>H<sub>2</sub>O')).toMatch(/<u>stuid<\/u>, age\)<br\/>\s*H<sub>2<\/sub>O/)
    expect(draw('a <script>alert(1)</script> b')).not.toContain('<script>')
    expect(draw('a <u onclick="x">b</u>')).not.toContain('<u')
  })

  it('inside a line is never a list, heading, quote or rule', () => {
    for (const [t, out] of [['2.', '2.'], ['1) x', '1) x'], ['-', '-'], ['- x', '- x'], ['# x', '# x'], ['> x', '&gt; x'], ['---', '---'], ['***', '***'], ['-5', '-5'], ['**b** 3.', '<strong>b</strong> 3.']]) expect(draw(inlineText(t))).toBe(`<p>${out}</p>`)
  })

  it('keeps code whole across a blank', () => {
    expect(blankTexts(parseBlanks('Use `find([[query]])` or **a [[b]] c** `[[x]]`.').segments)).toEqual(['Use `find(`', '', '`)` or **a** ', '', ' **c** ', '', '.'])
  })
})
