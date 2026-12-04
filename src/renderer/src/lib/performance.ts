// Optimised performance (Settings → General), for slow computers and phones.
// Off by default: everything in it changes how the app looks or behaves, so it
// only happens when you choose it (or choose Automatic, which turns it on for
// weak hardware). Kept per device, like all settings.
//
// On, it turns off the frosted blur behind the bars and everything that
// animates on its own forever (the pet's blinking and flapping, animated
// banners and name styles, the melting blobs under the top bar's links), which
// keep a slow device repainting even when you do nothing (styles.css, .lite),
// and long decks draw their cards as you scroll instead of all at once.
//
// Speed-ups that change nothing you can see are on for everyone, not here.

import { useStore } from './store'

export type PerformanceMode = 'off' | 'on' | 'auto'
export const PERFORMANCE_SETTING = 'ui.performance'
/** Whether your pet walks along the top bar (on this device). */
export const PET_IN_BAR_SETTING = 'pet.inBar'

export const isPerformanceMode = (v: unknown): v is PerformanceMode => v === 'off' || v === 'on' || v === 'auto'

/** A device that will struggle: four cores or fewer, 4 GB of memory or less, or set to reduce motion. */
export function lowEndDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number }
  return (navigator.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory ?? 8) <= 4 || matchMedia('(prefers-reduced-motion: reduce)').matches
}

export const performanceOn = (mode: PerformanceMode): boolean => mode === 'on' || (mode === 'auto' && lowEndDevice())

export function applyPerformance(mode: PerformanceMode): void {
  const on = performanceOn(mode)
  document.documentElement.classList.toggle('lite', on)
  useStore.setState({ lite: on })
}
