// Code add-ons: the optional downloads that let a coding walkthrough run code
// on this device. Nothing here is bundled with the app: each add-on is a few
// pinned files from npm or PyPI, checked against the hash below before use, and
// run only inside a locked box with no network, files or app access (see
// src/main/codeRun.ts and resources/coderun).

export const CODE_ADDON_IDS = ['sql', 'mongo', 'python', 'cpp', 'prolog'] as const
export type CodeAddonId = (typeof CODE_ADDON_IDS)[number]
export const isCodeAddonId = (v: unknown): v is CodeAddonId => typeof v === 'string' && (CODE_ADDON_IDS as readonly string[]).includes(v)

export interface AddonSource {
  url: string
  /** "sha512-<base64>" or "sha256-<base64>" of the file as downloaded. */
  integrity: string
  bytes: number
  /** From a .tgz: path in the archive → name it's kept under. Missing: the file is kept whole under `name`. */
  pick?: Record<string, string>
  name?: string
}

export interface CodeAddon {
  id: CodeAddonId
  label: string
  about: string
  /** What it can't do, in a sentence. */
  limits: string
  /** Changes when the files do: an older install is then offered again. */
  version: string
  sources: AddonSource[]
}

const hexToB64 = (h: string) => btoa(String.fromCharCode(...(h.match(/../g) ?? []).map((x) => parseInt(x, 16))))
const wheel = (url: string, bytes: number, sha256: string): AddonSource => ({ url, bytes, integrity: `sha256-${hexToB64(sha256)}`, name: url.split('/').pop()! })
const PY = 'https://files.pythonhosted.org/packages/'

