// Runs one piece of someone's code. This is a Web Worker inside a locked page:
// no network, no disk, no app. The host terminates it when it runs too long.
// Every engine file arrives as bytes in the first message; the engines' own
// fetch() and import() calls are answered from those bytes and nothing else.
const BASE = 'https://run.invalid/'
// The engines look for this to decide how to load; everything comes through __imp and fetch instead.
self.importScripts = undefined
const enc = new TextEncoder()
const dec = new TextDecoder()
let files = new Map()
let max = 100000

const nameOf = (u) => String(u?.url ?? u).split('/').pop().split('?')[0]
const mime = (n) => (n.endsWith('.wasm') ? 'application/wasm' : n.endsWith('.json') ? 'application/json' : /\.m?js$/.test(n) ? 'text/javascript' : 'application/octet-stream')
self.fetch = async (u) => {
  const n = nameOf(u)
  const b = files.get(n)
  if (!b) throw new TypeError(`No network here (${n})`)
  return new Response(b, { headers: { 'content-type': mime(n), 'content-length': String(b.byteLength) } })
}
self.__imp = async (u) => {
  const n = nameOf(u)
  const b = files.get(n)
  if (!b) throw new TypeError(`No module here (${n})`)
  const src = dec.decode(b).replace(/import\.meta\.url/g, JSON.stringify(BASE + n)).replace(/(^|[^.\w$])import\(/g, '$1self.__imp(')
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
  try {
    return await import(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}
/** A classic script that sets a global. */
const script = (n) => (0, eval)(dec.decode(files.get(n)))

class Out {
  constructor() { this.s = ''; this.cut = false }
  add(t) {
    if (this.cut) return
    this.s += t
    if (this.s.length > max) { this.s = this.s.slice(0, max) + '\n… (stopped: too much output)'; this.cut = true }
  }
}
const say = (e) => String(e?.message ?? e)

// ---------------------------------------------------------------- SQL
let SQL = null
/** Split SQL on ; outside quotes and comments. */
function statements(sql) {
  const out = []
  let cur = ''
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < sql.length && sql[j] !== c) j += sql[j] === '\\' && c !== '`' ? 2 : 1
      cur += sql.slice(i, j + 1); i = j
    } else if ((c === '-' && sql[i + 1] === '-') || (c === '#' && !/\S/.test(cur.split('\n').pop()))) {
      const j = sql.indexOf('\n', i); i = j < 0 ? sql.length : j; cur += '\n'
    } else if (c === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2); i = j < 0 ? sql.length : j + 1; cur += ' '
    } else if (c === ';') { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}
/** Apply fn to the parts of a statement that aren't in quotes. */
const unquoted = (s, fn) => s.split(/('(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"|`[^`]*`)/).map((p, i) => (i % 2 ? p : fn(p))).join('')
/** Common MySQL wording SQLite doesn't have. */
function fromMysql(s) {
  if (/^(USE|SET\s+(NAMES|@@|FOREIGN|SQL)|LOCK|UNLOCK)\b/i.test(s) || /^(CREATE|DROP)\s+(DATABASE|SCHEMA)\b/i.test(s)) return null
  let m
  if (/^SHOW\s+TABLES\b/i.test(s)) return "SELECT name AS Tables FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  if ((m = /^(?:DESCRIBE|DESC|SHOW\s+COLUMNS\s+FROM)\s+[`"]?(\w+)[`"]?$/i.exec(s))) return `SELECT name AS Field, type AS Type, CASE "notnull" WHEN 1 THEN 'NO' ELSE 'YES' END AS "Null", CASE pk WHEN 0 THEN '' ELSE 'PRI' END AS "Key", dflt_value AS "Default" FROM pragma_table_info('${m[1]}')`
  if (/^TRUNCATE\s+(TABLE\s+)?/i.test(s)) return s.replace(/^TRUNCATE\s+(TABLE\s+)?/i, 'DELETE FROM ')
  return unquoted(s.replace(/\bENUM\s*\([^)]*\)/gi, 'TEXT'), (p) =>
    p
      .replace(/\b(?:BIG|SMALL|TINY|MEDIUM)?INT(?:EGER)?(?:\s*\(\d+\))?(\s+UNSIGNED)?((?:\s+NOT\s+NULL)?)\s+AUTO_INCREMENT((?:\s+NOT\s+NULL)?)\s+PRIMARY\s+KEY/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace(/\b(?:BIG|SMALL|TINY|MEDIUM)?INT(?:EGER)?(?:\s*\(\d+\))?(\s+UNSIGNED)?\s+PRIMARY\s+KEY\s+AUTO_INCREMENT/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace(/\bAUTO_INCREMENT\b(\s*=\s*\d+)?/gi, '')
      .replace(/\)\s*(ENGINE|DEFAULT\s+CHARSET|CHARSET|COLLATE)\s*=[\s\S]*$/i, ')')
      .replace(/\bUNSIGNED\b/gi, '')
      .replace(/\bINSERT\s+IGNORE\b/gi, 'INSERT OR IGNORE')
      .replace(/\bNOW\s*\(\s*\)/gi, "datetime('now')")
      .replace(/\bCURDATE\s*\(\s*\)/gi, "date('now')")
      .replace(/\bLIMIT\s+(\d+)\s*,\s*(\d+)/gi, 'LIMIT $2 OFFSET $1')
  )
}
const cell = (v) => (v === null || v === undefined ? null : v instanceof Uint8Array ? `[${v.length} bytes]` : typeof v === 'number' ? v : String(v))
function tableText(t) {
  const show = (v) => (v === null ? 'NULL' : String(v))
  const w = t.columns.map((c, i) => Math.min(60, Math.max(c.length, ...t.rows.map((r) => show(r[i]).length))))
  const line = (r) => r.map((v, i) => show(v).padEnd(w[i])).join(' | ').trimEnd()
  return [line(t.columns), w.map((n) => '-'.repeat(n)).join('-+-'), ...t.rows.map(line), `(${t.rows.length} row${t.rows.length === 1 ? '' : 's'})`].join('\n')
}
async function runSql(req) {
  if (!SQL) { script('sql-wasm.js'); SQL = await self.initSqlJs({ wasmBinary: files.get('sql-wasm.wasm'), locateFile: (f) => BASE + f }) }
  self.postMessage({ type: 'ready' })
  const db = new SQL.Database()
  const tables = []
  const exec = (sql, keep) => {
    for (const s of statements(sql)) {
      const q = fromMysql(s)
      if (q === null) continue
      const st = db.prepare(q)
      try {
        const rows = []
        while (st.step()) { if (rows.length < 500) rows.push(st.get().map(cell)) }
        const columns = st.getColumnNames()
        if (keep && columns.length) tables.push({ columns, rows })
      } finally { st.free() }
    }
  }
  try {
    db.run('PRAGMA foreign_keys = ON')
    db.create_function('CONCAT', (...a) => (a.some((x) => x === null) ? null : a.join('')))
  } catch { /* already there */ }
  try {
    exec(req.setup ?? '', false)
  } catch (e) { return { ok: false, output: '', error: `The example database couldn’t be made: ${say(e)}`, tables } }
  try {
    exec(req.code, true)
    if (req.test) exec(req.test, true)
    // What's in the tables afterwards, so changes to them can be compared.
    const state = []
    for (const n of db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY lower(name)")[0]?.values ?? []) {
      const name = String(n[0]).replace(/"/g, '""')
      const r = db.exec(`SELECT * FROM "${name}"`)[0]
      const cols = (db.exec(`SELECT name FROM pragma_table_info('${String(n[0]).replace(/'/g, "''")}')`)[0]?.values ?? []).map((c) => String(c[0]))
      state.push({ name: String(n[0]).toLowerCase(), columns: cols.map((c) => c.toLowerCase()), rows: (r?.values ?? []).slice(0, 1000).map((x) => x.map(cell)) })
    }
    return { ok: true, output: tables.map(tableText).join('\n\n'), error: null, tables, state: JSON.stringify(state) }
  } catch (e) {
    return { ok: false, output: tables.map(tableText).join('\n\n'), error: say(e), tables }
  } finally { db.close() }
}

