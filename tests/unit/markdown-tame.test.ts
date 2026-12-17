import { describe, it, expect } from 'vitest'
import { tameMarkdown } from '../../src/shared/markdownTame'

describe('tameMarkdown', () => {
  it('keeps prices as dollars, not maths', () => {
    expect(tameMarkdown('It costs $5 and $10 later.')).toBe('It costs \\$5 and \\$10 later.')
    expect(tameMarkdown('Rent is $1,200/month')).toBe('Rent is \\$1,200/month')
    expect(tameMarkdown('$5 and $10 is $x$')).toBe('\\$5 and \\$10 is $x$')
    expect(tameMarkdown('from $5 to $6')).toBe('from \\$5 to \\$6')
  })

  it('leaves real maths alone', () => {
    expect(tameMarkdown('Energy is $E = mc^2$ here')).toBe('Energy is $E = mc^2$ here')
    expect(tameMarkdown('$2x + 3$ and $a*b$')).toBe('$2x + 3$ and $a*b$')
    expect(tameMarkdown('$$\na*b\n$$')).toBe('$$\na*b\n$$')
    expect(tameMarkdown('inline $$x*y$$ too')).toBe('inline $$x*y$$ too')
    expect(tameMarkdown('already \\$5')).toBe('already \\$5')
  })

  it('treats a * inside a word as an asterisk', () => {
    expect(tameMarkdown('2*3*4 = 24')).toBe('2\\*3\\*4 = 24')
    expect(tameMarkdown('SELECT a*b*c FROM t')).toBe('SELECT a\\*b\\*c FROM t')
    expect(tameMarkdown('this is *italic* and **bold**')).toBe('this is *italic* and **bold**')
    expect(tameMarkdown('- a list item')).toBe('- a list item')
  })

  it('leaves code alone', () => {
    expect(tameMarkdown('run `echo $HOME and $PATH` now')).toBe('run `echo $HOME and $PATH` now')
    expect(tameMarkdown('```sh\necho $5 $6 a*b*c\n```\nafter $5 $6')).toBe('```sh\necho $5 $6 a*b*c\n```\nafter \\$5 \\$6')
  })
})
