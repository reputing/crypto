import { app, BrowserWindow, ipcMain, powerMonitor, session, shell, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { WalletService } from './service'
import { CHANNELS } from './ipc'

app.setName('Slint')
// Own storage directory, separate from any other Kuro app.
app.setPath('userData', path.join(app.getPath('appData'), 'slint-wallet'))

let win: BrowserWindow | null = null
const svc = new WalletService(path.join(app.getPath('userData'), 'vault'))

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const isDev = !!process.env.ELECTRON_RENDERER_URL

function trustedSender(e: IpcMainInvokeEvent) {
  const url = e.senderFrame?.url ?? ''
  return !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame &&
    (isDev ? url.startsWith(process.env.ELECTRON_RENDERER_URL!) : url.startsWith('file://'))
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 720, minHeight: 560, title: 'Slint',
    backgroundColor: '#fbeff3',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      allowRunningInsecureContent: false, webviewTag: false, spellcheck: false
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.on('will-attach-webview', e => e.preventDefault())
  if (isDev) void win.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  session.defaultSession.webRequest.onHeadersReceived((d, cb) =>
    cb({ responseHeaders: { ...d.responseHeaders, ...(isDev ? {} : { 'Content-Security-Policy': [CSP] }) } }))

  for (const ch of CHANNELS) {
    ipcMain.handle(`slint:${ch}`, (e, ...args: unknown[]) => {
      if (!trustedSender(e)) throw new Error('Untrusted sender')
      try { return { ok: true, value: (svc as any)[ch](...args) } }
      catch (err) { return { ok: false, error: (err as Error).message } }
    })
  }
  svc.onLock = () => win?.webContents.send('slint:locked')
  // Lock on OS session lock / suspend, enforced in the privileged process.
  powerMonitor.on('lock-screen', () => svc.lock())
  powerMonitor.on('suspend', () => svc.lock())
  createWindow()
})
app.on('window-all-closed', () => { svc.lock(); app.quit() })
const lockOk = app.requestSingleInstanceLock(); if (!lockOk) app.quit()