// ---------------------------------------------------------------- MongoDB shell
async function runMongo(req) {
  if (!self.__mingo) { script('mingo.js'); self.__mingo = (0, eval)('typeof mingo !== "undefined" ? mingo : undefined') }
  const M = self.__mingo
  if (!M) throw new Error('The MongoDB add-on didn’t load.')
  self.postMessage({ type: 'ready' })
  const out = new Out()
  const data = new Map()
  let nextId = 1
  class ObjectId {
    constructor(s) { this.s = s ?? (nextId++).toString(16).padStart(24, '0') }
    toString() { return this.s }
    toJSON() { return this.s }
    equals(o) { return String(o) === this.s }
  }
  const copy = (d) => (d instanceof Date ? new Date(d) : d instanceof ObjectId || d instanceof RegExp ? d : Array.isArray(d) ? d.map(copy) : d && typeof d === 'object' ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, copy(v)])) : d)
  const show = (v, pad = '') => {
    if (v instanceof ObjectId) return `ObjectId('${v.s}')`
    if (v instanceof Date) return `ISODate('${v.toISOString()}')`
    if (v instanceof RegExp) return String(v)
    if (typeof v === 'string') return `'${v}'`
    if (Array.isArray(v)) { const inner = v.map((x) => show(x, pad + '  ')); const one = `[ ${inner.join(', ')} ]`; return !v.length ? '[]' : one.length < 80 && !one.includes('\n') ? one : `[\n${inner.map((x) => pad + '  ' + x).join(',\n')}\n${pad}]` }
    if (v && typeof v === 'object') { const inner = Object.entries(v).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${show(x, pad + '  ')}`); const one = `{ ${inner.join(', ')} }`; return !inner.length ? '{}' : one.length < 80 && !one.includes('\n') ? one : `{\n${inner.map((x) => pad + '  ' + x).join(',\n')}\n${pad}}` }
    return String(v)
  }
  const plain = (d) => copy(d)
  const collectionResolver = (n) => data.get(n) ?? []
  const opts = { collectionResolver }
  class Cursor {
    constructor(coll, q, p) { this.coll = coll; this.q = q ?? {}; this.p = p; this.stages = [] }
    sort(s) { this._sort = s; return this }
    limit(n) { this._limit = n; return this }
    skip(n) { this._skip = n; return this }
    projection(p) { this.p = p; return this }
    pretty() { return this }
    hint() { return this }
    explain() { return { queryPlanner: 'There are no query plans in this copy of MongoDB.' } }
    toArray() {
      let c = M.find(data.get(this.coll) ?? [], this.q, this.p ?? {}, opts)
      if (this._sort) c = c.sort(this._sort)
      if (this._skip) c = c.skip(this._skip)
      if (this._limit) c = c.limit(this._limit)
      return c.all().map(plain)
    }
    count() { return this.toArray().length }
    size() { return this.toArray().length }
    forEach(f) { this.toArray().forEach(f) }
    map(f) { return this.toArray().map(f) }
    hasNext() { return (this._i ?? 0) < this.toArray().length }
    next() { const a = this.toArray(); const d = a[this._i ?? 0] ?? null; this._i = (this._i ?? 0) + 1; return d }
    [Symbol.iterator]() { return this.toArray()[Symbol.iterator]() }
  }
  const coll = (name) => {
    const list = () => { if (!data.has(name)) data.set(name, []); return data.get(name) }
    const match = (q) => { const t = new M.Query(q ?? {}, opts); return (d) => t.test(d) }
    const insert = (d) => {
      const n = copy(d)
      const doc = '_id' in n ? n : { _id: new ObjectId(), ...n }
      if (list().some((x) => String(x._id) === String(doc._id))) throw new Error(`E11000 duplicate key error collection: ${name} index: _id_ dup key: { _id: ${show(doc._id)} }`)
      list().push(doc)
      return doc._id
    }
    const update = (q, u, o, many) => {
      const test = match(q)
      const hits = list().filter(test).slice(0, many ? undefined : 1)
      let modified = 0
      const apply = (d) => {
        const before = JSON.stringify(d)
        if (Array.isArray(u)) { const r = M.aggregate([copy(d)], u, opts)[0]; for (const k of Object.keys(d)) delete d[k]; Object.assign(d, r) } else M.update(d, u, o?.arrayFilters ?? [], undefined, { queryOptions: opts })
        if (JSON.stringify(d) !== before) modified++
      }
      hits.forEach(apply)
      let upsertedId = null
      if (!hits.length && o?.upsert) { const base = Object.fromEntries(Object.entries(q ?? {}).filter(([k, v]) => !k.startsWith('$') && (typeof v !== 'object' || v === null || v instanceof ObjectId))); const d = copy(base); if (u.$setOnInsert) Object.assign(d, u.$setOnInsert); const { $setOnInsert: _s, ...rest } = u; if (Object.keys(rest).length) M.update(d, rest, [], undefined, { queryOptions: opts }); upsertedId = insert(d) }
      return { acknowledged: true, insertedId: upsertedId, matchedCount: hits.length, modifiedCount: modified, upsertedCount: upsertedId ? 1 : 0 }
    }
    const remove = (q, many) => { const test = match(q); let n = 0; data.set(name, list().filter((d) => ((many || !n) && test(d) ? (n++, false) : true))); return { acknowledged: true, deletedCount: n } }
    return {
      insertOne: (d) => ({ acknowledged: true, insertedId: insert(d) }),
      insertMany: (ds) => ({ acknowledged: true, insertedIds: Object.fromEntries(ds.map((d, i) => [i, insert(d)])) }),
      insert: (d) => ({ acknowledged: true, insertedIds: Object.fromEntries((Array.isArray(d) ? d : [d]).map((x, i) => [i, insert(x)])) }),
      find: (q, p) => new Cursor(name, q, p),
      findOne: (q, p) => new Cursor(name, q, p).limit(1).toArray()[0] ?? null,
      updateOne: (q, u, o) => update(q, u, o, false),
      updateMany: (q, u, o) => update(q, u, o, true),
      replaceOne: (q, d) => { const i = list().findIndex(match(q)); if (i >= 0) list()[i] = { _id: list()[i]._id, ...copy(d) }; return { acknowledged: true, matchedCount: i >= 0 ? 1 : 0, modifiedCount: i >= 0 ? 1 : 0 } },
      deleteOne: (q) => remove(q, false),
      deleteMany: (q) => remove(q, true),
      remove: (q, o) => remove(q, !(o === true || o?.justOne)),
      countDocuments: (q) => list().filter(match(q)).length,
      count: (q) => list().filter(match(q)).length,
      estimatedDocumentCount: () => list().length,
      distinct: (f, q) => [...new Map(list().filter(match(q)).flatMap((d) => f.split('.').reduce((v, k) => [v].flat().map((x) => x?.[k]).flat(), [d])).filter((v) => v !== undefined).map((v) => [JSON.stringify(v), v])).values()],
      aggregate: (p) => { const r = M.aggregate(list(), Array.isArray(p) ? p : [p], opts).map(plain); return { toArray: () => r, forEach: (f) => r.forEach(f), map: (f) => r.map(f), pretty() { return this }, [Symbol.iterator]: () => r[Symbol.iterator](), __docs: r } },
      createIndex: (k) => Object.entries(k).map(([a, b]) => `${a}_${b}`).join('_'),
      getIndexes: () => [{ v: 2, key: { _id: 1 }, name: '_id_' }],
      dropIndex: () => ({ ok: 1 }),
      drop: () => data.delete(name)
    }
  }
  const db = new Proxy(
    { getCollection: coll, createCollection: (n) => { data.set(n, data.get(n) ?? []); return { ok: 1 } }, getCollectionNames: () => [...data.keys()].sort(), dropDatabase: () => { data.clear(); return { ok: 1 } }, getName: () => 'test' },
    { get: (t, k) => (typeof k === 'symbol' ? undefined : (t[k] ?? coll(k))) }
  )
  const print = (...a) => out.add(a.map((x) => (typeof x === 'string' ? x : show(x))).join(' ') + '\n')
  const tell = (v) => {
    if (v === undefined) return
    const x = v instanceof Cursor ? v.toArray() : v?.__docs ?? v
    out.add((typeof x === 'string' ? x : show(x)) + '\n')
  }
  const env = { db, ObjectId: Object.assign((s) => new ObjectId(s), { prototype: ObjectId.prototype }), ISODate: (s) => (s ? new Date(s) : new Date()), NumberInt: Number, NumberLong: Number, NumberDecimal: Number, print, printjson: print, console: { log: print, error: print }, __tell: tell }
  env.ObjectId = new Proxy(ObjectId, { apply: (_t, _s, a) => new ObjectId(...a) })
  /** Statements at the top level, so each one's value is shown as the shell does. */
  const split = (src) => {
    const parts = []; let cur = '', depth = 0
    for (let i = 0; i < src.length; i++) {
      const c = src[i]
      if (c === '"' || c === "'" || c === '`') { let j = i + 1; while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1; cur += src.slice(i, j + 1); i = j; continue }
      if (c === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); i = (j < 0 ? src.length : j) - 1; continue }
      if (c === '/' && src[i + 1] === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? src.length : j + 1; continue }
      if ('([{'.includes(c)) depth++
      if (')]}'.includes(c)) depth--
      if (depth === 0 && (c === ';' || (c === '\n' && !/^\s*[.)\]}?:]/.test(src.slice(i + 1)) && !/[=,+\-*/&|.({[]\s*$/.test(cur)))) { parts.push(cur); cur = ''; continue }
      cur += c
    }
    parts.push(cur)
    return parts.map((s) => s.trim()).filter(Boolean)
  }
  const run = (src, quiet) => {
    const body = split(src)
      .map((s) => {
        if (/^use\s+\w+$/.test(s)) return ''
        if (/^show\s+(collections|tables)$/.test(s)) return '__tell(db.getCollectionNames().join("\\n"))'
        if (quiet || /^(var|let|const|function|class|for|while|if|return|try|switch|do)\b/.test(s)) return s.replace(/^(let|const)\b/, 'var')
        return `__tell(${s})`
      })
      .join(';\n')
    // Runs in the worker with only these names; there's nothing else in here to reach.
    new Function(...Object.keys(env), body)(...Object.values(env))
  }
  try { run(req.setup ?? '', true) } catch (e) { return { ok: false, output: '', error: `The example data couldn’t be made: ${say(e)}` } }
  out.s = ''
  try {
    run(req.code, false)
    if (req.test) run(req.test, false)
    const state = JSON.stringify([...data].filter(([, v]) => v.length).sort(([a], [b]) => (a < b ? -1 : 1)))
    return { ok: true, output: out.s.trimEnd(), error: null, state }
  } catch (e) { return { ok: false, output: out.s.trimEnd(), error: say(e) } }
}

