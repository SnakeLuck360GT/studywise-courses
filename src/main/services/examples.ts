// Example questions kept with a course: pasted text, .md/.txt files, and
// screenshots of past-paper questions. The end-of-course test and cram papers
// both copy their style, so you only upload them once. Screenshots are stored
// as data URLs in the row itself, so they sync to the phone and other
// computers like everything else.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb, uid, now } from '../db'
import { COURSE_TEST_EXAMPLE_CHARS, courseTestExamples, type CourseTestDraft, type CourseTestSetup } from '@shared/course'
import { MAX_EXAMPLE_IMAGES, MAX_EXAMPLE_IMAGE_CHARS, MAX_EXAMPLE_TEXT, codeExampleId, exampleGroup, typedExampleId, type CourseExample, type ExampleGroup } from '@shared/cram'
import { parsePage } from '@shared/worksheet'

const IMAGE_DATA = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/

function rows(courseId: string, group?: ExampleGroup): CourseExample[] {
  const all = getDb().prepare('SELECT * FROM course_examples WHERE course_id = ? ORDER BY position, created_at').all(courseId) as CourseExample[]
  return group ? all.filter((e) => exampleGroup(e) === group) : all
}

/**
 * The course's examples. The first time, example questions typed into an
 * end-of-course test's setup (from before examples were kept with the course)
 * move in here, so they're not lost or sent twice.
 */
export function listExamples(courseId: string): CourseExample[] {
  const have = rows(courseId)
  if (have.length) return have
  const r = getDb().prepare('SELECT test_draft FROM courses WHERE id = ?').get(courseId) as { test_draft: string | null } | undefined
  if (!r?.test_draft) return have
  let draft: CourseTestDraft
  try {
    draft = JSON.parse(r.test_draft) as CourseTestDraft
  } catch {
    return have
  }
  const s = draft.setup
  if (!s?.examples?.trim() && !s?.exampleFiles?.length) return have
  getDb().transaction(() => {
    const setup = adoptSetupExamples(courseId, s)
    getDb().prepare('UPDATE courses SET test_draft = ? WHERE id = ?').run(JSON.stringify({ ...draft, setup }), courseId)
  })()
  return rows(courseId)
}

/**
 * Examples typed or uploaded into a test's setup (by an older version of the
 * app) move into the course's examples; the setup comes back without them, so
 * nothing is sent twice.
 */
export function adoptSetupExamples<T extends Pick<CourseTestSetup, 'examples' | 'exampleFiles'>>(courseId: string, s: T): T {
  const text = s.examples?.trim() ?? ''
  const files = (s.exampleFiles ?? []).filter((f) => f.text.trim())
  if (!text && !files.length) return s.examples === '' && !s.exampleFiles?.length ? s : { ...s, examples: '', exampleFiles: [] }
  if (text) {
    const typed = rows(courseId).find((e) => e.id === typedExampleId(courseId))?.data ?? ''
    if (!typed.includes(text)) setTypedExamples(courseId, [typed.trim(), text].filter(Boolean).join('\n\n'))
  }
  if (files.length) addExamples(courseId, files.map((f) => ({ kind: 'text' as const, name: f.name, data: f.text })))
  return { ...s, examples: '', exampleFiles: [] }
}

/** Add files or screenshots (one with the same name takes the old one's place). */
export function addExamples(courseId: string, items: { kind: 'text' | 'image'; name: string; data: string }[], group: ExampleGroup = 'exam'): CourseExample[] {
  const d = getDb()
  const have = rows(courseId, group)
  const typedId = typedExampleId(courseId, group)
  let images = have.filter((e) => e.kind === 'image').length
  let text = have.filter((e) => e.kind === 'text').reduce((n, e) => n + e.data.length, 0)
  let pos = have.reduce((n, e) => Math.max(n, e.position + 1), 0)
  const ins = d.prepare('INSERT INTO course_examples (id, course_id, kind, name, data, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  d.transaction(() => {
    for (const it of items) {
      const name = it.name.trim().slice(0, 300) || (it.kind === 'image' ? 'Screenshot' : 'Examples')
      const same = have.find((e) => e.name === name && e.id !== typedId)
      if (it.kind === 'image') {
        if (!IMAGE_DATA.test(it.data) || it.data.length > MAX_EXAMPLE_IMAGE_CHARS) throw new Error(`${name} isn’t a picture that can be used (PNG, JPEG or WebP).`)
        if (!same && images >= MAX_EXAMPLE_IMAGES) throw new Error(`At most ${MAX_EXAMPLE_IMAGES} screenshots. Remove some first.`)
        if (!same) images++
      } else {
        if (!it.data.trim()) continue
        text += it.data.length - (same?.data.length ?? 0)
        if (text > MAX_EXAMPLE_TEXT) throw new Error('That’s more example text than can be used. Remove some first.')
      }
      if (same) d.prepare('DELETE FROM course_examples WHERE id = ?').run(same.id)
      ins.run(group === 'code' ? codeExampleId(uid()) : uid(), courseId, it.kind, name, it.data, same ? same.position : pos++, now())
    }
  })()
  return rows(courseId)
}

