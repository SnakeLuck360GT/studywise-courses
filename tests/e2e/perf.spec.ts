/// <reference lib="dom" />
import { test, expect, _electron as electron, type ElectronApplication, type Page, type CDPSession } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'

// How the app copes on a slow computer: a big library, the CPU slowed down
// (PERF_THROTTLE, 6x by default), then each main page opened. For each page it
// prints how long it took to open, the long tasks (frozen moments) while it did,
// and how busy the page keeps the CPU while you do nothing.
//   npm run build && PERF=1 AI_MOCK=1 npx playwright test tests/e2e/perf.spec.ts
// Only runs with PERF=1, since it's slow and only prints numbers.

test.skip(!process.env.PERF, 'set PERF=1 to measure')
test.setTimeout(15 * 60_000)

let app: ElectronApplication
let win: Page
let cdp: CDPSession
let dir: string
const THROTTLE = Number(process.env.PERF_THROTTLE ?? 6)
/** The website build (npm run web:build, then serve out/web) instead of the desktop app: its database runs in the page, as on a phone. */
const URL_UNDER_TEST = process.env.PERF_URL

const words = 'light photon energy frequency wavelength electron metal surface threshold work function emission intensity current voltage stopping potential quantum particle wave'.split(' ')
const sentence = (n: number, seed: number) => Array.from({ length: n }, (_, i) => words[(seed * 7 + i * 13) % words.length]).join(' ')

async function studyweek(course: string, n: number): Promise<Buffer> {
  const courseId = randomUUID()
  const weekId = randomUUID()
  const topics = Array.from({ length: 4 }, (_, t) => {
    const headings = Array.from({ length: 6 }, (_, s) => `Section ${s + 1} of topic ${t + 1}`)
    const content = {
      title: `Topic ${t + 1} of week ${n}`,
      goal: sentence(12, t),
      sections: headings.map((heading, s) => ({ heading, notes: Array.from({ length: 5 }, (_, p) => sentence(60, s * 5 + p)).join('\n\n'), figure: null, questions: [] })),
      check: []
    }
    const plan = { id: `w${n}t${t}`, title: content.title, goal: content.goal, sections: headings, needs: [], sources: [] }
    return { id: randomUUID(), course_id: courseId, week_id: weekId, key: `w${n}t${t}`, position: t, plan: JSON.stringify(plan), status: 'ready', error: null, content: JSON.stringify(content), level: 'standard', versions: '{}', progress: '{}', written_with: '{}' }
  })
  const week = { id: weekId, course_id: courseId, position: n - 1, label: `Week ${n}`, status: 'ready', error: null, outline: null }
  const zip = new JSZip()
  zip.file('week.json', JSON.stringify({ app: 'studywise-courses', kind: 'week', format: 1, exportedAt: new Date().toISOString(), course: { name: course, module: '', level: '' }, week, files: [], topics, cards: [] }))
  return zip.generateAsync({ type: 'nodebuffer' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-e2e-perf-'))
  const env = { ...process.env, AI_MOCK: '1', STUDYWISE_DATA_DIR: dir } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: URL_UNDER_TEST ? [join(__dirname, 'support/open-url.cjs'), URL_UNDER_TEST] : ['.'], env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
  cdp = await win.context().newCDPSession(win)
  await cdp.send('Performance.enable')
})

test.afterAll(async () => {
  if (test.info().status !== 'passed' && rows.length) report()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

type Api = Record<string, Record<string, (i?: unknown) => Promise<unknown>>>

const metrics = async () => {
  const { metrics: m } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(m.map((x) => [x.name, x.value])) as Record<string, number>
}

interface Row {
  page: string
  openMs: number
  longTasks: number
  longestMs: number
  idleCpu: string
  idleStyle: string
  idleScript: string
}
const rows: Row[] = []

type ProfileNode = { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; hitCount?: number }

/** With PERF_PROFILE set, the functions that took the most time while each page opened. */
function topFunctions(profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }, n = 12): string[] {
  const self = new Map<number, number>()
  profile.samples?.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas?.[i] ?? 0)))
  const by = new Map<string, number>()
  for (const node of profile.nodes) {
    const f = node.callFrame
    const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`
    by.set(key, (by.get(key) ?? 0) + (self.get(node.id) ?? 0))
  }
  return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(6)} ms  ${k}`)
}

