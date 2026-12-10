import type { RunRequest, RunResult } from '@shared/codeAddons'

/** Runs code on this device, when it can (set by the desktop app; the phone never writes walkthroughs or tests). */
export type CodeRunner = { can: (language: string) => boolean; run: (r: RunRequest) => Promise<RunResult> }
let runner: CodeRunner | null = null
/** What runs code on this computer, when the app has set it up (null on the phone and in tests). */
export const codeRunner = (): CodeRunner | null => runner
export const setCodeRunner = (r: CodeRunner | null): void => {
  runner = r
}
