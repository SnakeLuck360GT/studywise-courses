// Updates for the Android app. It isn't on the Play Store: each GitHub release
// can have Studywise-android.apk, described by latest-android.json next to it
// (made by scripts/android-build.mjs).

const RELEASES = 'https://github.com/SnakeLuck360GT/studywise-courses/releases'
/** Where the newest release describes its Android app. */
export const ANDROID_FEED_URL = `${RELEASES}/latest/download/latest-android.json`
export const ANDROID_RELEASE_PAGE = `${RELEASES}/latest`

export interface AndroidRelease {
  version: string
  versionCode: number
  /** Always a file of one of Studywise's own releases. */
  url: string
  size: number
  sha256: string
  /** SHA-256 of the certificate it's signed with. */
  signer: string
}

const HEX64 = /^[0-9a-f]{64}$/

/** latest-android.json, checked; null for anything that isn't a Studywise release. */
export function parseAndroidRelease(x: unknown): AndroidRelease | null {
  if (!x || typeof x !== 'object') return null
  const r = x as Record<string, unknown>
  const version = String(r.version ?? '')
  const m = /^(\d+)\.(\d{1,2})\.(\d{1,2})$/.exec(version)
  if (!m || r.versionCode !== androidVersionCode(version)) return null
  const url = `${RELEASES}/download/v${version}/Studywise-android.apk`
  if (r.url !== url || !HEX64.test(String(r.sha256)) || !HEX64.test(String(r.signer)) || typeof r.size !== 'number' || !(r.size > 0)) return null
  return { version, versionCode: r.versionCode as number, url, size: r.size, sha256: String(r.sha256), signer: String(r.signer) }
}

/** 1.20.3 → 12003, the same as android/app/build.gradle. */
export function androidVersionCode(version: string): number {
  const [a, b, c] = version.split('-')[0].split('.').map(Number)
  return a * 10000 + b * 100 + c
}

/** The newer of two (either may be missing). */
export function newerRelease(a: AndroidRelease | null, b: AndroidRelease | null): AndroidRelease | null {
  if (!a || !b) return a ?? b
  return b.versionCode > a.versionCode ? b : a
}