/** Open a page by clicking, wait for it, then sit idle and see what the page keeps doing. */
async function measure(name: string, open: () => Promise<void>, ready: () => Promise<void>) {
  await win.evaluate(() => ((globalThis as unknown as { __long: number[] }).__long = []))
  const profiling = process.env.PERF_PROFILE && (process.env.PERF_PROFILE === '1' || process.env.PERF_PROFILE.split(',').includes(name))
  if (profiling) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.start')
  }
  const t0 = Date.now()
  await open()
  await ready()
  await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const openMs = Date.now() - t0
  const slow = URL_UNDER_TEST ? [] : await app.evaluate(() => (globalThis as unknown as { __slow: string[] }).__slow.splice(0))
  if (slow.length) console.log(`${name}: slow calls: ${slow.join(', ')}`)
  if (profiling) {
    const { profile } = await cdp.send('Profiler.stop')
    console.log(`\n${name}: where the time went\n${topFunctions(profile as never).join('\n')}`)
  }
  await win.waitForTimeout(1500)
  const long = await win.evaluate(() => (globalThis as unknown as { __long: number[] }).__long)
  const a = await metrics()
  const IDLE = 4000
  await win.waitForTimeout(IDLE)
  const b = await metrics()
  const pct = (k: string) => `${(((b[k] - a[k]) * 1000) / IDLE * 100).toFixed(1)}%`
  rows.push({ page: name, openMs, longTasks: long.length, longestMs: Math.round(Math.max(0, ...long)), idleCpu: pct('TaskDuration'), idleStyle: pct('RecalcStyleDuration'), idleScript: pct('ScriptDuration') })
}

