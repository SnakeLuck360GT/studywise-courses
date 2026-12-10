// Builds the phone app (src/mobile) into out/mobile, which Capacitor wraps as
// the Android app. With STUDYWISE_SITE=1 it builds the website instead
// (out/web, served at studywise.davidxie.dev): the same app in a browser,
// syncing through the cloud, with no AI. The desktop's main-process code (repo, course progress,
// learning) runs in the page on sql.js; the pieces that need Node or Electron
// are swapped for phone versions here.

import { resolve, dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { coderunFrameHtml } from './src/mobile/coderunFrame'

const r = (p: string) => resolve(__dirname, p)
const pkg = JSON.parse(readFileSync(r('package.json'), 'utf8')) as { version: string }
const SITE = process.env.STUDYWISE_SITE === '1'

/** Desktop modules replaced by phone versions, by file. */
const SWAPS: Record<string, string> = {
  [r('src/main/db/index.ts')]: r('src/mobile/db.ts'),
  // No Claude Code on a phone; the rest of src/main/ai runs there, for Ollama (see src/mobile/phoneAi.ts).
  [r('src/main/ai/cli.ts')]: r('src/mobile/shims/cli.ts'),
  [r('src/main/paths.ts')]: r('src/mobile/shims/paths.ts'),
  [r('src/main/files.ts')]: r('src/mobile/shims/files.ts')
}

function swapDesktopModules(): Plugin {
  return {
    name: 'studywise-mobile-swaps',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null
      const base = resolve(dirname(importer.split('?')[0]), source)
      // Forward slashes, like every other module id: otherwise the bundle gets a second copy of the module.
      for (const cand of [base, `${base}.ts`, resolve(base, 'index.ts')]) if (SWAPS[cand]) return normalizePath(SWAPS[cand])
      return null
    }
  }
}

/** The study timer (src/timer) as one file: its style, script and the Inter font put inside the page. */
function timerPage(): string {
  const font = readFileSync(r('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).toString('base64')
  const css = readFileSync(r('src/timer/timer.css'), 'utf8').replace('__INTER__', `data:font/woff2;base64,${font}`)
  const js = readFileSync(r('src/timer/timer.js'), 'utf8')
  return readFileSync(r('src/timer/index.html'), 'utf8')
    .replace('/*__CSS__*/', () => css)
    .replace('/*__JS__*/', () => js)
}

/**
 * The website as an app you can put on your home screen: the manifest and icons
 * (src/mobile/pwa, copied as they are), the tags for them, and the service worker
 * (src/mobile/sw.js) told this build's files, so it can open with no connection.
 */
function siteApp(): Plugin {
  return {
    name: 'studywise-site-app',
    transformIndexHtml: (html) =>
      html.replace(
        '<link rel="icon" href="data:," />',
        [
          '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />',
          '<link rel="manifest" href="/manifest.json" />',
          '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
          '<meta name="mobile-web-app-capable" content="yes" />',
          '<meta name="apple-mobile-web-app-capable" content="yes" />',
          '<meta name="apple-mobile-web-app-title" content="Studywise" />',
          '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
          '<meta name="application-name" content="Studywise" />',
          '<meta name="description" content="Your courses, flashcards and notes from the Studywise app, on any device." />'
        ].join('\n    ')
      ),
    generateBundle(_, bundle) {
      // The code add-ons' frame, as a file with its own policy (see src/mobile/coderunFrame.ts).
      const coderun = coderunFrameHtml(readFileSync(r('resources/coderun/host.js'), 'utf8'))
      this.emitFile({ type: 'asset', fileName: 'coderun.html', source: coderun })
      // The study timer at /timer: a page of its own, as one file (see src/timer).
      this.emitFile({ type: 'asset', fileName: 'timer.html', source: timerPage() })
      const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort().map((f) => `/${f}`)
      const build = createHash('sha256').update(files.join('\n')).update(coderun).digest('hex').slice(0, 12)
      const source = readFileSync(r('src/mobile/sw.js'), 'utf8').replace('__BUILD__', build).replace('__FILES__', JSON.stringify(files))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    }
  }
}

export default defineConfig({
  root: r('src/mobile'),
  base: SITE ? '/' : './',
  // The website's manifest and icons; the phone app has its own.
  publicDir: SITE ? r('src/mobile/pwa') : false,
  plugins: [swapDesktopModules(), react(), tailwindcss(), ...(SITE ? [siteApp()] : [])],
  // Desktop code checks process.env (AI_MOCK, OLLAMA_API_KEY); there's no process on a phone.
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __SITE__: JSON.stringify(SITE), 'process.env': '{}' },
  resolve: {
    alias: [
      { find: '@shared', replacement: r('src/shared') },
      { find: '@renderer', replacement: r('src/renderer/src') },
      { find: /^(node:)?crypto$/, replacement: r('src/mobile/shims/node-crypto.ts') },
      { find: /^(node:)?fs$/, replacement: r('src/mobile/shims/node-fs.ts') },
      { find: /^(node:)?os$/, replacement: r('src/mobile/shims/node-os.ts') },
      { find: /^(node:)?path$/, replacement: r('src/mobile/shims/node-path.ts') },
      { find: /^electron$/, replacement: r('src/mobile/shims/electron.ts') },
      { find: /^pdf-parse$/, replacement: r('src/mobile/shims/pdf-parse.ts') }
    ]
  },
  build: {
    outDir: r(SITE ? 'out/web' : 'out/mobile'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 4000
  },
  // web:dev talks to the real server for signing in and syncing, as if served from it.
  server: { port: 5199, strictPort: true, ...(SITE ? { proxy: { '/api': { target: 'https://courses.davidxie.dev', changeOrigin: true } } } : {}) },
  preview: { port: 5198, strictPort: true, ...(SITE ? { proxy: { '/api': { target: 'https://courses.davidxie.dev', changeOrigin: true } } } : {}) }
})
