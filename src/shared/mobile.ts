// What the phone app adds to the page (window.studywiseMobile), next to the
// usual window.studywise API. Absent in the desktop app.

/** What the phone's file chooser takes for each kind of file (the same as the computer's). */
export const PHONE_FILE_EXT = {
  sources: ['.pdf', '.docx', '.pptx', '.txt', '.md', '.markdown'],
  course: ['.pdf', '.docx', '.pptx', '.txt', '.md', '.markdown', '.vtt', '.srt', '.html', '.htm', '.rtf', '.csv', '.png', '.jpg', '.jpeg', '.webp', '.gif'],
  cards: ['.txt', '.xlsx', '.csv', '.json', '.apkg', '.colpkg'],
  notes: ['.md', '.markdown', '.txt', '.zip', '.pdf'],
  week: ['.studyweek']
} as const satisfies Record<string, readonly string[]>
export type PhoneFileKind = keyof typeof PHONE_FILE_EXT
/** A file bigger than this doesn't fit in one request to the computer. */
export const PHONE_FILE_MAX = 45 * 1024 * 1024

export interface PhoneSyncStatus {
  paired: boolean
  desktopName: string | null
  /** host:port of the computer. */
  address: string | null
  lastSync: string | null
  state: 'idle' | 'syncing' | 'error'
  /** Whether the computer answered the last time we tried. */
  online: boolean
  error: string | null
  /** Local changes not sent yet. */
  pending: number
  /** Syncing through the cloud (the marketplace server) instead of with the computer; the computer is then only for AI. */
  cloud: { on: boolean; server: string | null; lastSync: string | null }
}

/** On the website, a screen this narrow gets the phone's layout (tab bar at the bottom). */
export const SITE_PHONE_QUERY = '(max-width: 760px)'

/** What the website says when you try something that needs AI. */
export const SITE_NO_AI = 'AI features are in the Studywise app. The website is for studying what you already have: courses, flashcards and notes.'

export interface MobileApi {
  platform: 'android' | 'ios' | 'web'
  /** The website (studywise.davidxie.dev): syncs through the cloud only, and has no AI. */
  site: boolean
  sync: {
    /** The website: sign in with your account on the server it's served from, and sync through it. */
    signIn(input: { name: string; password: string }): Promise<PhoneSyncStatus>
    status(): Promise<PhoneSyncStatus>
    /** Pair with a computer: its address (host or host:port) and the code it shows. */
    pair(input: { address: string; code: string }): Promise<PhoneSyncStatus>
    unpair(): Promise<PhoneSyncStatus>
    /** Sync now (also happens by itself). */
    now(): Promise<PhoneSyncStatus>
    /** Sync through the cloud: with the address and key given, or the ones the paired computer uses. */
    useCloud(input?: { url: string; key: string }): Promise<PhoneSyncStatus>
    /** Back to syncing with the computer over Wi‑Fi. */
    stopCloud(): Promise<PhoneSyncStatus>
    onStatus(cb: (s: PhoneSyncStatus) => void): () => void
  }
  /** Wipe the phone's copy of the library (it comes back on the next sync). */
  resetLibrary(): Promise<void>
  /** A studywise-file:// image → a URL an <img> can show (cached on the phone), or null. */
  fileUrl(url: string): Promise<string | null>
  /** Keep a file made here (an export): Downloads on Android, a download on the website. Says where it went, or null if you didn't. */
  saveFile(input: { name: string; mime: string; base64: string }): Promise<string | null>
  /** Ollama on the phone, for study features without the computer. */
  ai: {
    status(): Promise<PhoneAiStatus>
    /** Change any of these; key null removes it. */
    configure(input: { on?: boolean; baseUrl?: string; key?: string | null; model?: string }): Promise<PhoneAiStatus>
    /** The server's models (needs the key for Ollama Cloud). */
    models(): Promise<string[]>
    /** One short call with the model: its reply, or an error saying what's wrong. */
    test(): Promise<string>
  }
}

/** Ollama on the phone: whether it's on and set up. The key itself never comes back. */
export interface PhoneAiStatus {
  on: boolean
  baseUrl: string
  cloud: boolean
  hasKey: boolean
  model: string
  /** On, with a model, and a key when it's Ollama Cloud: study features run on the phone. */
  ready: boolean
}
