// npm run ai:code-test-check
// Has real Claude write coding tests from a small Python + SQL course, with
// different weeks, kinds, counts, difficulties and example questions, and
// checks it did what was asked: only the weeks picked, exactly the kinds and
// counts, harder at "hard" than at "easy", in the examples' style when asked,
// and every answer runs (Python and SQL, run on this computer) and marks right
// while blank answers mark wrong. Writes what it got to ./real-check-out/.
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { JobContext } from '../src/main/jobs'
import { addonFor, type RunRequest, type RunResult } from '../src/shared/codeAddons'
import { blankAnswer, markCodeAnswer, sourceOf, type CodeAnswer, type CodeTestQuestion, type CodeTestSetup, type SavedCodeTest } from '../src/shared/codeTest'
import { isCodeExercise } from '../src/shared/walkthrough'

// The app's modules read where to keep data when they load, so it's set first.
const work = mkdtempSync(join(tmpdir(), 'studywise-codetest-real-'))
process.env.STUDYWISE_DATA_DIR = work
const outDir = resolve('real-check-out')
mkdirSync(outDir, { recursive: true })
const python = process.platform === 'win32' ? 'python' : 'python3'

// ---------------------------------------------------------------------------
// Running code on this computer: Python with the local python, SQL with sql.js (SQLite, as the add-on uses).

// eslint-disable-next-line @typescript-eslint/no-require-imports
const initSqlJs = require('sql.js') as (o?: unknown) => Promise<{ Database: new () => { exec: (s: string) => { columns: string[]; values: unknown[][] }[]; close: () => void } }>
let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null

