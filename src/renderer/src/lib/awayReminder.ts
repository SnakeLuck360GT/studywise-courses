import { useEffect, useRef } from 'react'
import { IS_MOBILE, IS_SITE } from './platform'
import { useStore } from './store'

// "Still studying?": leave the window (or the tab, on the website) in the middle
// of a set for a couple of minutes and a notification asks you to come back.
// Once per time away; coming back sooner cancels it. Turned off in Settings.
// The phone app has no notifications from the page (and stops it in the background).

export const AWAY_REMINDER_SETTING = 'study.awayReminder'
const AWAY_MS = 2 * 60_000

const canNotify = (): boolean => (!IS_MOBILE || IS_SITE) && typeof Notification !== 'undefined'
const away = (): boolean => document.visibilityState === 'hidden' || !document.hasFocus()

/**
 * While `active` (a set or session under way), remind you if you wander off.
 * `body` says what's waiting, e.g. "8 cards left in Biology".
 */
export function useAwayReminder(active: boolean, body: string): void {
  const on = useStore((s) => s.awayReminder)
  const text = useRef(body)
  text.current = body

  useEffect(() => {
    if (!active || !on || !canNotify()) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let shown: Notification | null = null

    // A browser asks first, and only when you've just clicked or pressed something.
    const ask = () => {
      if (Notification.permission === 'default') void Notification.requestPermission().catch(() => {})
    }
    if (IS_SITE && Notification.permission === 'default') {
      window.addEventListener('pointerdown', ask, { once: true, capture: true })
      window.addEventListener('keydown', ask, { once: true, capture: true })
    }

    const check = () => {
      if (!away()) {
        if (timer) clearTimeout(timer)
        timer = null
        shown?.close()
        shown = null
        return
      }
      if (timer || shown) return
      timer = setTimeout(() => {
        timer = null
        if (!away() || Notification.permission !== 'granted') return
        try {
          shown = new Notification('Still studying?', { body: text.current, tag: 'studywise-away', silent: false })
          shown.onclick = () => {
            window.focus()
            shown?.close()
          }
        } catch {
          // Some browsers only allow notifications from a service worker; nothing to do.
        }
      }, AWAY_MS)
    }
    check()
    window.addEventListener('blur', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      if (timer) clearTimeout(timer)
      shown?.close()
      window.removeEventListener('blur', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pointerdown', ask, { capture: true })
      window.removeEventListener('keydown', ask, { capture: true })
    }
  }, [active, on])
}
