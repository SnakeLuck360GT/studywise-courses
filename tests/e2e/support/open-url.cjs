// Opens a URL in a plain Electron window, for e2e tests of the phone or web build (PERF_URL).
const { app, BrowserWindow } = require('electron')
const url = process.argv[process.argv.length - 1]
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1280, height: 860, webPreferences: { partition: `test${Date.now()}` } })
  void win.loadURL(url)
})
app.on('window-all-closed', () => app.quit())