// ---------------------------------------------------------------- Python
let py = null
async function runPython(req) {
  if (!py) {
    const { loadPyodide } = await self.__imp(BASE + 'pyodide.mjs')
    py = await loadPyodide({ indexURL: BASE, stdout: () => {}, stderr: () => {} })
    for (const [n, b] of files) if (n.endsWith('.whl')) py.unpackArchive(b, 'wheel')
  }
  self.postMessage({ type: 'ready' })
  const out = new Out()
  const d = new TextDecoder()
  const write = (b) => { out.add(d.decode(b, { stream: true })); return b.length }
  py.setStdout({ write })
  py.setStderr({ write })
  const lines = (req.stdin ?? '').split('\n')
  py.setStdin({ stdin: () => (lines.length ? lines.shift() + '\n' : null) })
  const isTest = /^\s*def test_/m.test(req.code) && !/pytest\.main|^if __name__/m.test(req.code)
  py.globals.set('__sw_src', JSON.stringify({ setup: req.setup ?? '', code: req.code, test: req.test ?? '', pytest: isTest }))
  try {
    await py.runPythonAsync(`
import json, sys, traceback, types
_s = json.loads(__sw_src)
_m = types.ModuleType('__main__'); _ok = True
sys.modules['__main__'] = _m
try:
    for _n, _c in (('example data', _s['setup']), ('your code', _s['code']), ('check', _s['test'])):
        if _c: exec(compile(_c, _n, 'exec'), _m.__dict__)
    if _s['pytest']:
        import pytest, os
        os.makedirs('/tmp/t', exist_ok=True)
        with open('/tmp/t/test_code.py', 'w') as _f: _f.write(_s['setup'] + '\\n' + _s['code'] + '\\n' + _s['test'])
        for _k in [k for k in sys.modules if k == 'test_code']: del sys.modules[_k]
        _ok = pytest.main(['-q', '--no-header', '-W', 'ignore', '-p', 'no:cacheprovider', '/tmp/t/test_code.py']) == 0
except SystemExit as _e:
    _ok = _e.code in (None, 0)
except BaseException as _e:
    _ok = False
    _t = _e.__traceback__
    while _t and _t.tb_frame.f_code.co_filename not in ('example data', 'your code', 'check'): _t = _t.tb_next
    traceback.print_exception(type(_e), _e, _t)
sys.stdout.flush(); sys.stderr.flush()
`)
    const ok = !!py.globals.get('_ok')
    return ok ? { ok, output: out.s.trimEnd(), error: null } : { ok, output: '', error: out.s.trimEnd() || 'It stopped with an error.' }
  } catch (e) { return { ok: false, output: out.s.trimEnd(), error: say(e) } }
}

