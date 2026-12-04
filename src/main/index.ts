import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Notification, nativeImage, powerMonitor, safeStorage, session, shell, systemPreferences, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { WalletService } from './service'
import { PortfolioService } from './portfolio'
import { ActivityService } from './activity'
import { SendService } from './send'
import { SwapService, SwapFacade } from './swap'
import { TonSwapService } from './tonswap'
import { SolSwapService } from './solswap'
import { UpdaterService, type UpdaterPort } from './updater'
import { NotifyService } from './notify'
import { RiskService } from './risk'
import { PanicService } from './panic'
import { SendGate } from './limits'
import { SubWalletService } from './subwallets'
import { CrossChainService } from './crosschain'
import { PnlService } from './pnlservice'
import { DuressService } from './duress'
import { QuickUnlock } from './quick'
import { openShopWindow } from './shopwin'
import { WatchService } from './watch'
import { PeopleService } from './people'
import { NftService } from './nft'
import { FeeCollector } from './feecollector'
import { FeeConverter } from './feeconvert'
import { CONVERT, FEES } from '../shared/fees'
import { BalanceHistory } from './balancehistory'
import { HANDLES } from '../shared/handles-config'
import { buildApi } from './api'
import type { FilesPort } from './extra-api'
import { CHANNELS } from './ipc'
import { DappService } from './dapp'
import { Bridge } from './bridge'
import { CcxtPriceProvider, ccxtExchanges } from '../core/providers/prices'
import { evmChainOf, makeClient } from '../core/chains/evm'
import { evmClient, setCustomRpc } from '../core/providers/chains'

const previewEnv = process.env.SLINT_PREVIEW
const preview: 'off' | 'on' | 'clean' = previewEnv === 'clean' ? 'clean' : previewEnv || process.argv.includes('--preview') ? 'on' : 'off'

app.setName('Slint')
// Own storage directory. Preview mode gets a different one so demo data can never touch a real vault.
// Duress: the app restarts with this profile when the duress password is typed. It is a completely separate folder.
const inDecoy = preview === 'off' && process.env.SLINT_PROFILE === 'duress'
const decoyPw = inDecoy ? process.env.SLINT_DURESS_PW : undefined; delete process.env.SLINT_DURESS_PW; delete process.env.SLINT_PROFILE
app.setPath('userData', path.join(app.getPath('appData'), preview === 'off' ? (inDecoy ? 'slint-wallet-d' : 'slint-wallet') : 'slint-preview'))
const state = path.join(app.getPath('userData'), 'state')

