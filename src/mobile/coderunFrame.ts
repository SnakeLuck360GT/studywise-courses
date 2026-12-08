// The locked frame code add-ons run in: the host script, and a policy with no
// network. The phone app writes it into the frame directly (srcdoc). The website
// serves it as /coderun.html instead, because a frame written in directly takes
// the page's own policy, which doesn't allow its script; deploy/studywise-web.caddy
// gives that file this same policy.

export const CODERUN_CSP = "default-src 'none'; script-src 'unsafe-inline' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"
const LISTEN = `addEventListener('message', async (e) => { if (e.source !== parent) return; const m = e.data; parent.postMessage({ run: m.run, result: await window.__run(m.source, m.addon, m.request, m.bytes, m.limits) }, '*') }); parent.postMessage({ ready: true }, '*')`

export const coderunFrameHtml = (hostSource: string) => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CODERUN_CSP}"><script>${hostSource}\n${LISTEN}</script>`
