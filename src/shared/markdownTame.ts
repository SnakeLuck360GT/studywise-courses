// Markdown as people (and Claude) actually write it, before it's drawn.
//
// Two things went wrong in notes and questions:
//  - `$` starts inline maths, so "it costs $5 and $10 later" drew "5 and " as
//    a formula, in KaTeX's red when it didn't parse.
//  - `*` between letters or digits is emphasis in Markdown, so "2*3*4" or
//    "SELECT a*b*c" came out with the middle in italics.
//
// So a `$` only opens maths when it could under pandoc's rules: the opening
// `$` has no space after it, and the next `$` on the line closes it with no
// space before it and no digit after it. Any other `$` is just a dollar. And a
// `*` with a letter or digit on both sides is just an asterisk. `$$` display
// maths, `\$`, and anything in code (`spans` and fenced blocks) stay as they are.

const FENCE = /^(\s*)(`{3,}|~{3,})/

/** `*` between two letters or digits (any script) is an asterisk, not emphasis. */
const tameStars = (line: string) => line.replace(/(?<=[\p{L}\p{N}])\*(?=[\p{L}\p{N}])/gu, '\\*')

/** Escapes the dollars on one line (code spans already masked) that can't be maths, and asterisks inside words outside the maths. */
function tameLine(line: string): string {
  const out: string[] = []
  let i = 0
  const escaped = (k: number) => {
    let n = 0
    for (let j = k - 1; j >= 0 && line[j] === '\\'; j--) n++
    return n % 2 === 1
  }
  /** The next lone `$` (not `$$`, not escaped) from `k`, or -1. */
  const nextLone = (k: number): number => {
    for (let j = k; j < line.length; j++) {
      if (line[j] !== '$' || escaped(j)) continue
      if (line[j + 1] === '$') {
        j++
        continue
      }
      if (line[j - 1] === '$') continue
      return j
    }
    return -1
  }
  let from = 0
  for (;;) {
    const open = nextLone(from)
    if (open < 0) break
    const close = nextLone(open + 1)
    const opens = open + 1 < line.length && !/\s/.test(line[open + 1])
    const closes = close > open + 1 && !/\s/.test(line[close - 1]) && !/\d/.test(line[close + 1] ?? '')
    if (opens && closes) {
      out.push(tameStars(line.slice(i, open)), line.slice(open, close + 1))
      i = close + 1
      from = close + 1
      continue
    }
    // Not maths: a dollar. The next one gets its own chance to open.
    out.push(tameStars(line.slice(i, open)), '\\$')
    i = open + 1
    from = open + 1
  }
  out.push(tameStars(line.slice(i)))
  return out.join('')
}

/** Masks `code spans` and $$display maths$$ on a line so nothing in them changes; returns the line and how to put them back. */
function maskCode(line: string): [string, (s: string) => string] {
  const spans: string[] = []
  const masked = line.replace(/(`+)(?:(?!\1)[\s\S])*?\1|(?<!\\)\$\$[\s\S]*?\$\$/g, (m) => {
    spans.push(m)
    return `\u{F0000}${spans.length - 1}\u{F0001}`
  })
  return [masked, (s) => s.replace(/\u{F0000}(\d+)\u{F0001}/gu, (_, n) => spans[Number(n)])]
}

/** The Markdown with dollars that aren't maths and asterisks inside words escaped. */
export function tameMarkdown(md: string): string {
  if (!md.includes('$') && !md.includes('*')) return md
  const lines = md.split('\n')
  let fence: string | null = null
  let display = false
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k]
    const f = FENCE.exec(line)
    if (fence) {
      if (f && f[2][0] === fence[0] && f[2].length >= fence.length) fence = null
      continue
    }
    if (f) {
      fence = f[2]
      continue
    }
    // A $$ … $$ block over several lines: its lines are maths.
    const pairs = (line.match(/(?<!\\)\$\$/g) ?? []).length
    if (display) {
      if (pairs % 2 === 1) display = false
      continue
    }
    if (pairs % 2 === 1 && /^\s*\$\$/.test(line)) {
      display = true
      continue
    }
    // Indented code (four spaces or a tab, not a list item): left as it is.
    if (/^(?: {4}|\t)/.test(line) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) continue
    const [masked, restore] = maskCode(line)
    lines[k] = restore(tameLine(masked))
  }
  return lines.join('\n')
}
