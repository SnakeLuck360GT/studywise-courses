// The maths stylesheet has to be from the same KaTeX that draws the maths:
// class names change between versions, and powers come out full size.
import { it, expect } from 'vitest'
import { createRequire } from 'node:module'

it('draws maths and styles it with the same KaTeX', () => {
  const here = createRequire(import.meta.url)
  const drawing = createRequire(here.resolve('rehype-katex'))
  expect(here('katex/package.json').version).toBe(drawing('katex/package.json').version)
})