test('perf: a big library on a slow computer', async () => {
  // Onboarding.
  if (URL_UNDER_TEST) await win.getByRole('button', { name: 'Look around first' }).click()
  else await expect(win.getByRole('heading', { name: 'Welcome to Studywise.' })).toBeVisible()
  for (let i = 0; i < 12; i++) {
    const start = win.getByRole('button', { name: 'Start', exact: true })
    const next = win.getByRole('button', { name: /^(Continue|Skip for now)$/ })
    if (await start.isVisible()) await start.click()
    else if (await next.isVisible()) await next.click()
    else if (!(await win.getByText('Welcome to Studywise.').isVisible())) break
    await win.waitForTimeout(300)
  }

  // A big library: 3 courses of 10 weeks, 30 decks (one with 2000 cards), 150 notes, and a review history.
  // (The website can't import week files.)
  for (const course of URL_UNDER_TEST ? [] : ['Physics', 'Chemistry', 'Maths']) {
    let courseId: string | null = null
    for (let n = 1; n <= 10; n++) {
      const file = join(dir, `${course}-${n}.studyweek`)
      writeFileSync(file, await studyweek(course, n))
      const r = (await win.evaluate(([f, c]) => (globalThis as unknown as { studywise: Api }).studywise.courses.importWeek({ file: f, courseId: c }), [file, courseId] as const)) as { courseId: string }
      courseId = r.courseId
    }
  }
  await win.evaluate(async () => {
    const api = (globalThis as unknown as { studywise: Api }).studywise
    const ws = 'light photon energy frequency wavelength electron metal surface threshold work function'.split(' ')
    const text = (n: number, s: number) => Array.from({ length: n }, (_, i) => ws[(s + i * 3) % ws.length]).join(' ')
    const ids: string[] = []
    for (let d = 0; d < 30; d++) {
      const deck = (await api.decks.create({ name: `Deck ${String(d + 1).padStart(2, '0')}` })) as { id: string }
      const n = d === 0 ? 2000 : 120
      const cards = (await api.cards.create({ cards: Array.from({ length: n }, (_, i) => ({ deck_id: deck.id, front: `${text(8, i)} ${i}?`, back: text(25, i + d) })) })) as { id: string }[]
      if (Array.isArray(cards)) ids.push(...cards.map((c) => c.id))
    }
    for (let i = 0; i < 150; i++) await api.notes.create({ title: `Note ${i + 1}`, content: `# Note ${i + 1}\n\n${text(400, i)}` })
    for (const id of ids.slice(0, 1500)) await api.cards.review({ cardId: id, rating: 3 })
    // A pet, walking along the top bar (the reviews earned the coins).
    await api.profile.checkIn()
    await api.profile.buyEgg({ kind: 'basic' })
    for (const id of ids.slice(1500, 1540)) await api.cards.review({ cardId: id, rating: 3 })
    const st = (await api.profile.get()) as { pets: { id: string }[] }
    if (st.pets[0]) await api.profile.setPrefs({ activePet: st.pets[0].id })
  })
  // Start fresh, as after opening the app (the website keeps going: its library is saved a moment after changes).
  if (!URL_UNDER_TEST) {
    await win.reload()
    await win.waitForLoadState('domcontentloaded')
  }
  await win.waitForTimeout(3000)
  // Level-ups and a hatched pet, from all those reviews.
  for (let i = 0; i < 10 && (await win.locator('[data-modal]').count()); i++) {
    await win.keyboard.press('Escape')
    await win.waitForTimeout(500)
  }

  // Long tasks, from here on.
  await win.addInitScript(() => {})
  await win.evaluate(() => {
    const g = globalThis as unknown as { __long: number[] }
    g.__long = []
    new PerformanceObserver((l) => l.getEntries().forEach((e) => g.__long.push(e.duration))).observe({ type: 'longtask', buffered: false })
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
  // Slow calls to the app's main process (database, files), which the CPU throttling doesn't slow down.
  if (!URL_UNDER_TEST)
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { __slow: string[] }
    g.__slow = []
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    g.__slow.push(`(watching ${handlers?.size ?? 'no'} channels)`)
    for (const [channel, fn] of handlers ?? [])
      handlers!.set(channel, async (...a: unknown[]) => {
        const t = performance.now()
        try {
          return await fn(...a)
        } finally {
          const ms = performance.now() - t
          if (ms > 30) g.__slow.push(`${channel} ${Math.round(ms)} ms`)
        }
      })
  })

  const nav = (label: string) => async () => {
    await win.getByRole('navigation').getByRole('button', { name: label, exact: true }).first().click()
  }
  const h1 = (text: string | RegExp) => async () => {
    await expect(win.getByRole('heading', { level: 1 }).first()).toHaveText(text, { timeout: 60_000 })
  }

  await measure('Home', nav('Home'), async () => void (await win.getByText(/studied today/i).first().waitFor({ timeout: 60_000 })))
  console.log(`pet in the top bar: ${await win.locator('.pet-body').count()}`)
  if (!URL_UNDER_TEST) {
    await measure('Courses', nav('Courses'), h1('Courses'))
    await measure('Course (10 weeks)', async () => void (await win.getByText('Physics', { exact: true }).first().click()), h1('Physics'))
    await measure('Week', async () => void (await win.getByText('Week 1', { exact: true }).first().click()), async () => void (await win.getByText('Topic 1 of week 1').first().waitFor({ timeout: 60_000 })))
    await measure('Topic', async () => void (await win.getByText('Topic 1 of week 1').first().click()), async () => void (await win.getByText('Section 1 of topic 1').first().waitFor({ timeout: 60_000 })))
    await win.keyboard.press('Escape')
    await win.waitForTimeout(800)
  }
  await measure('Decks (30)', nav('Decks'), h1('Decks'))
  await measure('Deck (2000 cards)', async () => void (await win.getByText('Deck 01', { exact: true }).first().click()), h1('Deck 01'))
  await variants('Deck')
  await measure('Flashcards', async () => void (await win.getByRole('button', { name: /^Flashcards/ }).first().click()), async () => void (await win.getByRole('button', { name: 'Good', exact: true }).waitFor({ timeout: 60_000 })))
  // Ten ratings in a row, as fast as the app allows.
  {
    const t0 = Date.now()
    for (let i = 0; i < 10; i++) {
      await win.keyboard.press('3')
      await win.waitForTimeout(50)
    }
    await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    rows.push({ page: '10 ratings', openMs: Date.now() - t0, longTasks: 0, longestMs: 0, idleCpu: '', idleStyle: '', idleScript: '' })
  }
  await win.keyboard.press('Escape')
  await win.waitForTimeout(800)
  await measure('Notes (150)', nav('Notes'), async () => void (await win.getByText('Note 1', { exact: true }).first().waitFor({ timeout: 60_000 })))
  await variants('Notes')
  await measure('Settings', nav('Settings'), h1('Settings'))
  await measure('Profile', async () => void (await win.getByRole('button', { name: /profile/i }).first().click()), async () => void (await win.getByRole('button', { name: 'Pets', exact: true }).first().waitFor({ timeout: 60_000 })))

  report()
})

