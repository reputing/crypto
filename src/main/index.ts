import { app, BrowserWindow, ipcMain, nativeImage, powerMonitor, session, shell, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { WalletService } from './service'
import { PortfolioService } from './portfolio'
import { ActivityService } from './activity'
import { SendService } from './send'
import { buildApi } from './api'
import { CHANNELS } from './ipc'
import { DappService } from './dapp'
import { Bridge } from './bridge'
import { createPublicClient, http } from 'viem'
import { CcxtPriceProvider, ccxtExchanges } from '../core/providers/prices'
import { EVM_CHAINS, makeClient } from '../core/chains/evm'

const previewEnv = process.env.SLINT_PREVIEW
const preview: 'off' | 'on' | 'clean' = previewEnv === 'clean' ? 'clean' : previewEnv || process.argv.includes('--preview') ? 'on' : 'off'

app.setName('Slint')
// Own storage directory. Preview mode gets a different one so demo data can never touch a real vault.
app.setPath('userData', path.join(app.getPath('appData'), preview === 'off' ? 'slint-wallet' : 'slint-preview'))
const state = path.join(app.getPath('userData'), 'state')

let win: BrowserWindow | null = null
const svc = new WalletService(path.join(app.getPath('userData'), 'vault'))
const prices = new CcxtPriceProvider(ccxtExchanges())
const portfolio = new PortfolioService(state, prices, () => svc.accounts())
const clientFor = (env: 'mainnet' | 'testnet') => makeClient(EVM_CHAINS[env])
const activity = new ActivityService(state, () => svc.accounts(), clientFor)
const send = new SendService(svc, activity, clientFor)
const rpcClients: Record<string, ReturnType<typeof createPublicClient>> = {}
const rpc = (env: 'mainnet' | 'testnet', method: string, params: unknown[]) =>
  (rpcClients[env] ??= createPublicClient({ transport: http(EVM_CHAINS[env].rpc, { timeout: 15_000, retryCount: 1 }) })).request({ method, params } as never)
const dapp = new DappService(state, svc, activity, clientFor, rpc as never)
const bridge = preview === 'off' ? new Bridge(path.join(app.getPath('userData'), 'bridge'), dapp) : null
const extensionDir = app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(app.getAppPath(), 'extension')

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const isDev = !!process.env.ELECTRON_RENDERER_URL

function trustedSender(e: IpcMainInvokeEvent) {
  const url = e.senderFrame?.url ?? ''
  return !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame &&
    (isDev ? url.startsWith(process.env.ELECTRON_RENDERER_URL!) : url.startsWith('file://'))
}

function createWindow() {
  win = new BrowserWindow({
    width: 1164, height: 759, useContentSize: true, minWidth: 720, minHeight: 560, title: 'Slint',
    frame: false, backgroundColor: '#1b1020', show: false,
    icon: nativeImage.createFromPath(path.join(app.getAppPath(), 'build', 'icon.png')),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      allowRunningInsecureContent: false, webviewTag: false, spellcheck: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.on('will-attach-webview', e => e.preventDefault())
  win.on('maximize', () => win?.webContents.send('slint:maximized', true))
  win.on('unmaximize', () => win?.webContents.send('slint:maximized', false))
  if (isDev) void win.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  session.defaultSession.webRequest.onHeadersReceived((d, cb) =>
    cb({ responseHeaders: { ...d.responseHeaders, ...(isDev ? {} : { 'Content-Security-Policy': [CSP] }) } }))

  const api = buildApi({ svc, portfolio, activity, send, dapp, bridge, extensionDir, showItem: p => shell.showItemInFolder(p), win: () => win, preview, openExternal: u => void shell.openExternal(u) })
  for (const ch of CHANNELS) {
    ipcMain.handle(`slint:${ch}`, async (e, ...args: unknown[]) => {
      if (!trustedSender(e)) throw new Error('Untrusted sender')
      try { return { ok: true, value: await api[ch](...args) } }
      catch (err) { return { ok: false, error: err instanceof Error ? (err.name === 'ZodError' ? 'Invalid request' : err.message) : 'Error' } }
    })
  }
  svc.onLock = () => { send.invalidateAll(); dapp.onLock(); win?.webContents.send('slint:locked') }
  dapp.onPending = () => win?.webContents.send('slint:dapp')
  dapp.onNeedAttention = () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } }
  if (bridge) { bridge.onStatus = () => win?.webContents.send('slint:dapp'); void bridge.start().catch(e => console.error('bridge:', e.message)) }
  powerMonitor.on('lock-screen', () => svc.lock())
  powerMonitor.on('suspend', () => svc.lock())
  createWindow()
})
app.on('window-all-closed', () => { svc.lock(); app.quit() })
if (!app.requestSingleInstanceLock()) app.quit()
