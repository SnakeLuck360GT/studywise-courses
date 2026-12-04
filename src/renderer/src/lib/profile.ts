// The profile as the page sees it: kept fresh after anything you earn, plus
// the celebrations (a new level, a pet hatching) waiting to be shown.

import { create } from 'zustand'
import { ACHIEVEMENTS, PET_ASLEEP_SETTING, type ProfileGain, type ProfilePrefs, type ProfileState } from '@shared/profile'
import { api, errorText } from './api'
import { toast, useStore } from './store'

interface ProfileStore {
  state: ProfileState | null
  /** Your marketplace name (null: not connected). */
  name: string | null
  /** Level-ups and hatched pets to celebrate, oldest first. */
  queue: ProfileGain[]
  /** This device's pet is asleep. */
  asleep: boolean
  /** On a study page but at a break (a flashcard set finished), so celebrations can show. */
  studyPause: boolean
  set: (s: ProfileState) => void
}

export const useProfile = create<ProfileStore>((set) => ({
  state: null,
  name: null,
  queue: [],
  asleep: false,
  studyPause: false,
  set: (state) => set({ state })
}))

export async function refreshProfile(): Promise<ProfileState | null> {
  try {
    const s = await api.profile.get()
    // The name saved with your prefs is the newest (it's updated whenever the marketplace is asked).
    useProfile.setState({ state: s, name: s.prefs.marketName ?? useProfile.getState().name })
    return s
  } catch {
    return null
  }
}

/** On launch: today's login, your profile, and your name from the marketplace. */
export async function startProfile(): Promise<void> {
  const settings = await api.settings.all().catch(() => ({}) as Record<string, unknown>)
  useProfile.setState({ asleep: settings[PET_ASLEEP_SETTING] === true })
  try {
    const r = await api.profile.checkIn()
    if (r.caughtUp && (r.caughtUp.xp || r.caughtUp.coins))
      toast(`Welcome to your profile! The topics you’d already finished earned you ${r.caughtUp.xp} XP and ${r.caughtUp.coins} coins.`, 'good', {
        label: 'See it',
        run: () => useStore.getState().go({ name: 'profile' })
      })
  } catch {
    /* an older computer, for the phone: no profile there yet */
  }
  await refreshProfile()
  api.profile
    .whoami()
    .then((name) => useProfile.setState({ name }))
    .catch(() => {})
}

/** Saves a change to your prefs (from the profile page or Settings) and shows the new state, or why not. */
export async function savePrefs(patch: Partial<Omit<ProfilePrefs, 'marketName'>>): Promise<boolean> {
  try {
    useProfile.getState().set(await api.profile.setPrefs(patch))
    return true
  } catch (e) {
    toast(errorText(e), 'bad')
    return false
  }
}

export function setPetAsleep(asleep: boolean): void {
  useProfile.setState({ asleep })
  void api.settings.set({ key: PET_ASLEEP_SETTING, value: asleep })
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Toasts held until the level-up and hatch popups have all been seen. */
const afterCelebrations: (() => void)[] = []
export function flushAfterCelebrations(): void {
  for (const fn of afterCelebrations.splice(0)) fn()
}

/** Pages where you're in the middle of studying: a level-up or a hatch waits until you finish or leave. */
const STUDY_PAGES = new Set(['flashcards', 'learn', 'topic', 'weektest', 'coursetest', 'cram', 'walkthrough'])
export const studyingNow = (route: { name: string }, pause: boolean) => STUDY_PAGES.has(route.name) && !pause

/** Something was earned (from the main process): say so, and refresh. */
export function onProfileGains(gains: ProfileGain[]): void {
  void refreshProfile()
  // Several levels at once are one celebration (of the highest, with every level's coins and unlocks).
  const levels = gains.filter((g) => g.kind === 'level')
  const celebrate = [
    ...(levels.length
      ? [{ ...levels[levels.length - 1], coins: levels.reduce((n, g) => n + g.coins, 0), fromLevel: Math.min(...levels.map((g) => g.level ?? 2)), level: Math.max(...levels.map((g) => g.level ?? 2)) }]
      : []),
    ...gains.filter((g) => g.kind === 'hatch')
  ]
  if (celebrate.length) useProfile.setState((s) => ({ queue: [...s.queue, ...celebrate] }))
  if (celebrate.some((g) => g.kind === 'hatch') && studyingNow(useStore.getState().route, useProfile.getState().studyPause))
    toast('🥚 Your egg is ready to hatch! It’ll hatch when you finish this set.', 'good')
  const earned = gains.filter((x) => x.kind === 'achievement')
  const seeThem = { label: 'See them', run: () => useStore.getState().go({ name: 'profile', tab: 'achievements' }) }
  const announce = () => {
    if (earned.length > 2) toast(`🏅 ${earned.length} achievements: ${earned.map((g) => g.label).join(', ')} · +${plural(earned.reduce((n, g) => n + g.coins, 0), 'coin')}`, 'good', seeThem)
    else
      for (const g of earned) {
        const a = ACHIEVEMENTS.find((x) => x.id === g.achievement)
        toast(`${a?.emoji ?? '🏅'} Achievement: ${g.label}${g.coins ? ` · +${g.coins} coins` : ''}`, 'good')
      }
  }
  // A hatch's achievements ("Rare find") would give away what's in the egg: they wait until it's been opened.
  if (earned.length && celebrate.some((g) => g.kind === 'hatch')) afterCelebrations.push(announce)
  else announce()
  // Everything else in one toast: what it was for, and what it came to.
  const rest = gains.filter((g) => g.kind !== 'achievement' && g.kind !== 'level' && g.kind !== 'hatch' && g.kind !== 'buy')
  if (!rest.length) return
  const xp = rest.reduce((n, g) => n + g.xp, 0)
  const coins = rest.reduce((n, g) => n + g.coins, 0)
  const bits = [xp && `+${xp} XP`, coins && `+${plural(coins, 'coin')}`].filter(Boolean).join(' · ')
  if (!bits) return
  toast(`${rest[0].label}${rest.length > 1 ? ` and ${rest.length - 1} more` : ''} · ${bits}`, 'good')
}