/** The page you're on again: with every animation paused, with the blur off, and with optimised performance, to see what each costs. */
async function variants(page: string) {
  console.log(
    `${page}: running animations:`,
    await win.evaluate(() => {
      const m = new Map<string, number>()
      for (const a of document.getAnimations()) {
        const t = (a.effect as KeyframeEffect)?.target as Element | null
        const k = `${(a as CSSAnimation).animationName ?? 'transition'} on ${t?.tagName.toLowerCase()}.${String(t?.getAttribute('class') ?? '').split(' ').slice(0, 2).join('.')}`
        m.set(k, (m.get(k) ?? 0) + 1)
      }
      return [...m.entries()].map(([k, n]) => `${n}× ${k}`).join('\n  ')
    })
  )
  await win.evaluate(() => {
    const st = document.createElement('style')
    st.id = 'perf-still'
    st.textContent = '*, *::before, *::after { animation-play-state: paused !important }'
    document.head.append(st)
  })
  await measure(`${page}, animations paused`, async () => {}, async () => {})
  await win.evaluate(() => {
    document.getElementById('perf-still')!.textContent = '*, *::before, *::after { backdrop-filter: none !important }'
  })
  await measure(`${page}, no blur`, async () => {}, async () => {})
  await win.evaluate(() => {
    document.getElementById('perf-still')!.remove()
    document.documentElement.classList.add('lite')
  })
  await measure(`${page}, optimised (CSS only)`, async () => {}, async () => {})
  await win.evaluate(() => document.documentElement.classList.remove('lite'))
  if (process.env.PERF_TRACE) {
    // What the browser does each frame while idle: a trace, totalled by event.
    const events: { name: string; dur?: number; ph: string }[] = []
    cdp.on('Tracing.dataCollected', (e) => void events.push(...(e.value as unknown as typeof events)))
    const done = new Promise<void>((r) => cdp.once('Tracing.tracingComplete', () => r()))
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking,blink,cc', transferMode: 'ReportEvents' })
    await win.waitForTimeout(2000)
    await cdp.send('Tracing.end')
    await done
    const by = new Map<string, number>()
    for (const e of events) if (e.ph === 'X' && e.dur) by.set(e.name, (by.get(e.name) ?? 0) + e.dur)
    const inv = new Map<string, number>()
    for (const e of events as unknown as { name: string; args?: { data?: Record<string, unknown> } }[])
      if (/Invalidation/.test(e.name)) {
        const d = e.args?.data ?? {}
        const k = `${e.name} ${d.reason ?? ''} ${d.nodeName ?? ''} ${(d.invalidationList as { classes?: string[] }[] | undefined)?.map((x) => JSON.stringify(x)).join(',') ?? ''}`.slice(0, 160)
        inv.set(k, (inv.get(k) ?? 0) + 1)
      }
    console.log(`${page}: invalidations\n${[...inv.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `${String(n).padStart(5)}  ${k}`).join('\n')}`)
    console.log(`${page}: idle trace (2 s)\n${[...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(6)} ms  ${k}`).join('\n')}`)
    const layers = await cdp.send('LayerTree.enable').then(() => new Promise<number>((r) => cdp.once('LayerTree.layerTreeDidChange', (e: { layers?: unknown[] }) => r(e.layers?.length ?? -1)))).catch(() => -1)
    console.log(`${page}: ${layers} composited layers`)
  }
  if (process.env.PERF_TRY) {
    await win.mouse.move(2, 2)
    await measure(`${page}, mouse in the corner`, async () => {}, async () => {})
  }
  if (process.env.PERF_TRY)
    for (const [label, css] of [
      ['blink paused', '.sprite-eye { animation: none !important }'],
      ['bob paused', '.pet-body { animation: none !important }'],
      ['rows skipped off screen', '[data-card] { content-visibility: auto; contain-intrinsic-size: auto 88px }'],
      ['sprite still, bob on', '.pet-body svg, .pet-body svg * { animation: none !important }'],
      ['pet hidden', '.pet-body { display: none !important }'],
      ['rows contained', '[data-card] { contain: layout paint style }'],
      ['pointer-events off on rows', '[data-card] { pointer-events: none }'],
      ['pet svg contained', '.pet-body svg { contain: strict }']
    ]) {
      await win.evaluate((c) => {
        const st = document.createElement('style')
        st.id = 'perf-try'
        st.textContent = c
        document.head.append(st)
      }, css)
      await measure(`${page}, ${label}`, async () => {}, async () => {})
      await win.evaluate(() => document.getElementById('perf-try')!.remove())
    }
}

function report() {
  console.log(`\nCPU slowed ${THROTTLE}x. open = click to drawn; long = tasks over 50 ms while opening; idle = share of the CPU the page uses doing nothing.\n`)
  console.table(rows)
}
