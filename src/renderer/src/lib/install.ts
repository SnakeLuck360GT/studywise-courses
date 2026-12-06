import { create } from 'zustand'

// The website on your home screen (or in your dock), opening like an app: no
// browser bars, its own icon and window. Chrome, Edge and Android hand us a
// prompt to show; on an iPhone or iPad, and Safari on a Mac, it's a menu item,
// so we say where it is. Once it's opened from the home screen, none of this shows.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** How this browser adds the site: its own prompt, or a menu we can only point to. */
export type InstallWay = 'prompt' | 'ios' | 'mac-safari' | 'android-menu' | null

const useInstall = create<{ prompt: InstallPromptEvent | null; installed: boolean }>(() => ({ prompt: null, installed: false }))

export const runningAsApp = (): boolean =>
  matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

const ua = navigator.userAgent
const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isAndroid = /Android/.test(ua)
const isMacSafari = !isIOS && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua)

/** Called once at start-up on the website: the browser's prompt comes early, before the app has loaded. */
export function startInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    useInstall.setState({ prompt: e as InstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null, installed: true }))
  // The bar at the top (Android, desktop windows) in the app's own background colour, light or dark.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) {
    const paint = () => {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
      if (bg && meta.content !== bg) meta.content = bg
    }
    new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    addEventListener('load', paint)
  }
}

/** Keep the app's files for opening with no connection (production website only). */
export function startOffline(): void {
  if (!('serviceWorker' in navigator)) return
  addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        // What loaded before the worker was looking after this page, from the browser's cache.
        const urls = performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter((u) => u.startsWith(`${location.origin}/assets/`))
        reg.active?.postMessage({ type: 'keep', urls })
      })
      .catch(() => {})
  })
}

/** How to add it here, or null if it can't be, or it already has been. */
export function useInstallWay(): InstallWay {
  const { prompt, installed } = useInstall()
  if (installed || runningAsApp()) return null
  if (prompt) return 'prompt'
  if (isIOS) return 'ios'
  if (isMacSafari) return 'mac-safari'
  if (isAndroid) return 'android-menu'
  return null
}

/** Show the browser's own "Install" prompt. True if it was added. */
export async function promptInstall(): Promise<boolean> {
  const p = useInstall.getState().prompt
  if (!p) return false
  await p.prompt()
  const { outcome } = await p.userChoice
  // A prompt can only be shown once.
  useInstall.setState({ prompt: null, installed: outcome === 'accepted' })
  return outcome === 'accepted'
}

/** Phone and tablet browsers put it on the home screen; computers, in the dock or app list. */
export const onAPhone = isIOS || isAndroid