// ---------------------------------------------------------------- C and C++
let clang = null
class Exit extends Error { constructor(code) { super(`exit ${code}`); this.code = code } }
function wasi(out, err, stdin) {
  let mem
  const input = enc.encode(stdin)
  let at = 0
  const dv = () => new DataView(mem.buffer)
  const dOut = new TextDecoder(), dErr = new TextDecoder()
  const base = {
    args_sizes_get: (a, b) => { dv().setUint32(a, 1, true); dv().setUint32(b, 5, true); return 0 },
    args_get: (a, b) => { dv().setUint32(a, b, true); new Uint8Array(mem.buffer, b, 5).set(enc.encode('main\0')); return 0 },
    environ_sizes_get: (a, b) => { dv().setUint32(a, 0, true); dv().setUint32(b, 0, true); return 0 },
    environ_get: () => 0,
    clock_time_get: (_i, _p, r) => { dv().setBigUint64(r, BigInt(Math.floor(Date.now() * 1e6)), true); return 0 },
    clock_res_get: (_i, r) => { dv().setBigUint64(r, 1000000n, true); return 0 },
    random_get: (p, n) => { for (let i = 0; i < n; i += 65536) crypto.getRandomValues(new Uint8Array(mem.buffer, p + i, Math.min(65536, n - i))); return 0 },
    proc_exit: (c) => { throw new Exit(c) },
    fd_fdstat_get: (fd, p) => { if (fd > 2) return 8; new Uint8Array(mem.buffer, p, 24).fill(0); dv().setUint8(p, 2); dv().setBigUint64(p + 8, 0x1fffffffn, true); return 0 },
    fd_close: () => 0,
    fd_seek: () => 70,
    fd_write: (fd, iovs, n, r) => {
      if (fd !== 1 && fd !== 2) return 8
      let total = 0
      for (let i = 0; i < n; i++) {
        const p = dv().getUint32(iovs + i * 8, true), len = dv().getUint32(iovs + i * 8 + 4, true)
        ;(fd === 1 ? out : err).add((fd === 1 ? dOut : dErr).decode(new Uint8Array(mem.buffer, p, len), { stream: true }))
        total += len
      }
      dv().setUint32(r, total, true)
      return 0
    },
    fd_read: (fd, iovs, n, r) => {
      if (fd !== 0) return 8
      let total = 0
      for (let i = 0; i < n; i++) {
        const p = dv().getUint32(iovs + i * 8, true), len = dv().getUint32(iovs + i * 8 + 4, true)
        const part = input.subarray(at, at + len)
        new Uint8Array(mem.buffer, p, part.length).set(part)
        at += part.length; total += part.length
        if (part.length < len) break
      }
      dv().setUint32(r, total, true)
      return 0
    },
    fd_prestat_get: () => 8
  }
  return { imports: new Proxy(base, { get: (t, k) => t[k] ?? (() => 52) }), use: (m) => (mem = m) }
}

