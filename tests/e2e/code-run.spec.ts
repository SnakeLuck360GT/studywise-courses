import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { blankAnswer, markCodeAnswer, sourceOf, type CodeTestQuestion, type SavedCodeTest } from '../../src/shared/codeTest'
import { isCodeExercise } from '../../src/shared/walkthrough'

// Downloads each code add-on for real and runs code in the locked box. Needs
// the internet, so it only runs when asked: CODE_ADDONS=1 npx playwright test code-run

test.skip(!process.env.CODE_ADDONS, 'downloads the add-ons')
test.setTimeout(400_000)

let app: ElectronApplication
let win: Page
let dir: string
type R = { ok: boolean; output: string; error: string | null; timedOut?: boolean; tables?: { columns: string[]; rows: unknown[][] }[]; state?: string; ms: number }

test.beforeAll(async () => {
  dir = process.env.CODE_ADDONS_DIR ?? mkdtempSync(join(tmpdir(), 'sw-e2e-code-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.'], env })
  win = await app.firstWindow()
})
test.afterAll(async () => {
  await app?.close()
  if (!process.env.CODE_ADDONS_DIR) rmSync(dir, { recursive: true, force: true })
})

const api = <T>(m: string, i?: unknown) => win.evaluate(([m, i]) => (globalThis as unknown as { studywise: { code: Record<string, (x: unknown) => Promise<unknown>> } }).studywise.code[m as string](i), [m, i]) as Promise<T>
const install = async (addon: string) => {
  const s = await api<{ id: string; installed: boolean }[]>('addons')
  if (!s.find((a) => a.id === addon)!.installed) await api('install', { addon })
  expect((await api<{ id: string; installed: boolean }[]>('addons')).find((a) => a.id === addon)!.installed).toBe(true)
}
const run = async (language: string, code: string, more: object = {}) => {
  const r = await api<R>('run', { language, code, ...more })
  if (process.env.CODE_SHOW) console.log(`--- ${language} ${r.ok} ${r.ms}ms\n${r.output}\n${r.error ?? ''}`)
  return r
}

test('SQL', async () => {
  await api('remove', { addon: 'sql' })
  await expect(api('run', { language: 'SQL', code: 'SELECT 1' })).rejects.toThrow(/Download the SQL add-on/)
  await install('sql')
  const setup = "CREATE TABLE staff (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(30) NOT NULL, pay DECIMAL(8,2), role ENUM('dev','ops')) ENGINE=InnoDB; INSERT INTO staff (name, pay, role) VALUES ('Ana; B', 30.5, 'dev'), ('Bo', 20, 'ops');"
  const r = await run('MySQL', 'select name, pay from staff order by pay desc;', { setup })
  expect(r.tables![0]).toEqual({ columns: ['name', 'pay'], rows: [['Ana; B', 30.5], ['Bo', 20]] })
  expect((await run('SQL', 'SHOW TABLES; DESCRIBE staff;', { setup })).ok).toBe(true)
  const u = await run('SQL', "UPDATE staff SET pay = 25 WHERE name = 'Bo'", { setup })
  expect(u.state).toContain('25')
  expect((await run('SQL', 'SELEC 1')).error).toMatch(/syntax error/)
})

test('MongoDB', async () => {
  await install('mongo')
  const setup = 'db.films.insertMany([{ _id: 1, title: "Up", year: 2009, tags: ["a", "b"] }, { _id: 2, title: "Jaws", year: 1975, tags: ["b"] }])'
  expect((await run('MongoDB', 'db.films.find({ year: { $gt: 2000 } }, { title: 1, _id: 0 })', { setup })).output).toContain("title: 'Up'")
  const a = await run('MongoDB shell', 'db.films.aggregate([\n  { $unwind: "$tags" },\n  { $group: { _id: "$tags", n: { $sum: 1 } } },\n  { $sort: { n: -1 } }\n])', { setup })
  expect(a.output).toContain("{ _id: 'b', n: 2 }")
  const u = await run('MongoDB', 'db.films.updateOne({ _id: 2 }, { $set: { year: 1976 }, $push: { tags: "c" } });\ndb.films.deleteMany({ year: 2009 })', { setup })
  expect(u.state).toContain('1976')
  expect(u.state).not.toContain('Up')
})

