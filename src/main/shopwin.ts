import { BrowserWindow, session } from 'electron'
import { allowShopNav } from '../core/shop'

/**
 * The Shop opens Bitrefill in a small window of its own instead of your browser. It is NOT the wallet window: it has no
 * preload, no Node, no access to Slint's API, its own cookie jar (partition), refuses every permission request, and can only
 * navigate within bitrefill.com. Anything else a page tries to open is dropped. Nothing in the wallet can read this window.
 */
let shop: BrowserWindow | null = null
export function openShopWindow(url: string, parent: BrowserWindow | null): void {
  if (!allowShopNav(url)) throw new Error('Unexpected shop address')
  if (shop && !shop.isDestroyed()) { void shop.loadURL(url); shop.show(); shop.focus(); return }
  const ses = session.fromPartition('persist:bitrefill')
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false)
  shop = new BrowserWindow({
    width: 480, height: 780, minWidth: 380, minHeight: 520, title: 'Bitrefill · opened from Slint', parent: parent ?? undefined, autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, partition: 'persist:bitrefill', spellcheck: false }
  })
  const w = shop; w.removeMenu()
  w.webContents.setWindowOpenHandler(({ url: u }) => { if (allowShopNav(u)) void w.loadURL(u); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e, u) => { if (!allowShopNav(u)) e.preventDefault() })
  w.webContents.on('will-redirect', (e, u) => { if (!allowShopNav(u)) e.preventDefault() })
  w.on('closed', () => { shop = null })
  void w.loadURL(url)
}
