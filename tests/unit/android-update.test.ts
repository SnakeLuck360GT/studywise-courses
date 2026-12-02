// Updates for the Android app: what the phone accepts as a release.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { androidVersionCode, newerRelease, parseAndroidRelease } from '@shared/androidUpdate'
import { latestAndroid } from '../../src/main/sync/androidFeed'

const good = {
  version: '1.20.3',
  versionCode: 12003,
  url: 'https://github.com/SnakeLuck360GT/studywise-courses/releases/download/v1.20.3/Studywise-android.apk',
  size: 10_000_000,
  sha256: 'a'.repeat(64),
  signer: 'b'.repeat(64)
}

describe('Android releases', () => {
  it('numbers versions so a later one is always higher', () => {
    const list = ['1.0.0', '1.9.9', '1.10.0', '1.19.0', '1.20.0', '1.20.3', '2.0.0'].map(androidVersionCode)
    expect(list).toEqual([...list].sort((a, b) => a - b))
    expect(new Set(list).size).toBe(list.length)
    // Higher than the 1 that every release up to 1.19.0 had.
    expect(androidVersionCode(JSON.parse(readFileSync('package.json', 'utf8')).version)).toBeGreaterThan(1)
  })

  it('takes a good one, and nothing that points anywhere else', () => {
    expect(parseAndroidRelease(good)).toEqual(good)
    for (const bad of [
      null,
      'x',
      {},
      { ...good, url: 'https://example.com/Studywise-android.apk' },
      { ...good, url: good.url.replace('https', 'http') },
      { ...good, url: good.url.replace('1.20.3', '1.19.0') },
      { ...good, url: good.url.replace('SnakeLuck360GT', 'someone') },
      { ...good, versionCode: 99999 },
      { ...good, version: '1.20.3/../../x' },
      { ...good, sha256: 'A'.repeat(64) },
      { ...good, signer: '' },
      { ...good, size: 0 }
    ])
      expect(parseAndroidRelease(bad)).toBeNull()
  })

  it('picks the newer of two', () => {
    const later = { ...good, versionCode: 12004 }
    expect(newerRelease(good, later)).toBe(later)
    expect(newerRelease(later, good)).toBe(later)
    expect(newerRelease(null, good)).toBe(good)
    expect(newerRelease(good, null)).toBe(good)
    expect(newerRelease(null, null)).toBeNull()
  })

  it('the computer asks GitHub once, then remembers', async () => {
    let asked = 0
    const get = async () => (asked++, good)
    expect(await latestAndroid(get)).toEqual(good)
    expect(await latestAndroid(get)).toEqual(good)
    expect(asked).toBe(1)
  })
})