test('C and C++', async () => {
  await install('cpp')
  const c = await run('C', '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(void){ int *p = malloc(3*sizeof(int)); for(int i=0;i<3;i++) p[i]=i*i; printf("%d %d %d\\n",p[0],p[1],p[2]); char b[20]; scanf("%19s", b); printf("hi %s %.2f\\n", b, 1.5); free(p); return 0; }', { stdin: 'Sam\n' })
  expect(c.output).toBe('0 1 4\nhi Sam 1.50')
  const m = await run('C++', '#include <iostream>\n#include <format>\n#include <ranges>\n#include <vector>\n#include <memory>\n#include <sstream>\nusing namespace std;\nint main(){ vector v{1,2,3,4}; for(int x: v|views::filter([](int i){return i%2==0;})|views::transform([](int i){return i*i;})) cout<<format("{} ",x); auto p=make_unique<int>(5); stringstream s("7 8"); int a,b; s>>a>>b; cout<<*p<<a+b<<endl; }')
  expect(m.output).toBe('4 16 515')
  const e = await run('C++', '#include <iostream>\n#include <stdexcept>\nint main(){ try { throw std::runtime_error("boom"); } catch (const std::exception& e) { std::cout << e.what() << "\\n"; } }')
  console.log('EXCEPTIONS', e.ok, e.output, (e.error ?? '').slice(0, 900))
  expect(e.output).toBe('boom')
  const deep = await run('C++', '#include <iostream>\n#include <stdexcept>\n#include <string>\n#include <vector>\nstruct G { std::string n; ~G(){ std::cout << "~" << n << " "; } };\nclass MyErr : public std::runtime_error { using std::runtime_error::runtime_error; };\nvoid f(int k){ G g{"g" + std::to_string(k)}; if (k == 0) throw MyErr("mine"); if (k == 1) throw 42; if (k == 2) throw std::string("s"); std::vector<int> v{1}; v.at(5); }\nint main(){ for (int k = 0; k < 4; k++) { try { try { f(k); } catch (const MyErr&) { std::cout << "re "; throw; } } catch (const std::runtime_error& e) { std::cout << "rt " << e.what(); } catch (int i) { std::cout << "int " << i; } catch (const std::exception& e) { std::cout << "ex"; } catch (...) { std::cout << "any"; } std::cout << "\\n"; } }')
  expect(deep.output).toBe('~g0 re rt mine\n~g1 int 42\n~g2 any\n~g3 ex')
  expect((await run('C++', 'int main(){ throw 1; }')).error).toMatch(/nothing caught/)
  expect((await run('C++', 'int main(){ return x; }')).error).toMatch(/undeclared/)
  const loop = await run('C', '#include <stdio.h>\nint main(void){ volatile int x=1; while(x){} }')
  expect(loop.timedOut).toBe(true)
  expect((await run('C', 'int main(void){ int *p = 0; return p[99999999]; }')).ok).toBe(false)
})

test('Python', async () => {
  await install('python')
  expect((await run('Python', 'name = input()\nprint(f"hi {name}")', { stdin: 'Sam' })).output).toBe('hi Sam')
  expect((await run('Python (MongoMock)', 'import mongomock\nc = mongomock.MongoClient().db.films\nc.insert_many([{"t": "Up", "y": 2009}, {"t": "Jaws", "y": 1975}])\nprint([d["t"] for d in c.find({"y": {"$gt": 2000}})])')).output).toBe("['Up']")
  expect((await run('Python', 'from hypothesis import given, strategies as st\n@given(st.integers())\ndef test_neg(x):\n    assert -(-x) == x\n')).output).toContain('1 passed')
  expect((await run('Python', 'print(1/0)')).error).toMatch(/ZeroDivisionError/)
  expect((await run('Python', 'while True: pass')).timedOut).toBe(true)
})

test('Prolog', async () => {
  await install('prolog')
  const r = await run('Prolog', 'parent(tom, bob).\nparent(bob, ann).\ngrand(X, Z) :- parent(X, Y), parent(Y, Z).\n', { test: '?- grand(tom, W).\n?- parent(X, Y).' })
  expect(r.output).toContain('W = ann')
  expect(r.output).toContain('X = bob, Y = ann')
})

