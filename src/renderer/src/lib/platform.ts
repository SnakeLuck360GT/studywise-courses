import { SITE_PHONE_QUERY, type MobileApi } from '@shared/mobile'

declare global {
  interface Window {
    studywiseMobile?: MobileApi
  }
}

/** The phone app (Capacitor) rather than the desktop app (Electron). */
export const IS_MOBILE = typeof window !== 'undefined' && !!window.studywiseMobile
export const mobile = (): MobileApi => window.studywiseMobile!
/** The website (studywise.davidxie.dev): the phone app's insides in a browser, syncing through the cloud, with no AI. */
export const IS_SITE = IS_MOBILE && !!window.studywiseMobile?.site
/** The phone's layout (top bar, tab bar at the bottom): the phone app, and the website on a narrow screen. */
export const PHONE_UI = IS_MOBILE && (!IS_SITE || window.matchMedia(SITE_PHONE_QUERY).matches)
