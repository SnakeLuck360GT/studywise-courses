// Text that Markdown would draw as it is: no formatting characters, maths,
// links, lists, headings, quotes or indented code. Most flashcards are like
// this, and drawing them directly skips the Markdown and maths pipeline, which
// matters with thousands of cards on a slow computer.

const NOT_PLAIN = /[\\`*_~[\]<>|$=^%&@{}]|:\/\/|www\.|^[ \t]*(?:[-+#>]|\d+[.)])|^(?: {4}|\t)/m

export const isPlainText = (s: string): boolean => !NOT_PLAIN.test(s)

/** Its paragraphs (split at blank lines), each as its lines (kept apart, as remark-breaks does). */
export function plainParagraphs(text: string): string[][] {
  const t = text.trim()
  if (!t) return []
  return t.split(/\n[ \t]*\n\s*/).map((p) => p.split('\n').map((l) => l.trim()))
}
