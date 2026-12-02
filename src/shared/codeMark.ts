import { addonFor, type RunRequest, type RunResult, type RunTable } from './codeAddons'
import { BLANK_RE, checkOutput, isCodeExercise, squash, starterOf, type AiWalkthrough, type CodeExercise, type ExampleDb, type Exercise, type QuickCheck } from './walkthrough'

// Marking by running: your answer and the saved answer are both run, on the
// same example data, and what they do is compared. When running can't tell a
// right answer from a wrong one (nothing to see, or the saved answer doesn't
// run here), these return null and the check without running is used.

export type Runner = (r: RunRequest) => Promise<RunResult>
type Walk = Pick<AiWalkthrough, 'language' | 'databases'>
type Uses = Pick<Exercise, 'setup' | 'stdin' | 'run' | 'db'>

/** The example database something uses: the one it names, or the first. */
export const databaseFor = (w: Walk, e: Pick<Exercise, 'db'> | null): ExampleDb | null => w.databases?.find((d) => d.name === e?.db?.trim()) ?? w.databases?.[0] ?? null
/** How many sets of data it has (at least one). */
export const variantCount = (w: Walk, e: Pick<Exercise, 'db'> | null): number => Math.max(1, databaseFor(w, e)?.variants.length ?? 1)
export const databaseSetup = (language: string, d: ExampleDb | null, variant = 0): string => (d ? [d.setup, d.variants.length ? d.variants[variant % d.variants.length] : ''].filter((x) => x.trim()).join(addonFor(language) === 'sql' ? ';\n' : '\n') : '')

const hasMain = (code: string) => /\bmain\s*\(/.test(code)
const CPP_HEAD = '#include <algorithm>\n#include <functional>\n#include <iostream>\n#include <map>\n#include <memory>\n#include <string>\n#include <vector>\nusing namespace std;\n'
const C_HEAD = '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n'

/** What to run for some code in an exercise: its run program, the code as it is, or (C and C++) statements in a main. */
export function programFor(w: Walk, e: Uses | null, code: string, variant = 0): RunRequest {
  const addon = addonFor(w.language)
  let program = e?.run?.includes('{{code}}') ? e.run.split('{{code}}').join(code) : code
  if (addon === 'cpp' && !hasMain(program)) program = `${/\+\+|cpp/i.test(w.language) ? CPP_HEAD : C_HEAD}int main() {\n${program}\nreturn 0;\n}`
  const setup = [databaseSetup(w.language, databaseFor(w, e), variant), e?.setup].filter((x) => x?.trim()).join(addon === 'sql' ? ';\n' : '\n')
  return { language: w.language, code: program, ...(setup ? { setup } : {}), ...(e?.stdin ? { stdin: e.stdin } : {}) }
}

const close = (a: unknown, b: unknown) => a === b || (a !== null && b !== null && a !== '' && b !== '' && !isNaN(Number(a)) && !isNaN(Number(b)) && Math.abs(Number(a) - Number(b)) < 1e-6)
const rowKey = (r: unknown[]) => JSON.stringify(r.map((v) => (v === null ? null : typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)))
function sameRows(a: unknown[][], b: unknown[][], ordered: boolean): boolean {
  if (a.length !== b.length) return false
  const [x, y] = ordered ? [a, b] : [a, b].map((t) => [...t].sort((p, q) => (rowKey(p) < rowKey(q) ? -1 : 1)))
  return x.every((r, i) => r.length === y[i].length && r.every((v, j) => close(v, y[i][j])))
}
/** Whether the rows' order is part of the answer: an ORDER BY outside brackets. */
export const ordersRows = (sql: string): boolean => {
  let t = sql.replace(/'(?:[^']|'')*'/g, "''")
  for (let was = ''; was !== t; ) [was, t] = [t, t.replace(/\([^()]*\)/g, ' ')]
  return /\border\s+by\b/i.test(t)
}
type State = { name: string; columns: string[]; rows: unknown[][] }[]
function sameState(a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return !a === !b
  const [x, y] = [JSON.parse(a), JSON.parse(b)] as [State, State]
  if (!Array.isArray(x) || x.length !== y.length) return false
  return x.every((t, i) => !!t.columns && t.name === y[i].name && t.columns.join() === y[i].columns?.join() && sameRows(t.rows, y[i].rows, false))
}