// The compiler comes without C++ exception support, so this small runtime adds
// it: throwing, and finding the catch that matches (by reading the tables the
// compiler writes for each function).
const EH_RUNTIME = String.raw`
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <exception>
#include <typeinfo>
namespace __cxxabiv1 {
class __attribute__((__visibility__("hidden"))) __shim_type_info : public std::type_info {
public:
  virtual ~__shim_type_info();
  virtual void noop1() const;
  virtual void noop2() const;
  virtual bool can_catch(const __shim_type_info *thrown, void *&adjusted) const = 0;
};
}
asm(".tagtype __cpp_exception i32\n.globl __cpp_exception\n__cpp_exception:\n");
namespace {
struct Ex { std::type_info *type; void *(*dtor)(void *); void *adjusted; Ex *next; int handlers; int rethrown; int pad[2]; };
Ex *caught = nullptr;
void *objOf(Ex *e) { return e + 1; }
uintptr_t uleb(const uint8_t *&p) { uintptr_t r = 0; int s = 0; uint8_t b; do { b = *p++; r |= uintptr_t(b & 0x7f) << s; s += 7; } while (b & 0x80); return r; }
intptr_t sleb(const uint8_t *&p) { intptr_t r = 0; int s = 0; uint8_t b; do { b = *p++; r |= intptr_t(b & 0x7f) << s; s += 7; } while (b & 0x80); if (s < 32 && (b & 0x40)) r |= -(intptr_t(1) << s); return r; }
}
extern "C" {
struct _Unwind_LandingPadContext { uintptr_t lpad_index; uintptr_t lsda; uintptr_t selector; };
thread_local _Unwind_LandingPadContext __wasm_lpad_context;
void *__cxa_allocate_exception(size_t n) throw() { Ex *e = (Ex *)calloc(1, sizeof(Ex) + n); if (!e) abort(); return e + 1; }
void __cxa_free_exception(void *o) throw() { free((Ex *)o - 1); }
[[noreturn]] void __cxa_throw(void *o, std::type_info *t, void *(*d)(void *)) { Ex *e = (Ex *)o - 1; e->type = t; e->dtor = d; e->adjusted = o; __builtin_wasm_throw(0, e); }
int __gxx_personality_wasm0(...) { return 0; }
int _Unwind_CallPersonality(void *p) {
  Ex *e = (Ex *)p;
  __wasm_lpad_context.selector = 0;
  const uint8_t *l = (const uint8_t *)__wasm_lpad_context.lsda;
  if (!l) return 0;
  if (*l++ != 0xff) uleb(l);
  const uint8_t *types = nullptr;
  if (*l++ != 0xff) { uintptr_t off = uleb(l); types = l + off; }
  ++l;
  uintptr_t len = uleb(l);
  const uint8_t *site = l, *actions = l + len;
  uintptr_t action = 0;
  for (uintptr_t i = 0; site < actions; i++) { uleb(site); uintptr_t a = uleb(site); if (i == __wasm_lpad_context.lpad_index) { action = a; break; } }
  if (!action) return 0;
  const uint8_t *a = actions + action - 1;
  for (;;) {
    intptr_t idx = sleb(a);
    const uint8_t *here = a;
    intptr_t next = sleb(a);
    if (idx > 0) {
      auto *want = ((const __cxxabiv1::__shim_type_info *const *)types)[-idx];
      void *adj = objOf(e);
      if (!want || want->can_catch((const __cxxabiv1::__shim_type_info *)e->type, adj)) { e->adjusted = adj; __wasm_lpad_context.selector = idx; return 0; }
    } else if (idx < 0) { __wasm_lpad_context.selector = idx; return 0; }
    if (!next) return 0;
    a = here + next;
  }
}
void *__cxa_get_exception_ptr(void *p) throw() { return ((Ex *)p)->adjusted; }
void *__cxa_begin_catch(void *p) throw() { Ex *e = (Ex *)p; if (e != caught) { e->next = caught; caught = e; } e->handlers++; e->rethrown = 0; return e->adjusted; }
void __cxa_end_catch() { Ex *e = caught; if (!e) return; if (--e->handlers > 0) return; caught = e->next; e->next = nullptr; if (e->rethrown) return; if (e->dtor) e->dtor(objOf(e)); free(e); }
[[noreturn]] void __cxa_rethrow() { Ex *e = caught; if (!e) std::terminate(); e->rethrown = 1; e->handlers = 1; __builtin_wasm_throw(0, e); }
[[noreturn]] void _Unwind_Resume(void *p) { __builtin_wasm_throw(0, p); }
void _Unwind_DeleteException(void *) {}
}
`
async function runCpp(req) {
  if (!clang) clang = (await self.__imp(BASE + 'bundle.js')).commands
  const cpp = /\+\+|cpp/i.test(req.language)
  const src = cpp ? 'main.cpp' : 'main.c'
  let msgs = ''
  const options = { stdout: () => {}, stderr: (x) => { if (x) msgs += dec.decode(x, { stream: true }) } }
  const build = async (eh) => {
    const common = ['-O1', '-fno-color-diagnostics']
    const std = cpp ? ['-std=c++23', eh ? '-fwasm-exceptions' : '-fno-exceptions'] : ['-std=c17']
    const tree = { [src]: req.code, ...(eh ? { 'eh-runtime.cpp': EH_RUNTIME } : {}) }
    const args = [...std, ...common, '-Wall', '-Wno-unused', '-Wno-main-return-type', '-Wl,--max-memory=268435456', src, ...(eh ? ['eh-runtime.cpp'] : []), ...(cpp ? [] : ['-lm']), '-o', 'a.wasm']
    return (await clang[cpp ? 'clang++' : 'clang'](args, tree, options))['a.wasm']
  }
  let bin
  try {
    bin = await build(cpp && /\b(throw|try|catch)\b|\.at\(/.test(req.code))
  } catch (e) {
    return { ok: false, output: '', error: msgs.trim().slice(0, 6000) || say(e) }
  }
  self.postMessage({ type: 'ready' })
  const out = new Out(), err = new Out()
  const w = wasi(out, err, req.stdin ?? '')
  const anyFn = (o) => new Proxy(o, { get: (t, k) => t[k] ?? (() => 52) })
  let code = 0
  try {
    const { instance } = await WebAssembly.instantiate(bin, { wasi_snapshot_preview1: w.imports, env: anyFn({}) })
    w.use(instance.exports.memory)
    instance.exports._start()
  } catch (e) {
    if (e instanceof Exit) code = e.code
    else if (e instanceof WebAssembly.Exception) return { ok: false, output: out.s.trimEnd(), error: 'The program threw an exception that nothing caught.' }
    else return { ok: false, output: out.s.trimEnd(), error: /unreachable/.test(say(e)) ? `${err.s}The program crashed.`.trim() : /out of bounds/.test(say(e)) ? 'The program crashed: it used memory that isn’t its own.' : `The program crashed: ${say(e)}` }
  }
  return { ok: true, output: (out.s + (err.s ? `${out.s && !out.s.endsWith('\n') ? '\n' : ''}${err.s}` : '')).trimEnd(), error: null, warnings: msgs.trim().slice(0, 3000), exit: code }
}

// ---------------------------------------------------------------- Prolog
async function runProlog(req) {
  const out = new Out()
  if (!self.SWIPL) script('swipl-web.js')
  const make = self.SWIPL ?? (0, eval)('typeof SWIPL !== "undefined" ? SWIPL : undefined')
  const pl = await make({ arguments: ['-q'], wasmBinary: files.get('swipl-web.wasm'), locateFile: (f) => BASE + f, getPreloadedPackage: () => files.get('swipl-web.data').slice().buffer, print: (t) => out.add(t + '\n'), printErr: (t) => out.add(t + '\n') })
  self.postMessage({ type: 'ready' })
  // Lines starting ?- are queries; the rest are facts and rules.
  const queries = []
  const take = (src) => src.replace(/^[ \t]*\?-([\s\S]*?)\.[ \t]*(?=%|$)/gm, (_m, q) => (queries.push(q.trim()), ''))
  const program = take([req.setup ?? '', req.code].join('\n'))
  if (req.test) for (const q of req.test.split(/\.\s*(?:\n|$)/)) { const t = q.replace(/^\s*\?-/, '').trim(); if (t) queries.push(t) }
  pl.FS.writeFile('/p.pl', program)
  try { pl.prolog.query("consult('/p.pl')").once() } catch (e) { return { ok: false, output: out.s.trimEnd(), error: say(e) } }
  if (/Syntax error|^ERROR/m.test(out.s)) return { ok: false, output: '', error: out.s.trim() }
  for (const q of queries) {
    out.add(`?- ${q}.\n`)
    try {
      const it = pl.prolog.query(q)
      let n = 0
      for (; n < 50; n++) {
        const r = it.next()
        const v = r.value
        if (v?.error) throw new Error(v.message ?? 'error')
        if (!v || v.success === false) break
        const vars = Object.entries(v).filter(([k]) => /^[A-Z]/.test(k)).map(([k, x]) => `${k} = ${term(x)}`)
        out.add((vars.length ? vars.join(', ') : 'true') + '\n')
        if (r.done) { n++; break }
      }
      if (!n) out.add('false\n')
      it.close?.()
    } catch (e) { out.add(`error: ${say(e)}\n`) }
  }
  return { ok: true, output: out.s.trimEnd(), error: null }
}
const term = (x) => (x === null || x === undefined ? '_' : Array.isArray(x) ? `[${x.map(term).join(',')}]` : typeof x === 'object' ? (x.$t === 's' ? `"${x.v}"` : x.functor ? `${x.functor}(${(x[x.functor] ?? x.args ?? []).map(term).join(',')})` : x.v !== undefined ? String(x.v) : JSON.stringify(x)) : String(x))

const RUN = { sql: runSql, mongo: runMongo, python: runPython, cpp: runCpp, prolog: runProlog }
self.onmessage = async (ev) => {
  const { addon, request, bytes, limit } = ev.data
  files = new Map(Object.entries(bytes).map(([k, v]) => [k, new Uint8Array(v)]))
  max = limit
  const t = performance.now()
  let r
  try { r = await RUN[addon](request) } catch (e) { r = { ok: false, output: '', error: say(e) } }
  self.postMessage({ type: 'done', result: { ...r, ms: Math.round(performance.now() - t) } })
}