let win: BrowserWindow | null = null
const svc = new WalletService(path.join(app.getPath('userData'), 'vault'))
const duress = new DuressService(svc, path.join(app.getPath('appData'), 'slint-wallet'), undefined, inDecoy)
const prices = new CcxtPriceProvider(ccxtExchanges())
const safeAccounts = () => { try { return svc.accounts() } catch { return [] } }
const safeCustom = () => { try { return svc.customTokens() } catch { return [] } }
const portfolio = new PortfolioService(state, prices, safeAccounts, safeCustom)
const clientFor = (net: string) => makeClient(evmChainOf(net))
const activity = new ActivityService(state, safeAccounts, clientFor, safeCustom)
const gate = new SendGate(svc, async r => portfolio.usdValue(r.network, r.contract, r.amountBase, r.decimals), () => Date.now())
const send = new SendService(svc, activity, clientFor, safeCustom, () => Date.now(), undefined, gate)
const sub = new SubWalletService(svc, portfolio, send)
const cross = new CrossChainService(svc, send)
const pnl = new PnlService(svc, activity, prices)
const watch = new WatchService(state, prices)
const nfts = new NftService(svc)
const fees = new FeeCollector(state, send, activity, () => { try { svc.accounts(); return true } catch { return false } })
send.onFee = j => fees.add(j)
// Owner-side only: converts what piles up at the fee addresses. Uses swap engines with NO Slint fee, and does nothing unless CONVERT.enabled and a fee address is an account here.
const ownerSwap = new SwapFacade(new SwapService(svc, activity, clientFor, safeCustom, () => Date.now(), () => ({ bps: 0, address: '' })), new TonSwapService(svc, activity, undefined, () => ({ bps: 0, address: '' })), new SolSwapService(svc, activity))
const converter = new FeeConverter(state, svc, ownerSwap, portfolio, () => CONVERT, () => ({ evm: FEES.evmAddress, solana: FEES.solAddress, ton: FEES.tonAddress }))
const chainHist = new BalanceHistory(() => svc.accounts(), prices)
const people = new PeopleService(state, HANDLES, () => svc._seed())
const quick = new QuickUnlock(path.join(app.getPath('userData'), 'quick'), svc, {
  available: () => preview === 'off' && !inDecoy && safeStorage.isEncryptionAvailable(), encrypt: s => safeStorage.encryptString(s), decrypt: b => safeStorage.decryptString(b),
  get biometric() { return process.platform === 'darwin' && systemPreferences.canPromptTouchID() ? () => systemPreferences.promptTouchID('unlock Slint') : null }
})
const panic = new PanicService(state, {
  lock: () => { quick.revoke(); svc.lock() }, clearClipboard: () => clipboard.clear(),
  hide: () => { if (win && !win.isDestroyed()) win.minimize() },
  register: (a, cb) => { try { return globalShortcut.register(a, cb) } catch { return false } }, unregister: a => globalShortcut.unregister(a)
})
const swap = new SwapFacade(new SwapService(svc, activity, clientFor, safeCustom), new TonSwapService(svc, activity), new SolSwapService(svc, activity))
const risk = new RiskService(state)
const updatesPossible = app.isPackaged && preview === 'off' && !process.env.PORTABLE_EXECUTABLE_DIR
let updaterPort: UpdaterPort | null = null
if (updatesPossible) { try { // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { autoUpdater } = require('electron-updater'); autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = false; autoUpdater.allowDowngrade = false; autoUpdater.allowPrerelease = false; updaterPort = autoUpdater as UpdaterPort } catch { updaterPort = null } }
const updater = new UpdaterService(state, app.getVersion(), updaterPort, s => win?.webContents.send('slint:update', s), app.isPackaged ? 'Automatic updates are not available for this build' : 'Updates are only available in the installed app')
const notify = new NotifyService(state, portfolio, activity, risk)
const rpc = (env: 'mainnet' | 'testnet', method: string, params: unknown[]) => evmClient(env === 'mainnet' ? 'ethereum' : 'sepolia').request({ method, params } as never)
const dapp = new DappService(state, svc, activity, clientFor, rpc as never)
// A connected site must not be a way around the spending limit: a send above it has to be made from the Send page, which has the waiting period.
dapp.valueGuard = async wei => { const { enabled, usd } = svc.security().sendLimit; if (!enabled) return null; const v = await portfolio.usdValue('ethereum', undefined, wei.toString(), 18).catch(() => null); return v === null || v >= usd ? `This is above your spending limit (or could not be priced). Send it from Slint's Send page, which has the waiting period you chose.` : null }
const bridge = preview === 'off' ? new Bridge(path.join(app.getPath('userData'), 'bridge'), dapp) : null
const extensionDir = app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(app.getAppPath(), 'extension')

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const isDev = !!process.env.ELECTRON_RENDERER_URL

// ---- narrow file access: only native dialogs, only what the feature needs
const bgFile = () => path.join(state, 'background.jpg')
const MIME: [string, number[]][] = [['image/png', [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', [0xff, 0xd8, 0xff]], ['image/gif', [0x47, 0x49, 0x46]], ['image/bmp', [0x42, 0x4d]]]
const sniff = (b: Buffer) => MIME.find(([, sig]) => sig.every((x, i) => b[i] === x))?.[0] ?? (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null)
const files: FilesPort = {
  async saveText(defaultName, text, filters) { const r = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters }); if (r.canceled || !r.filePath) return null; fs.writeFileSync(r.filePath, text, { mode: 0o600 }); return r.filePath },
  async openText(filters) { const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters }); if (r.canceled || !r.filePaths[0]) return null; const st = fs.statSync(r.filePaths[0]); if (st.size > 5_000_000) throw new Error('That file is too large'); return fs.readFileSync(r.filePaths[0], 'utf8') },
  async pickImage() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] }); if (r.canceled || !r.filePaths[0]) return null
    const st = fs.statSync(r.filePaths[0]); if (st.size > 25_000_000) throw new Error('That image is larger than 25 MB')
    const buf = fs.readFileSync(r.filePaths[0]); const mime = sniff(buf); if (!mime) throw new Error('That is not a supported image (use PNG, JPEG, WebP, GIF or BMP)')
    return `data:${mime};base64,${buf.toString('base64')}`
  },
  saveBackground(dataUrl) { const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl); if (!m) throw new Error('Invalid background image'); fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(bgFile(), Buffer.from(m[2], 'base64'), { mode: 0o600 }); fs.writeFileSync(bgFile() + '.type', m[1]) },
  readBackground() { try { const t = fs.readFileSync(bgFile() + '.type', 'utf8'); return `data:image/${t};base64,${fs.readFileSync(bgFile()).toString('base64')}` } catch { return null } },
  clearBackground() { for (const f of [bgFile(), bgFile() + '.type']) try { fs.rmSync(f) } catch { /* none */ } }
}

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

  const applyRpc = () => { try { setCustomRpc(svc.rpcOverrides()) } catch { setCustomRpc({}) } }
  const api = buildApi({ svc, portfolio, activity, send, swap, updater, version: app.getVersion(), dapp, bridge, extensionDir, files, applyRpc, risk, panic, sub, watch, cross, pnl, duress, quick, people, nfts, chainHist, copyText: t => clipboard.writeText(t), relaunchInto: pw => { process.env.SLINT_PROFILE = 'duress'; process.env.SLINT_DURESS_PW = pw; app.relaunch(); setTimeout(() => app.exit(0), 30) }, showItem: p => shell.showItemInFolder(p), win: () => win, preview, openExternal: u => void shell.openExternal(u), openShop: u => openShopWindow(u, win) })
  for (const ch of CHANNELS) {
    ipcMain.handle(`slint:${ch}`, async (e, ...args: unknown[]) => {
      if (!trustedSender(e)) throw new Error('Untrusted sender')
      try { return { ok: true, value: await api[ch](...args) } }
      catch (err) { return { ok: false, error: err instanceof Error ? (err.name === 'ZodError' ? 'Invalid request' : err.message) : 'Error' } }
    })
  }
  if (decoyPw) { try { svc.unlock(decoyPw) } catch { /* shows the normal unlock screen */ } }
  svc.onUnlock = () => { applyRpc(); if (preview === 'off') notify.start() }
  svc.onLock = () => { notify.stop(); send.invalidateAll(); swap.invalidateAll(); cross.invalidateAll(); dapp.onLock(); win?.webContents.send('slint:locked') }
  notify.onIncoming = e => {
    win?.webContents.send('slint:incoming', e)
    if (Notification.isSupported()) { const n = new Notification({ title: e.title, body: e.body, icon: nativeImage.createFromPath(path.join(app.getAppPath(), 'build', 'icon.png')), silent: false }); n.on('click', () => { win?.show(); win?.focus() }); n.show() }
  }
  dapp.onPending = () => win?.webContents.send('slint:dapp')
  dapp.onNeedAttention = () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } }
  if (bridge) { bridge.onStatus = () => win?.webContents.send('slint:dapp'); void bridge.start().catch(e => console.error('bridge:', e.message)) }
  if (preview === 'off') { fees.start(); if (CONVERT.enabled) converter.start(); panic.start(); watch.start(); watch.onFire = (a, p) => { if (Notification.isSupported()) new Notification({ title: `${a.ticker} price alert`, body: `${a.ticker} is ${a.dir} $${a.price.toLocaleString('en-US')} (now about $${p.toLocaleString('en-US', { maximumFractionDigits: 6 })}).`, silent: false }).show() } }
  gate.onHeld = h => { win?.webContents.send('slint:held', h); if (Notification.isSupported()) { const n = new Notification({ title: 'A large send is on hold', body: `${h.label}. If this was not you, open Slint and cancel it under Security.`, silent: false }); n.on('click', () => { win?.show(); win?.focus() }); n.show() } }
  powerMonitor.on('lock-screen', () => svc.lock())
  powerMonitor.on('suspend', () => svc.lock())
  createWindow()
  updater.startupCheck()
})
app.on('window-all-closed', () => { svc.lock(); app.quit() })
app.on('will-quit', () => { panic.stop(); globalShortcut.unregisterAll() })
if (!app.requestSingleInstanceLock()) app.quit()