/** A past paper's pages as pictures (PNG data URLs), the first `max` of them, to add as examples. Computer only. */
export async function pdfPages(data: string, max: number): Promise<{ pages: string[]; total: number }> {
  const file = parsePage(data)
  if (file?.mime !== 'application/pdf') throw new Error('That isn’t a PDF.')
  const { PDFParse } = await import('pdf-parse')
  const parser = new PDFParse({ data: Buffer.from(file.base64, 'base64') })
  try {
    const shots = await parser.getScreenshot({ first: Math.max(1, max), desiredWidth: 1300, imageBuffer: false, imageDataUrl: true })
    return { pages: shots.pages.map((p) => p.dataUrl), total: shots.total }
  } finally {
    await parser.destroy()
  }
}

export function removeExample(id: string): void {
  getDb().prepare('DELETE FROM course_examples WHERE id = ?').run(id)
}

/** The pasted-in examples (one row per course; empty text removes it). */
export function setTypedExamples(courseId: string, text: string, group: ExampleGroup = 'exam'): void {
  const id = typedExampleId(courseId, group)
  if (!text.trim()) {
    getDb().prepare('DELETE FROM course_examples WHERE id = ?').run(id)
    return
  }
  getDb()
    .prepare(
      `INSERT INTO course_examples (id, course_id, kind, name, data, position, created_at) VALUES (?, ?, 'text', '', ?, -1, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`
    )
    .run(id, courseId, text.slice(0, MAX_EXAMPLE_TEXT), now())
}

export interface ExamplesForAI {
  /** Every text example as one block for the prompt, with a note on the screenshots ('' for none at all). */
  text: string
  /** The screenshots, written out as files to attach. */
  files: string[]
  done: () => void
}

/**
 * The course's examples, ready for an AI call: the text as a block, and the
 * screenshots as files (Claude reads them; a local model needs vision). Call
 * done() afterwards to remove the files.
 */
export function examplesForAI(courseId: string, setup?: Pick<CourseTestSetup, 'examples' | 'exampleFiles'>, group: ExampleGroup = 'exam'): ExamplesForAI {
  const all = listExamples(courseId).filter((e) => exampleGroup(e) === group)
  const typed = all.find((e) => e.id === typedExampleId(courseId, group))
  // Anything still in the setup (an older device) counts too.
  const text = courseTestExamples(
    {
      examples: [typed?.data ?? '', setup?.examples ?? ''].filter((x) => x.trim()).join('\n\n'),
      exampleFiles: [...all.filter((e) => e.kind === 'text' && e !== typed).map((e) => ({ name: e.name, text: e.data })), ...(setup?.exampleFiles ?? [])]
    },
    COURSE_TEST_EXAMPLE_CHARS
  )
  const images = all.filter((e) => e.kind === 'image')
  if (!images.length) return { text, files: [], done: () => {} }
  const dir = mkdtempSync(join(tmpdir(), 'studywise-examples-'))
  const files = images.flatMap((e, i) => {
    const m = e.data.match(IMAGE_DATA)
    if (!m) return []
    const f = join(dir, `${group === 'code' ? 'code-' : ''}example-${i + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`)
    writeFileSync(f, Buffer.from(m[2], 'base64'))
    return [f]
  })
  const note = files.length
    ? `Screenshots of example questions (often from real past papers) are attached: ${files.map((f) => f.split(/[\\/]/).pop()).join(', ')}. Read every one first and copy their style too: layout, command words, how marks are shown, number of options, length.`
    : ''
  return { text: [note, text].filter(Boolean).join('\n\n'), files, done: () => rmSync(dir, { recursive: true, force: true }) }
}

/** A test's examples: the exam questions, and with `withCode` the coding examples too (for its coding questions). */
export function testExamplesForAI(courseId: string, setup: Pick<CourseTestSetup, 'examples' | 'exampleFiles'> | undefined, withCode: boolean): ExamplesForAI {
  const exam = examplesForAI(courseId, setup)
  if (!withCode) return exam
  const code = examplesForAI(courseId, undefined, 'code')
  return {
    text: [exam.text, code.text ? `== CODING EXAMPLE QUESTIONS (copy their style for the coding questions only) ==\n${code.text}` : ''].filter(Boolean).join('\n\n'),
    files: [...exam.files, ...code.files],
    done: () => {
      exam.done()
      code.done()
    }
  }
}

export const hasExamples = (courseId: string, setup?: Pick<CourseTestSetup, 'examples' | 'exampleFiles'>) =>
  listExamples(courseId).some((e) => exampleGroup(e) === 'exam') || !!setup?.examples?.trim() || !!setup?.exampleFiles?.length
