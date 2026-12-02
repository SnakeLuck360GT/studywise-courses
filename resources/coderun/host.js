// Runs in the locked page: starts a fresh worker for each run and stops it
// when it takes too long. The app calls __run(); code in the worker can only
// answer back with a message, which is all this reads.
window.__run = (source, addon, request, bytes, limits) =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    // A plain worker: one made of modules can't start in the phone's locked frame.
    const w = new Worker(url)
    const start = performance.now()
    let timer
    const finish = (r) => {
      clearTimeout(timer)
      w.terminate()
      URL.revokeObjectURL(url)
      const text = (v) => (typeof v === 'string' ? v.slice(0, limits.outputChars + 200) : '')
      resolve(JSON.parse(JSON.stringify({ ok: r.ok === true, output: text(r.output), error: r.error == null ? null : text(String(r.error)), timedOut: r.timedOut === true, tables: r.tables, state: typeof r.state === 'string' ? r.state.slice(0, 2000000) : undefined, warnings: text(r.warnings), ms: Number(r.ms) || Math.round(performance.now() - start) })))
    }
    const wait = (ms, why) => {
      clearTimeout(timer)
      timer = setTimeout(() => finish({ ok: false, output: '', error: why, timedOut: true }), ms)
    }
    wait(limits.loadMs, 'It took too long to get ready.')
    let ready = false
    w.onmessage = (e) => {
      if (e.data?.type === 'ready' && !ready) {
        ready = true
        wait(limits.runMs, `Stopped: it was still running after ${limits.runMs / 1000} seconds. Is there a loop that never ends?`)
      } else if (e.data?.type === 'done') finish(e.data.result ?? {})
    }
    w.onerror = (e) => finish({ ok: false, output: '', error: e.message || 'The code couldn’t be run.' })
    w.postMessage({ addon, request, bytes, limit: limits.outputChars })
  })
