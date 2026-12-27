// Handing in from a phone or iPad: the computer shows a QR code, which opens a
// plain upload page (no app, no account, nothing synced). What's sent there
// comes to the computer, is deleted from the server straight away, marked, and
// then deleted here too. A link nobody uses is gone after a day.
//
// Handing in on the computer itself works the same way from there on.

export type HandInKind = 'handout' | 'worksheet'

/** What's being handed in. id: the topic (a handout) or the worksheet. block: one question of a handout; null for all of it. */
export interface HandInFor {
  kind: HandInKind
  id: string
  block: number | null
}

/** Something handed in that isn't marked yet. */
export interface HandInWaiting {
  id: string
  block: number | null
  pages: number
  error: string | null
  created_at: string
}

export interface HandInState {
  /** The upload page, while there's one open. */
  link: string | null
  /** Why the link isn't working right now (offline, say). */
  problem: string | null
  waiting: HandInWaiting[]
}

/** Where uploads go when no marketplace is set up. */
export const DROPS_URL = 'https://courses.davidxie.dev'
/** A question's code on a printed handout: it lasts, and opens a new upload each time it's used. */
export const printLink = (base: string, id: string, block: number) => `${base}/send#p${id}.${block}`
export const dropLink = (base: string, id: string) => `${base}/send#${id}`
