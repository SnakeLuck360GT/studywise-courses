import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODE_ADDONS, CODE_ADDON_IDS, addonFiles, addonFor, unpackSource, type RunRequest, type RunResult } from '../../src/shared/codeAddons'
import { correctOutputs, expectedRuns, lacksData, markBlanks, markCode, markPredict, ordersRows, programFor, sameResult } from '../../src/shared/codeMark'
import { checkBlanks, checkCode, cleanWalkthrough, type AiWalkthrough, type CodeExercise } from '../../src/shared/walkthrough'

/** A tiny npm-style .tgz. */
function tgz(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = []
  for (const [name, text] of Object.entries(files)) {
    const head = Buffer.alloc(512)
    head.write(name, 0)
    head.write(text.length.toString(8).padStart(11, '0'), 124)
    head.write('0', 156)
    head.write('ustar', 257)
    const body = Buffer.alloc(Math.ceil(text.length / 512) * 512)
    body.write(text)
    parts.push(head, body)
  }
  return new Uint8Array(gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)])))
}
const sha = (b: Uint8Array) => `sha512-${createHash('sha512').update(b).digest('base64')}`
const res = (p: Partial<RunResult>): RunResult => ({ ok: true, output: '', error: null, ms: 1, ...p })
const write = (p: Partial<CodeExercise>): CodeExercise => ({ kind: 'scratch', task: 't', hint: '', solution: 's', must: [], must_not: [], ...p }) as CodeExercise

