import type { StudywiseApi } from '../main/ipc'
import type { JobInfo, ClaudeStatus, UsageLimits, LinkStatus, CloudStatus } from '../shared/types'
import type { UpdateStatus } from '../shared/update'
import type { CodeAddonId } from '../shared/codeAddons'
import type { MakeNudge, WeekRequest } from '../shared/market'
import type { ProfileGain } from '../shared/profile'

export type StudywiseEvent =
  | { type: 'ai:delta'; streamId: string; text: string }
  | { type: 'job'; job: JobInfo }
  | { type: 'job:delta'; jobId: string; text: string }
  | { type: 'menu'; action: string }
  /** Back or forward from the system: a mouse's side button on Windows, or a trackpad swipe on a Mac. */
  | { type: 'nav'; dir: 'back' | 'forward' }
  | { type: 'open-files'; paths: string[] }
  | { type: 'claude:status'; status: ClaudeStatus }
  | { type: 'fullscreen'; on: boolean }
  | { type: 'usage'; usage: UsageLimits }
  | { type: 'update'; status: UpdateStatus }
  /** A phone or linked computer synced; `received` rows changed here. */
  | { type: 'sync'; received: number }
  /** The link to another computer changed state (syncing, synced, can't reach it). */
  | { type: 'link'; status: LinkStatus }
  /** Cloud sync changed state (syncing, synced, can't reach the server). */
  | { type: 'cloud'; status: CloudStatus }
  /** Weeks you asked or voted for on the marketplace are done: offer to add them. */
  | { type: 'market:ready'; requests: WeekRequest[] }
  | { type: 'market:nudge'; nudge: MakeNudge }
  /** A code add-on is downloading (0–1). */
  | { type: 'code:install'; addon: CodeAddonId; fraction: number }
  /** You earned experience, coins, a level, a pet or an achievement. */
  | { type: 'profile'; gains: ProfileGain[] }

declare global {
  interface Window {
    studywise: StudywiseApi & {
      on: (cb: (ev: StudywiseEvent) => void) => () => void
      pathForFile: (file: File) => string
    }
  }
}

export {}
