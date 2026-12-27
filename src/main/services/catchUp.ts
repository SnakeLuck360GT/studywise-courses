// Work Studywise does by itself (updating added weeks, adding new tests,
// filling failed topics, sending tests up) waits until this device has the
// newest of your library. A device that's been away would otherwise do it to
// its old copy as it opens, before the first sync brings in what you did
// elsewhere.

interface CatchUp {
  /** Syncs unless it has just been done; false when it couldn't be. */
  first: () => Promise<boolean>
  /** Your devices share one library through your account. */
  shared: () => boolean
}

let how: CatchUp = { first: async () => true, shared: () => false }

export function setCatchUp(c: CatchUp): void {
  how = c
}

/** This device is up to date with your others (or has none to sync with). False: leave automatic work for next time. */
export const syncedFirst = (): Promise<boolean> => how.first().catch(() => false)

/** Your other devices get your own tests and worksheets by syncing, so they needn't come from the marketplace. */
export const librarySyncs = (): boolean => how.shared()
