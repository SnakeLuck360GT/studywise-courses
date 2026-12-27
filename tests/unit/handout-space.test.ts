import { it, expect } from 'vitest'
import { gapCm } from '../../src/shared/handout'

// Room to write on a printed handout, for handwriting rather than print.
const part = (working: string, points = 1, answer = '1') => ({ working, answer, points: Array.from({ length: points }, () => 'p') })
it('leaves more room the more working a part takes, within a page', () => {
  const small = gapCm(part('$x = 1$'))
  const lines = gapCm(part(Array(6).fill('$x = 1$').join('\n\n'), 2))
  expect(small).toBeGreaterThanOrEqual(4)
  // At least a handwritten line, about a centimetre, for each.
  expect(lines).toBeGreaterThan(7)
  expect(gapCm(part('A long sentence of explanation that takes a few lines by hand. '.repeat(5)))).toBeGreaterThan(8)
  expect(gapCm(part('', 5))).toBeGreaterThan(10)
  expect(gapCm(part(Array(60).fill('x').join('\n'), 5))).toBe(20)
})
it('doesn’t count a table that’s filled in where it is', () => {
  expect(gapCm(part('| a | b |\n|---|---|\n' + '| 1 | 2 |\n'.repeat(12)))).toBe(gapCm(part('')))
})
