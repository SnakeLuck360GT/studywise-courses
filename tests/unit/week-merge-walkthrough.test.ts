import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { mergeWeekZips } from '../../src/main/services/weekMerge'

// A minimal .studyweek: no topics, files or cards, just the week row.
async function weekZip(week: Record<string, unknown>): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, course: { name: 'Python 101' }, week: { label: 'Week 1', status: 'ready', ...week }, topics: [], cards: [], files: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

describe('merging copies of a week', () => {
  it('keeps a coding walkthrough and an end-of-week test that only one copy has', async () => {
    const walk = JSON.stringify({ title: 'Loops', language: 'Python', steps: [{}], progress: { step: 0, done: [] } })
    const test = JSON.stringify({ questions: [{}] })
    const { json } = await mergeWeekZips([await weekZip({}), await weekZip({ walkthrough: walk }), await weekZip({ test })], { dryRun: true })
    expect(json.week.walkthrough).toBe(walk)
    expect(json.week.test).toBe(test)
  })

  it('leaves them empty when no copy has one', async () => {
    const { json } = await mergeWeekZips([await weekZip({}), await weekZip({})], { dryRun: true })
    expect(json.week.walkthrough).toBeNull()
    expect(json.week.test).toBeNull()
  })
})
