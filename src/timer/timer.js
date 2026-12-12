// The study timer (see index.html). Focus, then a break, then focus again; a long
// break after every few focuses. The time left is worked out from when it'll end,
// so a hidden tab or a reload doesn't lose time. The sound is booked with the
// audio clock when it starts, so it rings on time even in a tab the browser has slowed.
;(() => {
  'use strict'

  const KEY_SETTINGS = 'studywise-timer:settings'
  const KEY_STATE = 'studywise-timer:state'
  const KEY_DAYS = 'studywise-timer:days'
  const DEFAULTS = {
    focus: 25,
    short: 5,
    long: 15,
    every: 4,
    autoBreak: true,
    autoFocus: false,
    goal: 120,
    sound: 'chime',
    volume: 0.6,
    notify: false,
    theme: 'system',
    title: true,
    awake: false,
    task: ''
  }
  const LIMITS = { focus: [1, 180], short: [1, 60], long: [1, 90], every: [1, 12], goal: [0, 720] }
  const NAMES = { focus: 'Focus', short: 'Short break', long: 'Long break' }
  const MODES = ['focus', 'short', 'long']

  const $ = (s) => document.querySelector(s)
  const $$ = (s) => [...document.querySelectorAll(s)]
  const load = (key) => {
    try {
      const v = JSON.parse(localStorage.getItem(key))
      return v && typeof v === 'object' ? v : {}
    } catch {
      return {}
    }
  }
  const store = (key, v) => {
    try {
      localStorage.setItem(key, JSON.stringify(v))
    } catch {}
  }
  const clamp = (n, [lo, hi]) => Math.min(hi, Math.max(lo, Math.round(n)))

  // Settings
  const S = { ...DEFAULTS, ...load(KEY_SETTINGS) }
  for (const k of Object.keys(LIMITS)) S[k] = clamp(Number(S[k]) || DEFAULTS[k], LIMITS[k])
  if (!['chime', 'bell', 'beep', 'off'].includes(S.sound)) S.sound = DEFAULTS.sound
  if (!['system', 'light', 'dark'].includes(S.theme)) S.theme = DEFAULTS.theme
  S.volume = Math.min(1, Math.max(0, Number(S.volume) || 0))
  const saveSettings = () => store(KEY_SETTINGS, S)
  const length = (mode) => S[mode] * 60000

  // Where the timer is: running ones have endsAt, paused ones have left.
  const T = { mode: 'focus', running: false, endsAt: 0, left: 0, startedAt: 0, done: 0, ...load(KEY_STATE) }
  if (!MODES.includes(T.mode)) T.mode = 'focus'
  if (!(T.left > 0) || T.left > length(T.mode)) T.left = length(T.mode)
  T.done = Math.max(0, Math.floor(Number(T.done) || 0))
  const saveState = () => store(KEY_STATE, T)
  const left = () => (T.running ? Math.max(0, T.endsAt - Date.now()) : T.left)

  // Today's focus time, kept for a couple of months.
  const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const days = load(KEY_DAYS)
  const today = () => (days[day()] ??= { ms: 0, n: 0 })
  const saveDays = () => {
    const keep = Object.keys(days).sort().slice(-60)
    for (const k of Object.keys(days)) if (!keep.includes(k)) delete days[k]
    store(KEY_DAYS, days)
  }
  /** Adds the focus time run since the last time this was called. */
  const credit = () => {
    if (!T.running || T.mode !== 'focus') return
    const until = Math.min(Date.now(), T.endsAt)
    if (until > T.startedAt) today().ms += until - T.startedAt
    T.startedAt = until
    saveDays()
  }

  // Sound: made here, no files.
  let audio = null
  let booked = []
  let bookedAt = 0
  const ctx = () => {
    if (!audio) {
      const A = window.AudioContext || window.webkitAudioContext
      if (!A) return null
      audio = new A()
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {})
    return audio
  }
  const tone = (c, at, freq, dur, gain, type = 'sine') => {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = type
    o.frequency.value = freq
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(gain, at + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    o.connect(g).connect(c.destination)
    o.start(at)
    o.stop(at + dur + 0.05)
    return g
  }
  /** Plays the sound in `delay` seconds; gives back what to cut to stop it. */
  const play = (kind, delay = 0) => {
    const c = ctx()
    if (!c || kind === 'off' || S.volume <= 0) return []
    const at = c.currentTime + Math.max(0, delay) + 0.03
    const v = S.volume * 0.35
    if (kind === 'chime')
      return [
        [659.25, 0],
        [783.99, 0.16],
        [1046.5, 0.32]
      ].map(([f, d]) => tone(c, at + d, f, 1.3, v))
    if (kind === 'bell') return [tone(c, at, 880, 2.6, v), tone(c, at, 1774, 1.5, v * 0.35), tone(c, at, 2643, 0.9, v * 0.15)]
    return [0, 0.28, 0.56].map((d) => tone(c, at + d, 988, 0.16, v * 0.5, 'square'))
  }
  const unbook = () => {
    for (const g of booked) g.disconnect()
    booked = []
  }
  const book = () => {
    unbook()
    if (!T.running || !audio || audio.state !== 'running') return
    booked = play(S.sound, left() / 1000)
    bookedAt = T.endsAt
  }

  // Keeping the screen on
  let lock = null
  const wake = async () => {
    if (!S.awake || !T.running || lock || !('wakeLock' in navigator) || document.hidden) return
    try {
      lock = await navigator.wakeLock.request('screen')
      lock.addEventListener('release', () => (lock = null))
    } catch {}
  }
  const sleep = () => {
    lock?.release().catch(() => {})
    lock = null
  }

  // What the buttons do
  const start = () => {
    if (T.running) return
    ctx()
    T.running = true
    T.startedAt = Date.now()
    T.endsAt = T.startedAt + T.left
    saveState()
    book()
    wake()
    render()
  }
  const pause = () => {
    if (!T.running) return
    credit()
    T.left = left()
    T.running = false
    unbook()
    sleep()
    saveState()
    render()
  }
  const toggle = () => (T.running ? pause() : start())
  const switchTo = (mode, run = false) => {
    credit()
    unbook()
    T.mode = mode
    T.running = false
    T.left = length(mode)
    if (run) start()
    else {
      sleep()
      saveState()
      render()
    }
  }
  const reset = () => switchTo(T.mode)
  const breakNext = (done) => (done > 0 && done % S.every === 0 ? 'long' : 'short')
  const skip = () => switchTo(T.mode === 'focus' ? breakNext(T.done + 1) : 'focus')

  const finish = (late) => {
    // With the timer open in two tabs, the first to notice ends it; the other follows.
    const saved = load(KEY_STATE)
    if (saved.endsAt !== undefined && (saved.running !== true || saved.endsAt !== T.endsAt)) {
      unbook()
      Object.assign(T, saved)
      shown = {}
      return
    }
    const was = T.mode
    credit()
    if (was === 'focus') {
      T.done++
      today().n++
      saveDays()
    }
    if (!late) {
      // Booked sounds ring by themselves; otherwise ring now.
      if (!(booked.length && Math.abs(bookedAt - T.endsAt) < 1000)) play(S.sound)
      booked = []
      tell(was)
    }
    const next = was === 'focus' ? breakNext(T.done) : 'focus'
    switchTo(next, !late && (next === 'focus' ? S.autoFocus : S.autoBreak))
  }

  const tell = (was) => {
    if (!S.notify || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return
    const body = was === 'focus' ? `Time for a ${S[breakNext(T.done)]}-minute break.` : 'Back to it.'
    try {
      new Notification(was === 'focus' ? 'Focus done' : 'Break’s over', { body, icon: '/icon-192.png', tag: 'studywise-timer' })
    } catch {}
  }

  // Drawing
  const el = {
    time: $('#time'),
    progress: $('#progress'),
    dots: $('#dots'),
    go: $('#go-label'),
    today: $('#today'),
    goal: $('#goal'),
    bar: $('#goal-bar'),
    task: $('#task'),
    meta: document.querySelector('meta[name="theme-color"]')
  }
  const RING = 2 * Math.PI * 46
  el.progress.style.strokeDasharray = `${RING}`
  const clock = (ms) => {
    const s = Math.ceil(ms / 1000)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const ss = String(s % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
  }
  const span = (ms) => {
    const m = Math.floor(ms / 60000)
    if (m < 60) return `${m}m`
    return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`
  }
  let shown = {}
  const set = (key, value, fn) => {
    if (shown[key] === value) return
    shown[key] = value
    fn(value)
  }

  function render() {
    const ms = left()
    const text = clock(ms)
    set('time', text, (v) => (el.time.textContent = v))
    set('ring', Math.round((1 - ms / length(T.mode)) * 1000), (v) => (el.progress.style.strokeDashoffset = `${(RING * v) / 1000}`))
    set('mode', T.mode, (v) => {
      document.body.dataset.mode = v
      for (const b of $$('.main .seg button')) b.setAttribute('aria-selected', String(b.dataset.mode === v))
    })
    set('running', T.running, (v) => document.body.classList.toggle('running', v))
    set('go', T.running ? 'Pause' : ms < length(T.mode) ? 'Carry on' : 'Start', (v) => (el.go.textContent = v))

    const lit = T.mode === 'long' ? S.every : T.done % S.every
    set('dots', `${lit}/${S.every}/${T.mode}`, () => {
      el.dots.replaceChildren(
        ...Array.from({ length: S.every }, (_, i) => {
          const d = document.createElement('i')
          if (i < lit) d.className = 'on'
          return d
        })
      )
      el.dots.setAttribute('aria-label', `${lit} of ${S.every} focuses before a long break`)
    })

    const t = today()
    const run = T.running && T.mode === 'focus' ? Math.max(0, Math.min(Date.now(), T.endsAt) - T.startedAt) : 0
    const total = t.ms + run
    const line = !total && !t.n ? 'Nothing yet today' : `Today ${span(total)}${S.goal ? ` of ${span(S.goal * 60000)}` : ''}${t.n ? ` · ${t.n} ${t.n === 1 ? 'focus' : 'focuses'}` : ''}`
    set('today', line, (v) => (el.today.textContent = v))
    set('goalOn', !!S.goal, (v) => (el.goal.hidden = !v))
    set('goalPct', S.goal ? Math.min(100, Math.round((total / (S.goal * 60000)) * 100)) : 0, (v) => (el.bar.style.width = `${v}%`))

    const what = S.task.trim() || NAMES[T.mode]
    set('title', S.title ? `${text} · ${what}` : 'Study timer · Studywise', (v) => (document.title = v))
  }

  function tick() {
    if (T.running && left() <= 0) finish(false)
    render()
  }

  // Theme
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const theme = () => {
    const on = S.theme === 'dark' || (S.theme === 'system' && dark.matches)
    document.documentElement.classList.toggle('dark', on)
    el.meta.content = on ? '#0b0e14' : '#f8f9fb'
  }
  dark.addEventListener?.('change', theme)

  // Settings
  const dialog = $('#settings')
  const fill = () => {
    for (const i of $$('#settings [data-key]')) {
      const k = i.dataset.key
      if (i.type === 'checkbox') i.checked = !!S[k]
      else i.value = String(S[k])
    }
    for (const g of $$('#settings [data-set]')) for (const b of g.querySelectorAll('button')) b.setAttribute('aria-selected', String(S[g.dataset.set] === b.dataset.value))
  }
  const changed = (k) => {
    shown = {}
    saveSettings()
    if (k === 'sound' || k === 'volume') book()
    if (k === 'theme') theme()
    if (k === 'awake') S.awake ? wake() : sleep()
    render()
  }
  for (const i of $$('#settings [data-key]')) {
    const k = i.dataset.key
    const apply = (final) => {
      if (i.type === 'checkbox') S[k] = i.checked
      else if (k === 'volume') S[k] = Number(i.value)
      else {
        if (i.value === '' && !final) return
        const fresh = !T.running && T.left === length(T.mode)
        S[k] = clamp(Number(i.value) || LIMITS[k][0], LIMITS[k])
        if (final) i.value = String(S[k])
        // A timer that hasn't started yet takes the new length; one under way keeps going.
        if (fresh) T.left = length(T.mode)
        else if (!T.running && T.left > length(T.mode)) T.left = length(T.mode)
        saveState()
      }
      changed(k)
    }
    i.addEventListener('input', () => apply(false))
    i.addEventListener('change', () => apply(true))
  }
  $('#settings [data-key="notify"]').addEventListener('change', async (e) => {
    if (!e.target.checked) return
    if (!('Notification' in window)) {
      e.target.checked = S.notify = false
      saveSettings()
      return alert('This browser can’t show notifications.')
    }
    if (Notification.permission !== 'granted') {
      const p = await Notification.requestPermission().catch(() => 'denied')
      if (p !== 'granted') {
        e.target.checked = S.notify = false
        saveSettings()
        alert('Notifications are blocked for this site. You can allow them in the browser’s site settings.')
      }
    }
  })
  if (!('wakeLock' in navigator)) $('#awake-row').hidden = true
  for (const g of $$('#settings [data-set]'))
    g.addEventListener('click', (e) => {
      const b = e.target.closest('button')
      if (!b) return
      S[g.dataset.set] = b.dataset.value
      fill()
      changed(g.dataset.set)
      if (g.dataset.set === 'sound') play(S.sound)
    })
  $('#test-sound').addEventListener('click', () => play(S.sound === 'off' ? 'chime' : S.sound))
  $('#clear-today').addEventListener('click', () => {
    if (!confirm('Clear the time you’ve studied today?')) return
    days[day()] = { ms: 0, n: 0 }
    if (T.running) T.startedAt = Date.now()
    saveDays()
    saveState()
    render()
  })
  $('#defaults').addEventListener('click', () => {
    const fresh = !T.running && T.left === length(T.mode)
    Object.assign(S, { ...DEFAULTS, task: S.task })
    if (fresh || (!T.running && T.left > length(T.mode))) T.left = length(T.mode)
    saveSettings()
    saveState()
    fill()
    theme()
    book()
    shown = {}
    render()
  })
  const openSettings = () => {
    fill()
    dialog.showModal()
  }
  $('#open-settings').addEventListener('click', openSettings)
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })

  // The page
  for (const b of $$('.main .seg button')) b.addEventListener('click', () => b.dataset.mode !== T.mode && switchTo(b.dataset.mode))
  $('#go').addEventListener('click', toggle)
  $('#reset').addEventListener('click', reset)
  $('#skip').addEventListener('click', skip)
  el.task.value = S.task
  el.task.addEventListener('input', () => {
    S.task = el.task.value
    saveSettings()
    render()
  })
  el.task.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') el.task.blur()
  })
  const fs = $('#fullscreen')
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})
  if (!document.documentElement.requestFullscreen) fs.hidden = true
  fs.addEventListener('click', full)

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || dialog.open) return
    if (e.target.closest?.('input, textarea, select')) return
    const k = e.key.toLowerCase()
    if (k === ' ') {
      if (e.target.closest?.('button')) return
      e.preventDefault()
      toggle()
    } else if (k === 'r') reset()
    else if (k === 's') skip()
    else if (k === 'f') full()
    else if (k === ',') openSettings()
    else if (['1', '2', '3'].includes(k)) {
      const m = MODES[Number(k) - 1]
      if (m !== T.mode) switchTo(m)
    } else return
    e.preventDefault()
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      wake()
      tick()
    }
  })
  // Another tab with the timer open: follow its changes.
  addEventListener('storage', (e) => {
    if (e.key === KEY_STATE) {
      unbook()
      Object.assign(T, load(KEY_STATE))
      shown = {}
      render()
    } else if (e.key === KEY_SETTINGS) {
      Object.assign(S, load(KEY_SETTINGS))
      el.task.value = S.task
      theme()
      shown = {}
      render()
    } else if (e.key === KEY_DAYS) {
      Object.assign(days, load(KEY_DAYS))
      render()
    }
  })

  // Back after a while: a timer that ran out while the page was shut ends quietly.
  if (T.running && left() <= 0) finish(Date.now() - T.endsAt > 60000)
  theme()
  render()
  setInterval(tick, 250)
})()