/** Whether two runs did the same thing. */
export function sameResult(language: string, want: RunResult, got: RunResult, solution: string): boolean {
  if (addonFor(language) !== 'sql') return squashLines(want.output) === squashLines(got.output) && sameState(want.state, got.state)
  const [a, b] = [want.tables ?? [], got.tables ?? []] as [RunTable[], RunTable[]]
  return a.length === b.length && a.every((t, i) => t.columns.length === b[i].columns.length && sameRows(t.rows, b[i].rows, ordersRows(solution))) && sameState(want.state, got.state)
}
const squashLines = (s: string) => s.split('\n').map((l) => l.trimEnd()).join('\n').trimEnd()

const shows = (r: RunResult) => !!r.output.trim() || !!r.tables?.length
const missed = (want: RunResult, got: RunResult, language: string): string => {
  if (addonFor(language) === 'sql') {
    const [a, b] = [want.tables?.at(-1), got.tables?.at(-1)]
    if (a && !b) return 'It ran, but didn’t give any results.'
    if (a && b) {
      if (a.columns.length !== b.columns.length) return `It ran, but gave ${b.columns.length} column${b.columns.length === 1 ? '' : 's'} instead of ${a.columns.length}.`
      if (a.rows.length !== b.rows.length) return `It ran, but gave ${b.rows.length} row${b.rows.length === 1 ? '' : 's'} instead of ${a.rows.length}.`
      if (sameRows(a.rows, b.rows, false)) return 'Right rows, but in the wrong order.'
      return 'It ran, but some values are wrong.'
    }
    return 'It ran, but the tables aren’t left as they should be.'
  }
  if (squash(want.output) === squash(got.output) && want.output !== got.output) return 'Nearly: only the spaces or line breaks are different.'
  return got.output.trim() ? 'It ran, but the output isn’t right.' : 'It ran, but didn’t print anything.'
}

export interface RunMark {
  check: QuickCheck
  /** What your code did, and what it should have. */
  got: RunResult
  want: RunResult
}

/** What an exercise's saved answer does on each set of data, if running can tell right from wrong for it (null when it can't). */
export async function expectedRuns(w: Walk, e: CodeExercise, run: Runner): Promise<RunResult[] | null> {
  const out: RunResult[] = []
  let told = false
  for (let v = 0; v < variantCount(w, e); v++) {
    const want = await run(programFor(w, e, e.solution, v))
    if (!want.ok || (!shows(want) && !want.state)) return null
    // An untouched answer that does the same thing on every set means running can't tell them apart.
    const blank = await run(programFor(w, e, starterOf(e), v))
    if (!blank.ok || !sameResult(w.language, want, blank, e.solution)) told = true
    out.push(want)
  }
  if (!told) return null
  // The same every time, or there's nothing to compare with.
  const again = await run(programFor(w, e, e.solution))
  return again.ok && sameResult(w.language, out[0], again, e.solution) ? out : null
}

/** Marks an answer on every set of data, the one on screen (`variant`) first. */
export async function markCode(w: Walk, e: CodeExercise, code: string, wants: RunResult[], run: Runner, variant = 0): Promise<RunMark> {
  const first = variant % wants.length
  const got = await run(programFor(w, e, code, first))
  const want = wants[first]
  if (!got.ok) return { check: { ok: false, message: got.timedOut ? (got.error ?? 'It took too long.') : 'It didn’t run. The error is below.' }, got, want }
  if (!sameResult(w.language, want, got, e.solution)) return { check: { ok: false, message: missed(want, got, w.language) }, got, want }
  for (let v = 0; v < wants.length; v++) {
    if (v === first) continue
    const other = await run(programFor(w, e, code, v))
    if (!other.ok || !sameResult(w.language, wants[v], other, e.solution)) return { check: { ok: false, message: 'It works on the data you can see, but not on different data. Here’s where it goes wrong.' }, got: other, want: wants[v] }
  }
  return { check: { ok: true, message: wants.length > 1 ? 'Right. It ran and works on different data too.' : 'Right. It ran and did what it should.' }, got, want }
}