export const CODE_ADDONS: Record<CodeAddonId, CodeAddon> = {
  sql: {
    id: 'sql',
    label: 'SQL',
    about: 'Runs your queries on the walkthrough’s example database and shows the results as a table.',
    limits: 'It uses SQLite, with common MySQL wording understood. A few MySQL-only features won’t run.',
    version: '1.17.0',
    sources: [
      // Two files rather than the whole package, which is 14 MB.
      { url: 'https://cdn.jsdelivr.net/npm/sql.js@1.17.0/dist/sql-wasm-browser.js', bytes: 62_144, integrity: 'sha256-uRBEGLSXR/xRlW874N/+EgivCQwGa7WghWPDMjewlWI=', name: 'sql-wasm.js' },
      { url: 'https://cdn.jsdelivr.net/npm/sql.js@1.17.0/dist/sql-wasm-browser.wasm', bytes: 688_280, integrity: 'sha256-aRj9VMEZIBG4WvA2WoGUEShbtVebmuanMId4oXUKJ2U=', name: 'sql-wasm.wasm' }
    ]
  },
  mongo: {
    id: 'mongo',
    label: 'MongoDB',
    about: 'Runs MongoDB shell commands (find, insert, update, delete, aggregate) on the walkthrough’s example collections.',
    limits: 'It copies how MongoDB behaves rather than being the real server, so things like indexes do nothing.',
    version: '7.2.8',
    sources: [
      {
        url: 'https://registry.npmjs.org/mingo/-/mingo-7.2.8.tgz',
        integrity: 'sha512-b17UoITSl4aT6/6EYHFwX4V3ljbWaEwb2hg7cWFQSZn2oW/V/eJCzmZUKbWZsSEMoxKfa/r/Q5x7nZE9L59iQA==',
        bytes: 213_515,
        pick: { 'package/dist/mingo.min.js': 'mingo.js' }
      }
    ]
  },
  python: {
    id: 'python',
    label: 'Python',
    about: 'Real Python, with MongoMock (for MongoDB in Python), pytest and Hypothesis.',
    limits: 'Other libraries, the internet and threads aren’t available.',
    version: '314.0.8',
    sources: [
      {
        url: 'https://registry.npmjs.org/pyodide/-/pyodide-314.0.8.tgz',
        integrity: 'sha512-74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==',
        bytes: 6_487_361,
        pick: {
          'package/pyodide.mjs': 'pyodide.mjs',
          'package/pyodide.asm.mjs': 'pyodide.asm.mjs',
          'package/pyodide.asm.wasm': 'pyodide.asm.wasm',
          'package/python_stdlib.zip': 'python_stdlib.zip',
          'package/pyodide-lock.json': 'pyodide-lock.json'
        }
      },
      wheel(`${PY}94/4d/8bea712978e3aff017a2ab50f262c620e9239cc36f348aae45e48d6a4786/mongomock-4.3.0-py2.py3-none-any.whl`, 64_891, '5ef86bd12fc8806c6e7af32f21266c61b6c4ba96096f85129852d1c4fec1327e'),
      wheel(`${PY}49/65/dea992c6a97074f6d8ff9eab34741298cac2ce23e2b6c74fb7d08afdf85c/sentinels-1.1.1-py3-none-any.whl`, 3_744, '835d3b28f3b47f5284afa4bf2db6e00f2dc5f80f9923d4b7e7aeeeccf6146a11'),
      wheel(`${PY}b6/25/564f3fc5b70c1398d706c51f2b1470d0ea0b1b2f96fee67877b6f5bdf3b6/pytz-2026.6-py2.py3-none-any.whl`, 506_321, '7fed3fee8fd6bd4a2b7b75a8d56021d0624127bf69bd5691f115db929ac570b3'),
      wheel(`${PY}ba/7b/5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56/packaging-26.4-py3-none-any.whl`, 140_049, '81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2'),
      wheel(`${PY}51/39/1f5d8c8877a0fa327db959c19341d4be61660de1ab6b7391f9eb805bcd67/pytest-9.2.0-py3-none-any.whl`, 411_776, '07acdcf88ec174f907dc01af70bf52d49b014bbab03faeeade31c96b18c2e588'),
      wheel(`${PY}40/9e/2b38731e0fc536806f16490e1a12d7f0dc2a1235aa8cc07bcc75416a7daa/pluggy-1.7.0-py3-none-any.whl`, 27_082, '7dd7b0d8832ba3cb632c306926ded123429211b83641b35dc5c41ad2d34f9bec'),
      wheel(`${PY}56/43/4ca9e49d27a1fcf6bece6f6aec0ea46bb9112489b93d4b688fb415457bdb/iniconfig-2.3.1-py3-none-any.whl`, 7_552, '9121e2c1fdb355232495be3194c8dfe87ccc2d5dee45947b78e68f499790d7a7'),
      wheel(`${PY}71/46/17f022dd3e953bf20a04a028a21ec746d942f8d2af30fa0f124fa0e6a684/pygments-2.21.0-py3-none-any.whl`, 1_250_147, '2363c69b61c4a97c838da3b130dcd6468f4848992b21a82f2a63ec34377137d9'),
      wheel(`${PY}32/46/9cb0e58b2deb7f82b84065f37f3bffeb12413f947f9388e4cac22c4621ce/sortedcontainers-2.4.0-py2.py3-none-any.whl`, 29_575, 'a163dcaede0f1c021485e957a39245190e74249897e2ae4b2aa38595db237ee0'),
      wheel(`${PY}01/f8/c151e196d4f397ed9436a071e52666c70a2f021138dea828b0a461e245db/hypothesis-6.155.7-py3-none-any.whl`, 544_762, '9f634bdb1f9e9b8ab6ba09431cf2deedb750c96978125a6fb3c5a0f6c6db4131')
    ]
  },
  cpp: {
    id: 'cpp',
    label: 'C and C++',
    about: 'A real compiler (Clang), up to C++23, for programs that print their results.',
    limits: 'Threads and reading or writing files don’t work, and pointers are 4 bytes here instead of 8.',
    version: '22.0.0-git20695-13',
    sources: [
      {
        url: 'https://registry.npmjs.org/@yowasp/clang/-/clang-22.0.0-git20695-13.tgz',
        integrity: 'sha512-nNIUdoQKrttdSEvO7gpkgczB1fhRtiWEqxYNJHloD9EBf0HBu1bvcYnkTYTmUacXDItRGTFWnogWKnfSe+04Cg==',
        bytes: 26_954_747,
        pick: {
          'package/gen/bundle.js': 'bundle.js',
          'package/gen/llvm.core.wasm': 'llvm.core.wasm',
          'package/gen/llvm.core2.wasm': 'llvm.core2.wasm',
          'package/gen/llvm.core3.wasm': 'llvm.core3.wasm',
          'package/gen/llvm.core4.wasm': 'llvm.core4.wasm',
          'package/gen/llvm-resources.tar': 'llvm-resources.tar'
        }
      }
    ]
  },
  prolog: {
    id: 'prolog',
    label: 'Prolog',
    about: 'Real SWI-Prolog: your facts and rules, and the answers to your queries.',
    limits: 'Reading files and typing input while it runs don’t work.',
    version: '8.3.1',
    sources: [
      {
        url: 'https://registry.npmjs.org/swipl-wasm/-/swipl-wasm-8.3.1.tgz',
        integrity: 'sha512-0uLjpEDPgA3QLSFdjxrOFKJH4nIFLabTi29lJBFBNx61gTOlY+K287lXxCBX27I7RDsSm3V7Z7HU/5jN4AsDiw==',
        bytes: 5_175_648,
        pick: { 'package/dist/swipl/swipl-web.js': 'swipl-web.js', 'package/dist/swipl/swipl-web.wasm': 'swipl-web.wasm', 'package/dist/swipl/swipl-web.data': 'swipl-web.data' }
      }
    ]
  }
}

