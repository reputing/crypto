import { contextBridge, ipcRenderer } from 'electron'
import type { Channel } from '../main/ipc'
import type { ActivityView, Currency, Env, HistoryView, PortfolioView, SendReview } from '../shared/types'

const call = async <T = any>(ch: Channel, ...a: unknown[]): Promise<T> => {
  const r = await ipcRenderer.invoke(`slint:${ch}`, ...a)
  if (!r.ok) throw new Error(r.error)
  return r.value as T
}
const api = {
  appInfo: () => call<{ preview: 'off' | 'on' | 'clean'; platform: string }>('appInfo'),
  status: () => call<{ hasVault: boolean; unlocked: boolean; vaultName: string }>('status'),
  beginCreate: (words: 12 | 24) => call<{ mnemonic: string }>('beginCreate', words),
  finishCreate: (pw: string, confirm: Record<number, string>, name?: string) => call('finishCreate', pw, confirm, name),
  previewImport: (m: string, pass: string) => call('previewImport', m, pass),
  finishImport: (m: string, pass: string, pw: string, name?: string) => call('finishImport', m, pass, pw, name),
  unlock: (pw: string) => call('unlock', pw),
  lock: () => call('lock'),
  accounts: () => call('accounts'),
  addAccount: (f: string, n: string, name?: string) => call('addAccount', f, n, name),
  rename: (id: string, name: string) => call('rename', id, name),
  reorder: (ids: string[]) => call('reorder', ids),
  addWatch: (f: string, n: string, addr: string, name: string) => call('addWatch', f, n, addr, name),
  reveal: (pw: string) => call<{ mnemonic: string; passphraseUsed: boolean }>('reveal', pw),
  changePassword: (o: string, n: string) => call('changePassword', o, n),
  setIdleMinutes: (m: number) => call('setIdleMinutes', m),
  portfolio: (env: Env, cur: Currency, force?: boolean) => call<PortfolioView>('portfolio', env, cur, force),
  history: (env: Env, cur: Currency, from: number, to: number) => call<HistoryView>('history', env, cur, from, to),
  marketHistory: (ticker: string, cur: Currency, days: number) => call<HistoryView>('marketHistory', ticker, cur, days),
  activity: (env: Env) => call<ActivityView>('activity', env),
  reconcile: () => call('reconcile'),
  prepareSend: (p: { accountId: string; assetId: string; to: string; amount: string }) => call<SendReview>('prepareSend', p),
  confirmSend: (id: string) => call<{ hash: string; explorerUrl: string }>('confirmSend', id),
  cancelSend: (id: string) => call('cancelSend', id),
  dappStatus: () => call<{ listening: boolean; port: number; paired: boolean; connected: boolean; extensionDir: string }>('dappStatus'),
  dappCreatePairing: () => call<{ code: string }>('dappCreatePairing'),
  dappResetPairing: () => call('dappResetPairing'),
  dappSessions: () => call<any[]>('dappSessions'),
  dappDisconnect: (origin: string) => call<any[]>('dappDisconnect', origin),
  dappPending: () => call<any[]>('dappPending'),
  dappApprove: (id: string, o?: { accountId?: string; env?: string }) => call('dappApprove', id, o),
  dappReject: (id: string) => call('dappReject', id),
  showExtensionFolder: () => call('showExtensionFolder'),
  winMinimize: () => call('winMinimize'),
  winToggleMaximize: () => call<boolean>('winToggleMaximize'),
  winClose: () => call('winClose'),
  openExplorer: (url: string) => call('openExplorer', url),
  onDapp: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('slint:dapp', h); return () => { ipcRenderer.removeListener('slint:dapp', h) } },
  onLocked: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('slint:locked', h); return () => { ipcRenderer.removeListener('slint:locked', h) } },
  onMaximized: (cb: (m: boolean) => void) => { const h = (_e: unknown, m: boolean) => cb(m); ipcRenderer.on('slint:maximized', h); return () => { ipcRenderer.removeListener('slint:maximized', h) } }
}
contextBridge.exposeInMainWorld('slint', api)
export type SlintApi = typeof api
