// Updates for the Android app. Checks soon after launch, every half hour while
// the app is open, and on coming back to it. The paired computer is asked first
// (it keeps track of the newest version), then GitHub. Nothing downloads until
// you press Update; then android/…/AppUpdatePlugin.java downloads it, checks it
// and opens Android's installer, which asks before replacing the app.

import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App } from '@capacitor/app'
import { ANDROID_FEED_URL, ANDROID_RELEASE_PAGE, newerRelease, parseAndroidRelease, type AndroidRelease } from '@shared/androidUpdate'
import type { UpdateStatus } from '@shared/update'
import * as phone from './phoneSync'
import { saveNow } from './db'

interface AppUpdatePlugin {
  info(): Promise<{ versionCode: number; versionName: string; signer: string | null; canInstall: boolean; downloaded?: string }>
  download(i: { url: string; sha256: string }): Promise<{ version: string }>
  install(): Promise<{ needsPermission: boolean }>
  openInstallSettings(): Promise<void>
  addListener(ev: 'progress', fn: (e: { percent: number }) => void): Promise<PluginListenerHandle>
}
const native = registerPlugin<AppUpdatePlugin>('AppUpdate')

const FIRST_CHECK_MS = 5_000
const CHECK_EVERY_MS = 30 * 60_000
const RESUME_CHECK_AFTER_MS = 10 * 60_000

const supported = Capacitor.getPlatform() === 'android'
let status: UpdateStatus = {
  supported,
  kind: 'release',
  version: null,
  ready: false,
  downloadUrl: null,
  behind: 0,
  ahead: 0,
  dirty: false,
  branch: null,
  changes: [],
  state: 'idle',
  stage: null,
  error: null,
  checkedAt: null,
  android: { needsPermission: false, differentKey: false }
}
let release: AndroidRelease | null = null
/** In Android's settings, letting Studywise install apps: carry on when you come back. */
let waitingForPermission = false
let notify: (s: UpdateStatus) => void = () => {}

function set(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch }
  notify(status)
  return status
}
export const updateStatus = (): UpdateStatus => status

/** From GitHub. Native HTTP: the page itself can't read GitHub's files. */
async function fromGitHub(): Promise<AndroidRelease | null> {
  const r = await CapacitorHttp.get({ url: ANDROID_FEED_URL, responseType: 'json', connectTimeout: 8000, readTimeout: 10_000 })
  if (r.status === 404) return null
  if (r.status !== 200) throw new Error(`GitHub answered ${r.status}`)
  return parseAndroidRelease(typeof r.data === 'string' ? JSON.parse(r.data) : r.data)
}

async function latest(): Promise<AndroidRelease | null> {
  const fromComputer = await phone.androidUpdate().catch(() => null)
  if (fromComputer) return newerRelease(release, fromComputer)
  return newerRelease(release, await fromGitHub())
}

export async function checkForUpdate(): Promise<UpdateStatus> {
  if (!supported || status.state === 'checking' || status.state === 'updating' || status.state === 'restarting') return status
  const before = status.state
  set({ state: 'checking' })
  try {
    const [found, me] = await Promise.all([latest(), native.info()])
    release = found && found.versionCode > me.versionCode ? found : null
    // A download of an older update is no use once there's a newer one.
    const ready = !!me.downloaded && (!release || me.downloaded === release.version)
    const version = release?.version ?? me.downloaded ?? null
    return set({
      state: before === 'error' && version ? 'error' : 'idle',
      version,
      behind: version ? 1 : 0,
      ready,
      android: { needsPermission: ready && !me.canInstall, differentKey: !!release && !!me.signer && release.signer !== me.signer },
      checkedAt: new Date().toISOString()
    })
  } catch (e) {
    // Offline, or GitHub having a moment: try again later.
    console.warn('[update] check failed:', (e as Error)?.message)
    return set({ state: before, checkedAt: new Date().toISOString() })
  }
}

/** Update: download it, then install it (asking for Android's permission first if needed). */
export async function applyUpdate(): Promise<UpdateStatus> {
  if (!supported) throw new Error('This copy can’t update itself.')
  if (status.state === 'updating' || status.state === 'restarting') return status
  // Signed with another key: Android won't put it over this copy, so it's done by hand.
  if (status.android?.differentKey) {
    window.open(ANDROID_RELEASE_PAGE, '_blank')
    return status
  }
  if (!status.ready) {
    if (!release) return checkForUpdate()
    await download(release)
  }
  return install()
}

async function download(r: AndroidRelease): Promise<void> {
  set({ state: 'updating', stage: `Downloading version ${r.version}…`, error: null })
  const progress = await native.addListener('progress', (e) => e.percent >= 0 && set({ stage: `Downloading version ${r.version}… ${e.percent}%` }))
  try {
    await native.download({ url: r.url, sha256: r.sha256 })
    set({ state: 'idle', stage: null, ready: true })
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'signature') set({ state: 'idle', stage: null, android: { needsPermission: false, differentKey: true } })
    else
      set({
        state: 'error',
        stage: null,
        error: code === 'damaged' || code === 'refused' ? `The download of version ${r.version} didn’t check out, so it wasn’t installed. Try again later.` : `Version ${r.version} didn’t download. Check your connection and try again.`
      })
    throw new Error(status.error ?? 'This update has to be installed by hand.')
  } finally {
    void progress.remove()
  }
}

async function install(): Promise<UpdateStatus> {
  // Android closes the app to replace it (and may close it when you give it permission).
  await saveNow(true)
  try {
    const r = await native.install()
    if (r.needsPermission) {
      // The first time, the banner explains; pressing again opens the settings.
      if (status.android?.needsPermission) {
        waitingForPermission = true
        await native.openInstallSettings()
      }
      return set({ android: { needsPermission: true, differentKey: false } })
    }
    return set({ android: { needsPermission: false, differentKey: false } })
  } catch (e) {
    set({ ready: false })
    throw e
  }
}

export function startUpdateChecks(onChange: (s: UpdateStatus) => void): void {
  notify = onChange
  if (!supported) return
  setTimeout(() => void checkForUpdate(), FIRST_CHECK_MS)
  setInterval(() => !document.hidden && void checkForUpdate(), CHECK_EVERY_MS)
  void App.addListener('resume', async () => {
    if (waitingForPermission) {
      waitingForPermission = false
      const me = await native.info()
      if (me.canInstall && status.ready) {
        set({ android: { needsPermission: false, differentKey: false } })
        return void install().catch(() => {})
      }
    }
    if (Date.now() - (status.checkedAt ? Date.parse(status.checkedAt) : 0) >= RESUME_CHECK_AFTER_MS) void checkForUpdate()
  })
}