export const downloadBytes = (id: CodeAddonId): number => CODE_ADDONS[id].sources.reduce((n, s) => n + s.bytes, 0)
export const sizeText = (bytes: number): string => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`)
/** Every file an installed add-on has. */
export const addonFiles = (id: CodeAddonId): string[] => CODE_ADDONS[id].sources.flatMap((s) => (s.pick ? Object.values(s.pick) : [s.name!]))

/** The add-on that runs a walkthrough's language (as Claude names it), or null when none does. */
export function addonFor(language: string): CodeAddonId | null {
  const l = language.trim().toLowerCase()
  if (/mongo/.test(l) && /python|mock|pymongo/.test(l)) return 'python'
  if (/mongo/.test(l)) return 'mongo'
  if (/python/.test(l)) return 'python'
  if (/\bsql\b|mysql|sqlite|postgres|mariadb/.test(l)) return 'sql'
  if (/^(c|c\d\d|c\+\+.*|cpp.*|ansi c|c \(.*\)|c\/c\+\+)$/.test(l)) return 'cpp'
  if (/prolog/.test(l)) return 'prolog'
  return null
}

/** Whether C/C++ code is C++ (the walkthrough says which). */
export const isCpp = (language: string): boolean => /\+\+|cpp/i.test(language)

// ---------------------------------------------------------------------------
// Installing: check the hash, then take the wanted files out of the archive.

export async function matchesIntegrity(bytes: Uint8Array, integrity: string): Promise<boolean> {
  const [algo, want] = [integrity.slice(0, integrity.indexOf('-')), integrity.slice(integrity.indexOf('-') + 1)]
  const name = algo === 'sha512' ? 'SHA-512' : algo === 'sha256' ? 'SHA-256' : null
  if (!name) return false
  const sum = new Uint8Array(await crypto.subtle.digest(name, bytes as Uint8Array<ArrayBuffer>))
  let s = ''
  for (const b of sum) s += String.fromCharCode(b)
  return btoa(s) === want
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Files in a tar (plain entries only, which is all npm makes). */
export function untar(tar: Uint8Array, want: (path: string) => boolean): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>()
  const text = (from: number, len: number) => {
    let s = ''
    for (let i = from; i < from + len && tar[i]; i++) s += String.fromCharCode(tar[i])
    return s
  }
  for (let at = 0; at + 512 <= tar.length; ) {
    if (!tar[at]) break
    const prefix = text(at + 257, 5) === 'ustar' ? text(at + 345, 155) : ''
    const name = (prefix ? `${prefix}/` : '') + text(at, 100)
    const size = parseInt(text(at + 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(tar[at + 156] || 48)
    if (!Number.isFinite(size) || size < 0 || at + 512 + size > tar.length) throw new Error('The download is damaged.')
    if (type === '0' && want(name)) out.set(name, tar.slice(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

/** One source's files, once its bytes have been checked. Throws when the bytes aren't the ones pinned here. */
export async function unpackSource(source: AddonSource, bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (!(await matchesIntegrity(bytes, source.integrity))) throw new Error('The download isn’t the file Studywise expected, so it wasn’t installed. Try again.')
  if (!source.pick) return new Map([[source.name!, bytes]])
  const pick = source.pick
  const got = untar(await gunzip(bytes), (p) => p in pick)
  const out = new Map<string, Uint8Array>()
  for (const [from, to] of Object.entries(pick)) {
    const f = got.get(from)
    if (!f) throw new Error('The download is missing a file, so it wasn’t installed.')
    out.set(to, f)
  }
  return out
}

// ---------------------------------------------------------------------------
// Running

/** What's run: the code, any example data to load first, and what it reads from the keyboard. */
export interface RunRequest {
  language: string
  code: string
  /** The example database (SQL statements, MongoDB shell inserts, or Python/Prolog set-up code). */
  setup?: string
  /** Code added after yours to show what it does (calls your function, queries the table you changed). */
  test?: string
  stdin?: string
}
export interface RunTable {
  columns: string[]
  rows: (string | number | null)[][]
}
export interface RunResult {
  ok: boolean
  /** What it printed (for SQL: the result tables as text). */
  output: string
  /** Why it didn't work, when it didn't. */
  error: string | null
  timedOut?: boolean
  tables?: RunTable[]
  /** What the database holds afterwards (JSON), so changes to it can be compared. */
  state?: string
  /** Compiler warnings, when it worked anyway. */
  warnings?: string
  ms: number
}

export const RUN_LIMITS = { loadMs: 90_000, runMs: 10_000, compileMs: 60_000, outputChars: 100_000 }

export interface AddonState {
  id: CodeAddonId
  installed: boolean
  /** Installed, but an older version than this app wants. */
  outdated: boolean
  bytes: number
  installedAt: string | null
}
