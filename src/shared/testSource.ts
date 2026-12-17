// How much of a course's notes go with a test to be written. A test needs the
// ideas it asks about, not the whole course: the notes are sized to the
// questions, and only the topics the plan asks about go (each by how many of
// its questions are on it).

/** About this many characters of notes a question (a few pages: plenty for one question's facts). */
export const TEST_CHARS_PER_QUESTION = 4_000
export const TEST_SOURCE_MIN = 16_000
export const TEST_SOURCE_MAX = 80_000

/** Characters of notes for a test of so many questions. */
export const testSourceChars = (questions: number, perQuestion = TEST_CHARS_PER_QUESTION): number =>
  Math.max(TEST_SOURCE_MIN, Math.min(TEST_SOURCE_MAX, Math.round(Math.max(1, questions) * perQuestion)))

const key = (s: string) => s.trim().toLowerCase()

/**
 * How many characters of each topic's notes to send. A topic gets a share of
 * the budget by how many questions are asked on it; a question on no topic
 * (or on one that isn't there) counts a little toward every topic. Topics the
 * plan doesn't ask about get nothing, unless it asks about none of them, when
 * they share it evenly. A topic with less to say than its share passes the rest
 * on to the others.
 */
export function topicShares(topics: { title: string; length: number }[], asked: string[] | null, budget: number): number[] {
  if (!topics.length) return []
  const index = new Map<string, number[]>()
  topics.forEach((t, i) => index.set(key(t.title), [...(index.get(key(t.title)) ?? []), i]))
  const weight = topics.map(() => 0)
  let loose = 0
  for (const a of asked ?? []) {
    // "Topic A + Topic B": a question across topics counts toward each.
    const parts = index.has(key(a)) ? [a] : a.split(' + ')
    const hits = parts.map((p) => index.get(key(p))).filter((h): h is number[] => !!h)
    if (!hits.length) loose++
    for (const hit of hits) for (const i of hit) weight[i] += 1 / hit.length / hits.length
  }
  if (!weight.some((w) => w > 0)) weight.fill(1)
  else if (loose) for (let i = 0; i < weight.length; i++) weight[i] += loose / topics.length

  // Share it out, then again whatever the shorter topics didn't need.
  const out = topics.map(() => 0)
  let open = topics.map((_, i) => i).filter((i) => weight[i] > 0 && topics[i].length > 0)
  let left = budget
  while (open.length && left > 0) {
    const total = open.reduce((n, i) => n + weight[i], 0)
    const filled: number[] = []
    for (const i of open) {
      const share = Math.floor((left * weight[i]) / total)
      if (topics[i].length - out[i] <= share) filled.push(i)
    }
    if (!filled.length) {
      for (const i of open) out[i] += Math.floor((left * weight[i]) / total)
      break
    }
    for (const i of filled) {
      left -= topics[i].length - out[i]
      out[i] = topics[i].length
    }
    open = open.filter((i) => !filled.includes(i))
  }
  return out
}