test('the box keeps code away from everything else', async () => {
  await install('mongo')
  const js = (code: string) => run('MongoDB', code)
  // The network, the app and Node are all out of reach.
  expect((await js('print(typeof process, typeof require, typeof window, typeof studywise)')).output).toBe('undefined undefined undefined undefined')
  // A server on this computer counts anything that gets out.
  let hits = 0
  const server = createServer((_q, r) => (hits++, r.end('x')))
  server.on('upgrade', (_q, sock) => (hits++, sock.destroy()))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const at = `127.0.0.1:${(server.address() as { port: number }).port}`
  for (const code of [
    `var x = new XMLHttpRequest(); x.open("GET", "http://${at}/a", false); x.send()`,
    `new WebSocket("ws://${at}/b"); var t = Date.now(); while (Date.now() - t < 800) {}`,
    `importScripts("http://${at}/c")`,
    `new EventSource("http://${at}/d"); var t = Date.now(); while (Date.now() - t < 800) {}`,
    `fetch("http://${at}/e")`,
    `new Worker("http://${at}/f")`
  ])
    await js(code)
  await new Promise((r) => setTimeout(r, 1000))
  server.close()
  expect(hits).toBe(0)
  const reached = await app.evaluate(({ session }) => session.fromPartition('studywise-code-run').fetch('https://example.com/').then((r) => r.status, (e: Error) => e.message))
  console.log('BOX NETWORK', reached)
  expect(reached).not.toBe(200)
})

test('coding tests Claude writes run and mark on this device (Python and SQL)', async () => {
  await install('python')
  await install('sql')
  const call = <T>(d: string, m: string, i?: unknown) => win.evaluate(([d, m, i]) => (globalThis as unknown as { studywise: Record<string, Record<string, (x: unknown) => Promise<unknown>>> }).studywise[d as string][m as string](i), [d, m, i]) as Promise<T>
  const runner = (r: object) => api<R>('run', r) as never
  const right = (q: CodeTestQuestion) => {
    const e = q.exercise
    const a = blankAnswer(e)
    if (isCodeExercise(e)) return { ...a, code: e.solution }
    if (e.kind === 'fill') return { ...a, blanks: e.blanks.map((b) => b.answer) }
    return e.kind === 'predict' ? { ...a, output: e.output } : a
  }
  for (const [lang, notes] of [['Python', 'Loops and functions in Python.'], ['SQL', 'SELECT name FROM staff WHERE pay > 10;']]) {
    const file = join(dir, `${lang}-notes.md`)
    writeFileSync(file, notes)
    const c = await call<{ id: string }>('courses', 'create', { name: `${lang} course`, level: 'first-year', weekLabel: 'Week 1', files: [file] })
    const job = await call<{ id: string }>('courses', 'writeCodeTest', { courseId: c.id, setup: { weekIds: [], kinds: ['write', 'fix', 'fill', 'predict', 'scratch'], count: 5, minutes: 0, difficulty: 'medium', examples: false, instructions: '' } })
    let done: { status: string; result: { testId: string } | null; error?: string } | null = null
    for (let i = 0; i < 100 && done?.status !== 'done'; i++) {
      done = await call('jobs', 'get', { id: job.id })
      if (done!.status === 'error') throw new Error(done!.error)
      await new Promise((r) => setTimeout(r, 200))
    }
    const t = await call<SavedCodeTest>('courses', 'codeTest', { testId: done!.result!.testId })
    expect(t.questions).toHaveLength(5)
    for (const q of t.questions) {
      expect(q.language).toBe(lang)
      const m = await markCodeAnswer(sourceOf(q), right(q), runner, 0)
      expect([q.exercise.kind, m.check.ok]).toEqual([q.exercise.kind, true])
      // Write, fix and scratch answers are really run on the device to mark them.
      if (isCodeExercise(q.exercise)) expect(m.ran).toBe(true)
      expect((await markCodeAnswer(sourceOf(q), blankAnswer(q.exercise), runner, 0)).check.ok).toBe(false)
    }
    // A wrong answer runs and is marked wrong.
    const w = t.questions.find((q) => q.exercise.kind === 'write')!
    const wrong = await markCodeAnswer(sourceOf(w), { ...blankAnswer(w.exercise), code: lang === 'SQL' ? 'SELECT name FROM staff WHERE pay < 20;' : 'def double(n):\n    return n + 2' }, runner, 0)
    expect(wrong).toMatchObject({ ran: true, check: { ok: false } })
  }
})

test('remembered for this device, and removable', async () => {
  const s = await api<{ id: string; installed: boolean }[]>('remove', { addon: 'mongo' })
  expect(s.find((a) => a.id === 'mongo')!.installed).toBe(false)
})
