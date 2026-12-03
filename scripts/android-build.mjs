// Builds the Android app (a debug APK you can install directly) after
// `npm run android:sync`. Finds a JDK Gradle can run on (21–24) and the Android
// SDK, then copies the APK to release/Studywise-android.apk.
//
//   JAVA_HOME=...  use this JDK
//   ANDROID_HOME=... use this SDK (default: the usual Android Studio location)
//   --release      build a release APK instead (unsigned without a shared key)
//
// Next to it goes release/latest-android.json, which phones read to find out
// there's a new version (src/shared/androidUpdate.ts).
//
// Signing: Android only installs an update signed with the same key as the copy
// on the phone. android/keystore.properties points at the shared key; without
// it, this computer's own debug key is used.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir, platform } from 'node:os'

const root = resolve(import.meta.dirname, '..')
const android = join(root, 'android')
const win = platform() === 'win32'
const release = process.argv.includes('--release')

function javaVersion(home) {
  const bin = join(home, 'bin', win ? 'java.exe' : 'java')
  if (!existsSync(bin)) return null
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8' })
  const m = /version "(\d+)/.exec(r.stderr || r.stdout || '')
  return m ? Number(m[1]) : null
}

function findJdk() {
  const ok = (h) => {
    const v = h && javaVersion(h)
    return v && v >= 21 && v <= 24 ? h : null
  }
  if (ok(process.env.JAVA_HOME)) return process.env.JAVA_HOME
  const dirs = win
    ? ['C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium', 'C:/Program Files/Microsoft', 'C:/Program Files/Zulu', join(homedir(), '.jdks')]
    : ['/Library/Java/JavaVirtualMachines', '/usr/lib/jvm', join(homedir(), '.jdks')]
  const studio = win ? ['C:/Program Files/Android/Android Studio/jbr'] : ['/Applications/Android Studio.app/Contents/jbr/Contents/Home']
  for (const s of studio) if (ok(s)) return s
  for (const d of dirs) {
    if (!existsSync(d)) continue
    for (const e of readdirSync(d)) {
      for (const h of [join(d, e), join(d, e, 'Contents', 'Home')]) if (ok(h)) return h
    }
  }
  return null
}

function findSdk() {
  for (const p of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, win ? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(homedir(), 'Library', 'Android', 'sdk'), join(homedir(), 'Android', 'Sdk')])
    if (p && existsSync(join(p, 'platforms'))) return p
  return null
}

const jdk = findJdk()
if (!jdk) {
  console.error('No JDK 21–24 found for Gradle (Capacitor needs 21). Install JDK 21 (e.g. Temurin) and set JAVA_HOME to it.')
  process.exit(1)
}
const sdk = findSdk()
if (!sdk) {
  console.error('No Android SDK found. Install Android Studio (it sets up the SDK) or set ANDROID_HOME.')
  process.exit(1)
}
writeFileSync(join(android, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '/')}\n`)
console.log(`JDK: ${jdk}\nSDK: ${sdk}`)

const task = release ? 'assembleRelease' : 'assembleDebug'
execFileSync(win ? join(android, 'gradlew.bat') : './gradlew', [task, '--console=plain'], { cwd: android, stdio: 'inherit', env: { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk }, shell: win })

const kind = release ? 'release' : 'debug'
const dir = join(android, 'app', 'build', 'outputs', 'apk', kind)
const apk = readdirSync(dir).find((f) => f.endsWith('.apk'))
mkdirSync(join(root, 'release'), { recursive: true })
const unsigned = apk.includes('unsigned')
const out = join(root, 'release', unsigned ? 'Studywise-android-unsigned.apk' : 'Studywise-android.apk')
copyFileSync(join(dir, apk), out)
console.log(`\nAPK: ${out}`)

// What phones read. Nothing to describe for an unsigned APK: it can't be installed.
const feed = join(root, 'release', 'latest-android.json')
rmSync(feed, { force: true })
if (!unsigned) {
  const signer = signerOf(out)
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const [a, b, c] = version.split('-')[0].split('.').map(Number)
  const bytes = readFileSync(out)
  const info = {
    version,
    versionCode: a * 10000 + b * 100 + c,
    url: `https://github.com/SnakeLuck360GT/studywise-courses/releases/download/v${version}/Studywise-android.apk`,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    signer
  }
  writeFileSync(feed, JSON.stringify(info, null, 2) + '\n')
  console.log(`Feed: ${feed}`)
  const known = readFileSync(join(android, 'release-signer.txt'), 'utf8').match(/^[0-9a-f]{64}$/m)?.[0]
  if (known !== signer)
    console.warn(`\nWarning: this APK isn't signed with the key earlier releases used, so phones can't update to it.\n  this build: ${signer}\n  releases:   ${known}\nSet android/keystore.properties to the shared key (see docs/how-it-works.md).`)
}

/** SHA-256 of the certificate an APK is signed with. */
function signerOf(file) {
  const tools = join(sdk, 'build-tools')
  const newest = readdirSync(tools).filter((v) => existsSync(join(tools, v, 'lib', 'apksigner.jar'))).sort((x, y) => x.localeCompare(y, undefined, { numeric: true })).pop()
  if (!newest) throw new Error('No apksigner in the Android SDK (install build-tools).')
  const text = execFileSync(join(jdk, 'bin', win ? 'java.exe' : 'java'), ['-jar', join(tools, newest, 'lib', 'apksigner.jar'), 'verify', '--print-certs', file], { encoding: 'utf8' })
  const m = /certificate SHA-256 digest: ([0-9a-f]{64})/.exec(text)
  if (!m) throw new Error(`Couldn't read who signed ${file}`)
  return m[1]
}
