import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The Windows release path of src/main/updater.ts: "Restart to update" must
// never leave the banner on "Installing the update…" for good.

vi.mock('electron', () => ({
  app: { isPackaged: true, getAppPath: () => '/nowhere', getPath: () => '/nowhere', setPath: () => {}, on: () => {}, quit: () => {} },
  shell: { openExternal: async () => {} }
}))
vi.mock('../../src/main/jobs', () => ({ runningJobCount: () => 0 }))
vi.mock('../../src/main/ai/claudePath', () => ({ getResolvedPath: () => '' }))
vi.mock('../../src/main/paths', () => ({ paths: { logs: '/nowhere' } }))

type Updater = typeof import('../../src/main/updater')

/** Stands in for electron-updater's autoUpdater, including its "only install once" flag. */
class FakeUpdater extends EventEmitter {
  quitAndInstallCalled = false
  installs = 0
  /** What quitAndInstall does: 'ok' (the app would quit), 'error' (install() fails), 'throw'. */
  mode: 'ok' | 'error' | 'throw' = 'ok'
  async checkForUpdates() {
    this.emit('update-available', { version: '9.9.9' })
    this.emit('update-downloaded', { version: '9.9.9' })
  }
  quitAndInstall() {
    if (this.mode === 'throw') throw new Error('boom')
    if (this.quitAndInstallCalled) return // what electron-updater does: "install call ignored"
    if (this.mode === 'error') {
      this.emit('error', new Error("No update filepath provided, can't quit and install"))
      return
    }
    this.quitAndInstallCalled = true
    this.installs++
  }
}

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
let up: Updater
let fake: FakeUpdater

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  delete process.env.AI_MOCK
  Object.defineProperty(process, 'platform', { value: 'win32' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  up = await import('../../src/main/updater')
  fake = new FakeUpdater()
  up.setReleaseUpdaterForTests(fake as never)
  await up.checkForUpdate()
  expect(up.updateStatus()).toMatchObject({ ready: true, version: '9.9.9', state: 'idle' })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('installing a downloaded update (Windows)', () => {
  it('starts the installer and stays on "Installing" while the app quits', async () => {
    await up.applyUpdate()
    expect(up.updateStatus().state).toBe('restarting')
    vi.advanceTimersByTime(300)
    expect(fake.installs).toBe(1)
    expect(up.updateStatus().state).toBe('restarting')
  })

  it('an install that fails straight away offers Try again, which installs again', async () => {
    fake.mode = 'error'
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    expect(up.updateStatus()).toMatchObject({ state: 'error', ready: true, stage: null })
    expect(up.updateStatus().error).toMatch(/didn’t install/)
    fake.mode = 'ok'
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    expect(fake.installs).toBe(1)
    expect(up.updateStatus().state).toBe('restarting')
  })

  it('quitAndInstall throwing offers Try again', async () => {
    fake.mode = 'throw'
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    expect(up.updateStatus()).toMatchObject({ state: 'error', ready: true })
  })

  it('an app that never closes for the installer stops saying "Installing" and can try again', async () => {
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    expect(fake.installs).toBe(1)
    vi.advanceTimersByTime(up.INSTALL_TIMEOUT_MS)
    expect(up.updateStatus()).toMatchObject({ state: 'error', ready: true })
    // electron-updater would ignore a second install: Try again has to reach it.
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    expect(fake.installs).toBe(2)
  })

  it('a failed install keeps the download: later checks leave it alone', async () => {
    fake.mode = 'error'
    await up.applyUpdate()
    vi.advanceTimersByTime(300)
    const check = vi.spyOn(fake, 'checkForUpdates')
    await up.checkForUpdate()
    expect(check).not.toHaveBeenCalled()
    expect(up.updateStatus()).toMatchObject({ state: 'error', ready: true })
  })
})
