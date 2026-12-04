import { describe, it, expect } from 'vitest'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkBreaks from 'remark-breaks'
import { isPlainText, plainParagraphs } from '../../src/renderer/src/lib/plainText'

// The Markdown component draws plain text itself, skipping the Markdown pipeline.
// That has to look exactly like what the pipeline would have drawn.

const viaMarkdown = (s: string) => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkBreaks, [remarkMath, { singleDollarTextMath: true }]] }, s)).replace(/\n/g, '')
const viaPlain = (s: string) =>
  renderToStaticMarkup(createElement(Fragment, null, ...plainParagraphs(s).map((lines, i) => createElement('p', { key: i }, ...lines.flatMap((l, j) => (j ? [createElement('br', { key: `b${j}` }), l] : [l]))))))

describe('plain text', () => {
  const plain = [
    'What is the unit of frequency?',
    'hertz',
    'The minimum energy needed to free an electron from a metal surface.',
    'Line one\nline two',
    'First paragraph.\n\nSecond paragraph, with "quotes", commas; colons: and a question?',
    '  padded  ',
    "It's 3 × 10⁸ m/s (in a vacuum).",
    'A — dash, and an apostrophe’s curl.',
    ''
  ]
  for (const s of plain)
    it(`draws ${JSON.stringify(s)} the same as Markdown`, () => {
      expect(isPlainText(s)).toBe(true)
      expect(viaPlain(s)).toBe(viaMarkdown(s))
    })

  it('leaves anything Markdown would change to Markdown', () => {
    for (const s of ['**bold**', '_em_', '`code`', '$E = hf$', '- a list', '1. first', '# Heading', '> quote', 'see https://example.com', 'www.example.com', 'a | b', 'x < y', '[link](x)', '==highlight==', 'a\n---', 'a\n===', '    indented code', 'Tom & Jerry', 'me@example.com', '%%comment%%', '\\escaped', 'a ~~strike~~', 'x^2'])
      expect(isPlainText(s), s).toBe(false)
  })
})