async function run(r: RunRequest): Promise<RunResult> {
  const t = Date.now()
  const addon = addonFor(r.language)
  if (addon === 'python') {
    const file = join(work, `run-${Math.random().toString(36).slice(2)}.py`)
    writeFileSync(file, [r.setup ?? '', r.code, r.test ?? ''].filter((x) => x.trim()).join('\n'))
    const p = spawnSync(python, [file], { input: r.stdin ?? '', encoding: 'utf8', timeout: 10_000 })
    return { ok: p.status === 0, output: (p.stdout ?? '').replace(/\r\n/g, '\n'), error: p.status === 0 ? null : (p.stderr || 'failed'), ms: Date.now() - t }
  }
  if (addon === 'sql') {
    SQL ??= await initSqlJs()
    const db = new SQL.Database()
    try {
      if (r.setup?.trim()) db.exec(r.setup)
      const res = db.exec([r.code, r.test ?? ''].filter((x) => x.trim()).join(';\n'))
      const tables = res.map((x) => ({ columns: x.columns, rows: x.values as (string | number | null)[][] }))
      const names = (db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY lower(name)")[0]?.values ?? []).map((v) => String(v[0]))
      const state = JSON.stringify(names.map((n) => { const x = db.exec(`SELECT * FROM "${n}"`)[0]; return { name: n, columns: x?.columns ?? [], rows: x?.values ?? [] } }))
      return { ok: true, output: tables.map((x) => [x.columns.join(' | '), ...x.rows.map((row) => row.join(' | '))].join('\n')).join('\n\n'), error: null, tables, state, ms: Date.now() - t }
    } catch (e) {
      return { ok: false, output: '', error: (e as Error).message, ms: Date.now() - t }
    } finally {
      db.close()
    }
  }
  return { ok: false, output: '', error: `Can't run ${r.language} here`, ms: 0 }
}

// ---------------------------------------------------------------------------
// A small course: Python, then SQL, then a week that's never picked.

const WEEK1 = `# Week 1: Python lists, loops and functions
## Lists
A list holds items in order: \`nums = [3, 1, 4]\`. \`len(nums)\` is 3. \`nums.append(5)\` adds to the end. Index from 0: \`nums[0]\` is 3; \`nums[-1]\` is the last item. Slicing: \`nums[1:3]\` is \`[1, 4]\`.
## For loops and range
\`for x in nums:\` visits each item. \`range(n)\` counts 0 to n-1; \`range(a, b)\` counts a to b-1; \`range(a, b, step)\`.
\`\`\`python
total = 0
for i in range(1, 4):
    total += i
print(total)  # 6
\`\`\`
## While loops
\`while cond:\` repeats while cond is true. \`break\` leaves the loop; \`continue\` skips to the next go.
## Functions
\`def name(params):\` defines a function; \`return\` gives a value back. A function with no return gives None.
\`\`\`python
def evens(xs):
    out = []
    for x in xs:
        if x % 2 == 0:
            out.append(x)
    return out
\`\`\`
## Integer division and modulo
\`7 // 2\` is 3, \`7 % 2\` is 1, \`7 / 2\` is 3.5.
## Dictionaries
\`ages = {"ana": 20}\`; \`ages["bo"] = 19\` adds a key; \`for k, v in ages.items():\` loops over pairs; \`ages.get("cy", 0)\` gives 0 when it's missing.
`
const WEEK2 = `# Week 2: SQL queries
## SELECT and WHERE
\`SELECT name, pay FROM staff WHERE pay > 20;\` picks columns and filters rows. \`AND\`, \`OR\`, \`NOT\`, \`IS NULL\` (never \`= NULL\`).
## ORDER BY and LIMIT
\`ORDER BY pay DESC, name\` sorts; \`LIMIT 3\` keeps the first 3.
## Aggregates and GROUP BY
\`COUNT(*)\`, \`SUM(pay)\`, \`AVG(pay)\`, \`MIN\`, \`MAX\`. \`GROUP BY dept\` gives one row per group; \`HAVING COUNT(*) > 2\` filters groups (WHERE filters rows before grouping).
## Joins
\`SELECT s.name, d.title FROM staff s JOIN dept d ON s.dept_id = d.id;\` matches rows. \`LEFT JOIN\` keeps staff with no dept (their dept columns are NULL).
## Subqueries
\`SELECT name FROM staff WHERE pay > (SELECT AVG(pay) FROM staff);\`
`
const WEEK3 = `# Week 3: Python classes (NEVER-PICKED-WEEK)
## Classes
\`class Dog:\` with \`def __init__(self, name):\` and \`self.name = name\`. Methods take self. Inheritance: \`class Puppy(Dog):\`.
`
const EXAMPLES = `Here are past exam questions from this module. Every question begins with "Scenario:" describing a small real-world situation, then says what to do, then gives the marks in square brackets.

Scenario: A café keeps its daily takings in a list. Write a function best_day(takings) that returns the index of the day with the highest takings. [5 marks]

Scenario: A gym stores members in a table members(id, name, joined, plan). Write a query listing the names of members on the 'gold' plan who joined after 2020, newest first. [4 marks]

Scenario: A library system has this code to count overdue books, but it always gives one too few. Find and fix the bug. [3 marks]`

const ctx = (label: string): JobContext => ({ signal: new AbortController().signal, progress: (m) => process.stdout.write(`\r  ${label}: ${m.padEnd(70)}`), delta: () => {}, meta: () => {} })

const right = (q: CodeTestQuestion): CodeAnswer => {
  const e = q.exercise
  const a = blankAnswer(e)
  if (isCodeExercise(e)) return { ...a, code: e.solution }
  if (e.kind === 'fill') return { ...a, blanks: e.blanks.map((b) => b.answer) }
  return e.kind === 'predict' ? { ...a, output: e.output } : a
}
const lines = (s: string) => s.split('\n').filter((l) => l.trim()).length

interface Report {
  name: string
  ok: boolean
  problems: string[]
  stats: Record<string, number | string>
  test: SavedCodeTest
}

let codeTests: typeof import('../src/main/services/codeTests')
let friendlyError: (e: unknown) => string

async function check(name: string, courseId: string, setup: Partial<CodeTestSetup>, picked: { id: string; label: string }[], o: { styled?: boolean } = {}): Promise<Report> {
  const t0 = Date.now()
  const r = await codeTests.writeCodeTest(courseId, setup, ctx(name))
  const t = codeTests.getCodeTest(r.testId)
  const problems: string[] = []
  const want = setup.count!
  if (t.questions.length !== want) problems.push(`asked for ${want} questions, got ${t.questions.length}`)
  const kinds = t.questions.map((q) => q.exercise.kind)
  for (const k of new Set(kinds)) if (!setup.kinds!.includes(k)) problems.push(`a ${k} question wasn't asked for`)
  for (const k of setup.kinds!) if (!kinds.includes(k)) problems.push(`no ${k} question`)
  for (const q of t.questions) {
    if (!picked.some((w) => w.id === q.weekId)) problems.push(`question on a week not picked: ${q.week}`)
    if (/class\s+\w+|__init__|NEVER-PICKED/.test(JSON.stringify(q.exercise))) problems.push(`question uses week 3 (never picked): ${q.q.slice(0, 60)}`)
  }
  // Every answer runs and marks right; a blank one marks wrong.
  let ran = 0
  for (const [i, q] of t.questions.entries()) {
    const m = await markCodeAnswer(sourceOf(q), right(q), run, 0)
    if (m.ran) ran++
    if (!m.check.ok) problems.push(`Q${i + 1} (${q.language} ${q.exercise.kind}) its own answer marked wrong: ${m.check.message} ${m.got?.error ?? ''}`.trim())
    const m2 = await markCodeAnswer(sourceOf(q), blankAnswer(q.exercise), run, 0)
    if (m2.check.ok) problems.push(`Q${i + 1} a blank answer marked right`)
    // A second set of example data: the answer still has to be right.
    if (isCodeExercise(q.exercise) && (q.databases?.[0]?.variants.length ?? 0) > 1) {
      const m3 = await markCodeAnswer(sourceOf(q), right(q), run, 1)
      if (!m3.check.ok) problems.push(`Q${i + 1} its own answer wrong on the second set of data: ${m3.check.message}`)
    }
  }
  const writes = t.questions.filter((q) => isCodeExercise(q.exercise))
  const solLines = writes.map((q) => lines((q.exercise as { solution: string }).solution))
  const stats = {
    seconds: Math.round((Date.now() - t0) / 1000),
    questions: t.questions.length,
    kinds: kinds.join(','),
    languages: [...new Set(t.questions.map((q) => q.language))].join(','),
    weeks: [...new Set(t.questions.map((q) => q.week))].join(','),
    ran: `${ran}/${t.questions.length}`,
    predictOutputsFixed: r.fixed,
    avgSolutionLines: solLines.length ? +(solLines.reduce((a, b) => a + b, 0) / solLines.length).toFixed(1) : 0,
    blankStarters: writes.filter((q) => q.exercise.kind === 'write' && !(q.exercise as { starter: string }).starter.trim()).length,
    joins: t.questions.filter((q) => /\bJOIN\b/i.test(JSON.stringify(q.exercise))).length,
    avgTaskWords: +(t.questions.reduce((n, q) => n + q.exercise.task.split(/\s+/).length, 0) / Math.max(1, t.questions.length)).toFixed(1),
    scenarioStyle: t.questions.filter((q) => /scenario/i.test(q.exercise.task)).length,
    marksInBrackets: t.questions.filter((q) => /\[\d+\s*marks?\]/i.test(q.exercise.task)).length
  }
  if (o.styled && stats.scenarioStyle < Math.ceil(t.questions.length / 2)) problems.push(`asked to copy the examples' "Scenario:" style, but only ${stats.scenarioStyle} of ${t.questions.length} do`)
  if (!o.styled && stats.scenarioStyle > t.questions.length / 2) problems.push(`not asked for the examples' style, but ${stats.scenarioStyle} questions use it`)
  writeFileSync(join(outDir, `code-test-${name}.json`), JSON.stringify(t, null, 2))
  return { name, ok: !problems.length, problems, stats, test: t }
}

async function main() {
  const { openDb, closeDb } = await import('../src/main/db')
  const { seedPresets } = await import('../src/main/ai/presets')
  const { detectClaude } = await import('../src/main/ai/claudePath')
  ;({ friendlyError } = await import('../src/main/ai'))
  const course = await import('../src/main/services/course')
  const examples = await import('../src/main/services/examples')
  codeTests = await import('../src/main/services/codeTests')
  const { setCodeRunner } = await import('../src/main/services/codeRunner')
  openDb(join(work, 'real.db'))
  seedPresets()
  const st = await detectClaude()
  console.log(`claude ${st.version} at ${st.path} (${st.loggedIn ? 'logged in' : 'NOT logged in'})`)
  if (!st.loggedIn) process.exit(1)
  setCodeRunner({ can: (l) => addonFor(l) === 'python' || addonFor(l) === 'sql', run })

  const c = course.createCourse({ name: 'Programming and Databases', level: 'first-year university' })
  const weeks = [WEEK1, WEEK2, WEEK3].map((text, i) => {
    const w = course.addWeek(c.id, `Week ${i + 1}`)
    const f = join(work, `week${i + 1}-notes.md`)
    writeFileSync(f, text)
    return { w, f }
  })
  for (const { w, f } of weeks) await course.addFiles(w.id, [f])
  const picked = weeks.slice(0, 2).map((x) => ({ id: x.w.id, label: x.w.label }))
  examples.setTypedExamples(c.id, EXAMPLES, 'code')
  // A screenshot of an example question, for Claude to read.
  const png = join(work, 'example.png')
  const py = spawnSync(python, ['-c', `from PIL import Image, ImageDraw\nim = Image.new('RGB', (900, 160), 'white')\nd = ImageDraw.Draw(im)\nd.text((10, 10), "Scenario: A cinema stores films in a table films(id, title, mins, rating).", fill='black')\nd.text((10, 40), "Write a query giving the average length of films for each rating, longest first. [4 marks]", fill='black')\nim.save(r'${png}')`], { encoding: 'utf8' })
  if (py.status === 0) {
    const { readFileSync } = await import('node:fs')
    examples.addExamples(c.id, [{ kind: 'image', name: 'past-paper.png', data: `data:image/png;base64,${readFileSync(png).toString('base64')}` }], 'code')
  } else console.log('(no PIL: skipping the screenshot example)')

  const reports: Report[] = []
  const go = async (name: string, setup: Partial<CodeTestSetup>, o: { styled?: boolean } = {}) => {
    try {
      const r = await check(name, c.id, { minutes: 30, instructions: '', weekIds: picked.map((w) => w.id), ...setup }, picked, o)
      reports.push(r)
      console.log(`\n${r.ok ? '✓' : '✗'} ${name} ${JSON.stringify(r.stats)}`)
      for (const p of r.problems) console.log(`    - ${p}`)
    } catch (e) {
      console.log(`\n✗ ${name}: ${friendlyError(e)}`)
      reports.push({ name, ok: false, problems: [friendlyError(e)], stats: {}, test: null as never })
    }
  }
  await Promise.all([
    go('easy', { kinds: ['write', 'predict', 'fill'], count: 6, difficulty: 'easy', examples: false }),
    go('hard-examples', { kinds: ['write', 'fix', 'predict'], count: 6, difficulty: 'hard', examples: true }, { styled: true })
  ])
  const [easy, hard] = reports.sort((a, b) => (a.name < b.name ? -1 : 1))
  if (easy?.test && hard?.test) {
    const harder = Number(hard.stats.avgSolutionLines) > Number(easy.stats.avgSolutionLines) && Number(hard.stats.avgTaskWords) >= Number(easy.stats.avgTaskWords) * 0.9
    console.log(`\n${harder ? '✓' : '✗'} hard is harder than easy: solution lines ${easy.stats.avgSolutionLines} → ${hard.stats.avgSolutionLines}, task words ${easy.stats.avgTaskWords} → ${hard.stats.avgTaskWords}, joins ${easy.stats.joins} → ${hard.stats.joins}`)
    if (!harder) easy.ok = false
  }
  const failed = reports.filter((r) => !r.ok).length
  console.log(`\n${failed ? `${failed} check(s) failed` : 'All coding test checks passed'}. Tests written to ${outDir}`)
  closeDb()
  rmSync(work, { recursive: true, force: true })
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
