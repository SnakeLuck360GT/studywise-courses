// The phone app's entry: open the local library, install window.studywise,
// then start the same React app the desktop uses.

import './mobile.css'
import { initMobileDb } from './db'
import { installBackend, startUpdates } from './backend'
import { startAutoSync } from './phoneSync'
import { persistStorage } from './idb'
import { setupNative } from './native'
import { openLink } from './links'
import { SITE_PHONE_QUERY } from '@shared/mobile'
import { startInstall, startOffline } from '../renderer/src/lib/install'

async function boot() {
  // The website on a wide screen looks like the desktop app; on a narrow one, like the phone app.
  const phoneLayout = !__SITE__ || matchMedia(SITE_PHONE_QUERY).matches
  document.documentElement.classList.toggle('is-mobile', phoneLayout)
  document.documentElement.classList.add('is-win')
  if (__SITE__) {
    document.documentElement.classList.add('is-site')
    // Add to home screen, and opening with no connection (not in web:dev, where files change).
    startInstall()
    if (import.meta.env.PROD) startOffline()
  }
  persistStorage()
  await initMobileDb()
  installBackend()
  setupNative()
  startAutoSync()
  if (!__SITE__) startUpdates()
  // The app reads window.studywise when its modules load, so import it now.
  const [{ StrictMode, createElement }, { createRoot }, { App }] = await Promise.all([import('react'), import('react-dom/client'), import('../renderer/src/App')])
  // Opened from a worksheet's QR code or link: straight to it, and a clean address after.
  if (__SITE__ && (await openLink(location.href))) history.replaceState(null, '', location.pathname)
  createRoot(document.getElementById('root')!).render(createElement(StrictMode, null, createElement(App)))
}

boot().catch((e) => {
  document.body.innerHTML = `<pre style="padding:24px;white-space:pre-wrap;font:14px system-ui">Studywise couldn’t start:\n${(e as Error)?.stack ?? e}</pre>`
})