/** Output you predicted that isn't the saved one: right if it's what the code really prints. */
export async function markPredict(w: Walk, e: Extract<Exercise, { kind: 'predict' }>, answer: string, run: Runner): Promise<{ check: QuickCheck; got: RunResult } | null> {
  const got = await run(programFor(w, e, e.code))
  if (!got.ok || !got.output.trim()) return null
  return { check: checkOutput(got.output, answer), got }
}

/** Blanks that aren't the saved answers: right if the filled-in code does the same thing. */
export async function markBlanks(w: Walk, e: Extract<Exercise, { kind: 'fill' }>, answers: string[], run: Runner, variant = 0): Promise<RunMark | null> {
  const fill = (xs: string[]) => e.code.split(BLANK_RE).reduce((s, p, i) => s + (i ? (xs[i - 1] ?? '') : '') + p, '')
  if (answers.some((a) => !a.trim())) return null
  const saved = e.blanks.map((b) => b.answer)
  let last: RunMark | null = null
  for (let i = 0; i < variantCount(w, e); i++) {
    const v = variant + i
    const want = await run(programFor(w, e, fill(saved), v))
    if (!want.ok || !shows(want)) return null
    const got = await run(programFor(w, e, fill(answers), v))
    if (!got.ok || !sameResult(w.language, want, got, fill(saved))) return { check: { ok: false, message: 'Not quite.' }, got, want }
    last ??= { check: { ok: true, message: 'Right. Not the saved answer, but it does the same thing.', blanks: answers.map(() => true) }, got, want }
  }
  return last
}

/** C and C++ whose output depends on the computer: never corrected from a run here. */
const MACHINE = /sizeof|%p|size_t|\blong\b|ptrdiff|uintptr|&\w+\s*<<|<<\s*&|rand|time|thread|fopen|fstream/

/** A walkthrough just written, with the outputs shown and asked for replaced by what the code really prints. */
export async function correctOutputs(w: AiWalkthrough, run: Runner, signal?: AbortSignal): Promise<{ walkthrough: AiWalkthrough; fixed: number }> {
  const addon = addonFor(w.language)
  if (!addon) return { walkthrough: w, fixed: 0 }
  let fixed = 0
  const real = async (code: string, e: Uses | null): Promise<string | null> => {
    if (signal?.aborted || !code.trim() || (addon === 'cpp' && MACHINE.test(code))) return null
    const a = await run(programFor(w, e, code))
    if (!a.ok || !a.output.trim()) return null
    const b = await run(programFor(w, e, code))
    return b.ok && a.output === b.output ? a.output : null
  }
  const steps = []
  for (const s of w.steps) {
    const out = await real(s.code, { db: s.db })
    const exercises: Exercise[] = []
    for (const e of s.exercises) {
      const r = e.kind === 'predict' ? await real(e.code, e) : null
      if (e.kind === 'predict' && r !== null && !checkOutput(r, e.output).ok) {
        fixed++
        exercises.push({ ...e, output: r })
      } else exercises.push(e)
    }
    if (out !== null && s.output && !checkOutput(out, s.output).ok) fixed++
    steps.push({ ...s, output: out ?? s.output, exercises })
  }
  return { walkthrough: { ...w, steps }, fixed }
}

/** A database walkthrough with no example database (written before they came with one). */
export const lacksData = (w: AiWalkthrough): boolean => (addonFor(w.language) === 'sql' || /mongo/i.test(w.language)) && !w.databases?.length && !w.steps.some((s) => /create\s+table|insert/i.test(s.code))
export const runnable = (e: Exercise): boolean => isCodeExercise(e) || e.kind === 'predict' || e.kind === 'fill'