describe('which add-on runs a language', () => {
  it('reads the names Claude gives languages', () => {
    for (const [l, id] of [['SQL', 'sql'], ['MySQL', 'sql'], ['C', 'cpp'], ['C++', 'cpp'], ['C++20', 'cpp'], ['C17', 'cpp'], ['Python 3', 'python'], ['Python (MongoMock)', 'python'], ['MongoDB (pymongo)', 'python'], ['MongoDB', 'mongo'], ['JavaScript (MongoDB shell)', 'mongo'], ['Prolog', 'prolog'], ['Java', null], ['C#', null], ['Haskell', null], ['', null]] as const) expect([l, addonFor(l)]).toEqual([l, id])
  })
  it('every download is pinned to an https address and a hash', () => {
    for (const id of CODE_ADDON_IDS) {
      expect(addonFiles(id).length).toBeGreaterThan(0)
      for (const s of CODE_ADDONS[id].sources) {
        expect(s.url).toMatch(/^https:\/\/(registry\.npmjs\.org|cdn\.jsdelivr\.net\/npm|files\.pythonhosted\.org)\//)
        expect(s.integrity).toMatch(/^sha(512|256)-[A-Za-z0-9+/]+=*$/)
      }
    }
  })
})

describe('unpacking a download', () => {
  const bytes = tgz({ 'package/a.js': 'hello', 'package/b.js': 'no' })
  it('keeps only the files it wants, once the hash matches', async () => {
    const got = await unpackSource({ url: '', bytes: 0, integrity: sha(bytes), pick: { 'package/a.js': 'a.js' } }, bytes)
    expect([...got].map(([n, b]) => [n, Buffer.from(b).toString()])).toEqual([['a.js', 'hello']])
  })
  it('refuses changed bytes, and one with a file missing', async () => {
    const changed = bytes.slice()
    changed[20] ^= 1
    await expect(unpackSource({ url: '', bytes: 0, integrity: sha(bytes), pick: { 'package/a.js': 'a.js' } }, changed)).rejects.toThrow(/isn’t the file/)
    await expect(unpackSource({ url: '', bytes: 0, integrity: sha(bytes), pick: { 'package/z.js': 'z.js' } }, bytes)).rejects.toThrow(/missing a file/)
  })
})

describe('marking by running', () => {
  const sql = { language: 'SQL', databases: [{ name: 'one', about: '', setup: 'CREATE TABLE t (a INT);', variants: ['INSERT A', 'INSERT B'] }, { name: 'two', about: '', setup: 'CREATE TABLE u (b INT);', variants: [] }] }
  it('puts the answer in its program, with the example data', () => {
    expect(programFor(sql, { setup: 'INSERT INTO t VALUES (1)', stdin: '', run: '' }, 'SELECT 1')).toEqual({ language: 'SQL', code: 'SELECT 1', setup: 'CREATE TABLE t (a INT);;\nINSERT A;\nINSERT INTO t VALUES (1)' })
    expect(programFor(sql, { db: 'one' }, 'x', 1).setup).toBe('CREATE TABLE t (a INT);;\nINSERT B')
    expect(programFor(sql, { db: 'two' }, 'x', 1).setup).toBe('CREATE TABLE u (b INT);')
    expect(programFor({ language: 'Python' }, { run: '{{code}}\nprint(f(2))' }, 'def f(x): return x').code).toBe('def f(x): return x\nprint(f(2))')
    expect(programFor({ language: 'C++' }, null, 'cout << 7;').code).toContain('int main() {\ncout << 7;')
    expect(programFor({ language: 'C' }, null, 'int main(void){}').code).toBe('int main(void){}')
  })
  it('compares SQL results: row order only counts with ORDER BY, names never do', () => {
    const t = (rows: (string | number | null)[][], c = 'a') => res({ tables: [{ columns: [c], rows }], state: '[]' })
    expect(sameResult('SQL', t([[1], [2]]), t([[2], [1]], 'b'), 'SELECT a FROM t')).toBe(true)
    expect(sameResult('SQL', t([[1], [2]]), t([[2], [1]]), 'SELECT a FROM t ORDER BY a')).toBe(false)
    expect(sameResult('SQL', t([[1]]), t([[1], [1]]), 'SELECT a FROM t')).toBe(false)
    expect(sameResult('SQL', t([[null]]), t([[0]]), '')).toBe(false)
    expect(ordersRows("SELECT * FROM (SELECT a FROM t ORDER BY a) WHERE b = 'order by'")).toBe(false)
    const st = (rows: unknown[][]) => res({ state: JSON.stringify([{ name: 't', columns: ['a'], rows }]) })
    expect(sameResult('SQL', st([[1], [2]]), st([[2], [1]]), '')).toBe(true)
    expect(sameResult('SQL', st([[1]]), st([[2]]), '')).toBe(false)
  })
  /** Pretends to run: "print x" prints x, "bad" fails, "random" differs each time. */
  let n = 0
  const run = async (r: RunRequest) => (r.code.includes('bad') ? res({ ok: false, error: 'oops' }) : r.code.includes('random') ? res({ output: String(n++) }) : res({ output: /print (\w+)/.exec(r.code)?.[1] ?? '' }))
  const py = { language: 'Python' }
  it('marks on what the code does, however it’s written', async () => {
    const e = write({ solution: 'print 5' })
    const want = await expectedRuns(py, e, run)
    expect((await markCode(py, e, 'x = 1; print 5', want!, run)).check.ok).toBe(true)
    expect((await markCode(py, e, 'print 6', want!, run)).check).toMatchObject({ ok: false })
    expect((await markCode(py, e, 'bad', want!, run)).check.message).toMatch(/didn’t run/)
  })
  it('marks on every set of data, so a lucky answer doesn’t pass', async () => {
    const w = { language: 'Python', databases: [{ name: 'd', about: '', setup: '', variants: ['x=1', 'x=2'] }] }
    const onData = async (r: RunRequest) => res({ output: r.code === 'show' ? r.setup! : r.code === 'lucky' ? 'x=1' : '' })
    const e = write({ solution: 'show', db: 'd' })
    const wants = (await expectedRuns(w, e, onData))!
    expect(wants.map((x) => x.output)).toEqual(['x=1', 'x=2'])
    expect((await markCode(w, e, 'show', wants, onData, 1)).check.ok).toBe(true)
    expect((await markCode(w, e, 'lucky', wants, onData)).check).toMatchObject({ ok: false, message: expect.stringMatching(/different data/) })
  })
  it('steps aside when running can’t tell right from wrong', async () => {
    expect(await expectedRuns(py, write({ solution: 'bad' }), run)).toBeNull()
    expect(await expectedRuns(py, write({ solution: 'x = 1' }), run)).toBeNull()
    expect(await expectedRuns(py, write({ solution: 'random' }), run)).toBeNull()
    expect(await expectedRuns(py, write({ kind: 'fix', starter: 'print 5 ', solution: 'print 5' } as Partial<CodeExercise>), run)).toBeNull()
  })
  it('takes the real output, and blanks that do the same thing, even when the saved answer differs', async () => {
    const p = await markPredict(py, { kind: 'predict', task: '', hint: '', code: 'print 9', output: '8' }, '9', run)
    expect(p!.check.ok).toBe(true)
    const e = { kind: 'fill' as const, task: '', hint: '', code: 'print ___', blanks: [{ answer: '3', accept: [] }] }
    expect((await markBlanks(py, e, ['3 '], run))!.check.ok).toBe(true)
    expect((await markBlanks(py, e, ['4'], run))!.check.ok).toBe(false)
  })
  it('corrects outputs in a new walkthrough, but not ones that depend on the computer', async () => {
    const w = (language: string, code: string): AiWalkthrough => ({ language, title: '', intro: '', steps: [{ title: 's', topic: '', explain: 'e', code, output: 'old', exercises: [{ kind: 'predict', task: 't', hint: '', code, output: 'old' }] }] })
    const r = await correctOutputs(w('Python', 'print 4'), run)
    expect([r.fixed, r.walkthrough.steps[0].output]).toEqual([2, '4'])
    expect((await correctOutputs(w('C', 'print sizeof'), run)).fixed).toBe(0)
    expect((await correctOutputs(w('Python', 'bad'), run)).walkthrough.steps[0].output).toBe('old')
    expect((await correctOutputs(w('Python', 'random'), run)).fixed).toBe(0)
  })
  it('doesn’t mind capitals in SQL keywords, but does in quotes', () => {
    const e = write({ must: [{ any: ["WHERE name='Bo'"], why: '' }] })
    expect(checkCode(e, "select * from t where name = 'Bo'", 'SQL').ok).toBe(true)
    expect(checkCode(e, "select * from t where name = 'bo'", 'SQL').ok).toBe(false)
    expect(checkBlanks([{ answer: 'SELECT', accept: [] }], ['select'], 'MySQL').ok).toBe(true)
    expect(checkBlanks([{ answer: 'True', accept: [] }], ['true'], 'Python').ok).toBe(false)
  })
  it('keeps the example database, and spots old walkthroughs without one', () => {
    const w: AiWalkthrough = { language: 'SQL', title: '', intro: '', databases: [{ name: ' d ', about: ' a ', setup: 'CREATE TABLE t (a INT);\n', variants: ['', 'INSERT 1'] }, { name: 'empty', about: '', setup: '', variants: [] }], steps: [{ title: 's', topic: '', explain: 'e', code: 'SELECT 1', output: '', exercises: [write({})] }] }
    expect(cleanWalkthrough(w).databases).toEqual([{ name: 'd', about: 'a', setup: 'CREATE TABLE t (a INT);', variants: ['INSERT 1'] }])
    expect(lacksData(w)).toBe(false)
    expect(lacksData({ ...w, databases: undefined })).toBe(true)
  })
})

describe('which device has an add-on', () => {
  let dir: string
  let svc: typeof import('../../src/main/services/codeAddons')
  let db: typeof import('../../src/main/db')
  const saved = { ...CODE_ADDONS.mongo }
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-addons-'))
    process.env.STUDYWISE_DATA_DIR = dir
    db = await import('../../src/main/db')
    db.openDb(join(dir, 't.db'))
    svc = await import('../../src/main/services/codeAddons')
  })
  afterAll(() => {
    Object.assign(CODE_ADDONS.mongo, saved)
    vi.unstubAllGlobals()
    db.closeDb()
    rmSync(dir, { recursive: true, force: true })
  })
  const mongo = () => svc.addonStates().find((a) => a.id === 'mongo')!
  it('downloads, remembers it for this device only, notices updates and missing files, and removes it', async () => {
    const bytes = tgz({ 'package/m.js': 'engine' })
    CODE_ADDONS.mongo.sources = [{ url: 'https://x/m.tgz', bytes: bytes.length, integrity: sha(bytes), pick: { 'package/m.js': 'mingo.js' } }]
    vi.stubGlobal('fetch', async () => new Response(Buffer.concat([bytes, Buffer.from('extra')])))
    await expect(svc.installAddon('mongo')).rejects.toThrow(/isn’t the file/)
    expect(mongo().installed).toBe(false)
    vi.stubGlobal('fetch', async () => new Response(Buffer.from(bytes)))
    await svc.installAddon('mongo')
    expect(mongo()).toMatchObject({ installed: true, outdated: false, bytes: 6 })
    expect(svc.addonFile('mongo', '../t.db')).toBeNull()
    // It isn't synced.
    expect(db.getDb().prepare("SELECT COUNT(*) AS n FROM sync_log WHERE tbl = 'code_addons'").get()).toEqual({ n: 0 })
    // The same library on another device: not installed there.
    const id = (db.getDb().prepare("SELECT value FROM sync_meta WHERE key = 'device_id'").get() as { value: string }).value
    db.getDb().prepare("UPDATE sync_meta SET value = 'other' WHERE key = 'device_id'").run()
    expect(mongo().installed).toBe(false)
    db.getDb().prepare("UPDATE sync_meta SET value = ? WHERE key = 'device_id'").run(id)
    CODE_ADDONS.mongo.version = 'next'
    expect(mongo()).toMatchObject({ installed: false, outdated: true })
    CODE_ADDONS.mongo.version = saved.version
    rmSync(join(dir, 'code-addons', 'mongo', 'mingo.js'))
    expect(mongo().installed).toBe(false)
    svc.removeAddon('mongo')
    expect(existsSync(join(dir, 'code-addons', 'mongo'))).toBe(false)
  })
})
