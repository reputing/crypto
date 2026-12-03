import { contextBridge, ipcRenderer } from 'electron'
import type { Channel } from '../main/ipc'
import type { UpdateState } from '../main/updater'
import type { ActivityView, Currency, Env, HistoryView, PortfolioView, SendReview, SwapReview, SwapStatus, SwapToken } from '../shared/types'
export interface IncomingEvent { risk?: RiskRating; assetId: string; network: string; networkLabel: string; symbol: string; name: string; amount: string; unverified: boolean; title: string; body: string }
export interface RiskRating { level: 'low' | 'medium' | 'high' | 'unknown'; reasons: string[]; good: string[]; sources: string[]; checkedAt: number }
export interface Profile { name: string; avatar: { kind: 'preset'; id: string } | { kind: 'image'; dataUrl: string } }
export interface Contact { id: string; name: string; family: string; network: Env; address: string; note?: string }
export interface CustomToken { net: string; address: string; symbol: string; name: string; decimals: number }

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
  finishImport: (m: string, pass: string, pw: string, name?: string, tonVariant?: string) => call('finishImport', m, pass, pw, name, tonVariant),
  unlock: (pw: string) => call('unlock', pw),
  lock: () => call('lock'),
  accounts: () => call('accounts'),
  addAccount: (f: string, n: string, name?: string, variant?: string) => call('addAccount', f, n, name, variant),
  rename: (id: string, name: string) => call('rename', id, name),
  reorder: (ids: string[]) => call('reorder', ids),
  addWatch: (f: string, n: string, addr: string, name: string) => call('addWatch', f, n, addr, name),
  reveal: (pw: string) => call<{ mnemonic: string; passphraseUsed: boolean }>('reveal', pw),
  changePassword: (o: string, n: string) => call('changePassword', o, n),
  setIdleMinutes: (m: number) => call('setIdleMinutes', m),
  portfolio: (env: Env, cur: Currency, force?: boolean, net?: string) => call<PortfolioView>('portfolio', env, cur, force, net),
  portfolioCached: (env: Env, cur: Currency) => call<PortfolioView>('portfolioCached', env, cur),
  netHealth: () => call<Record<string, { url: string; fails: number; cooldownUntil: number; lastOk: number; latencyMs: number }[]>>('netHealth'),
  settingsGet: () => call<{ riskScan: boolean }>('settingsGet'),
  settingsSet: (x: { riskScan?: boolean }) => call<{ riskScan: boolean }>('settingsSet', x),
  riskRate: (items: { net: string; address: string }[]) => call<Record<string, RiskRating> | null>('riskRate', items),
  networks: () => call<{ key: string; family: string; env: Env; label: string; symbol: string; chainId: number | null }[]>('networks'),
  removeAccount: (id: string) => call<any[]>('removeAccount', id),
  revealKey: (pw: string, id: string) => call<{ account: string; address: string; format: string; value: string }>('revealKey', pw, id),
  exportAddresses: (env: Env, net?: string) => call<string | null>('exportAddresses', env, net),
  exportTransactions: (env: Env, net?: string, symbol?: string) => call<string | null>('exportTransactions', env, net, symbol),
  profileGet: () => call<Profile>('profileGet'),
  profileSet: (p: Profile) => call<Profile>('profileSet', p),
  pickAvatar: () => call<string | null>('pickAvatar'),
  pickBackground: () => call<string | null>('pickBackground'),
  saveBackground: (dataUrl: string) => call('saveBackground', dataUrl),
  getBackground: () => call<string | null>('getBackground'),
  clearBackground: () => call('clearBackground'),
  contacts: () => call<Contact[]>('contacts'),
  contactSave: (c: Omit<Contact, 'id'> & { id?: string }) => call<Contact[]>('contactSave', c),
  contactDelete: (id: string) => call<Contact[]>('contactDelete', id),
  customTokens: () => call<CustomToken[]>('customTokens'),
  customTokenAdd: (net: string, address: string) => call<CustomToken[]>('customTokenAdd', net, address),
  customTokenRemove: (net: string, address: string) => call<CustomToken[]>('customTokenRemove', net, address),
  rpcGet: () => call<Record<string, string>>('rpcGet'),
  rpcSet: (net: string, url: string | null) => call<Record<string, string>>('rpcSet', net, url),
  backupExport: (pw: string, prefsJson: string) => call<string | null>('backupExport', pw, prefsJson),
  backupImport: (pw: string) => call<{ accounts: any[]; prefs: unknown } | null>('backupImport', pw),
  keyPreview: (key: string, hint: 'auto' | 'evm' | 'solana') => call<{ family: string; format: string; notes: string[]; candidates: { family: string; network: string; address: string; existing: boolean }[] }>('keyPreview', key, hint),
  keyImport: (key: string, name: string, hint: 'auto' | 'evm' | 'solana') => call<any[]>('keyImport', key, name, hint),
  tonPreview: (words: string) => call<{ variant: 'v4r2' | 'v5r1'; address: string }[]>('tonPreview', words),
  tonImport: (words: string, variant: 'v4r2' | 'v5r1', name: string) => call<any[]>('tonImport', words, variant, name),
  history: (env: Env, cur: Currency, from: number, to: number) => call<HistoryView>('history', env, cur, from, to),
  marketHistory: (ticker: string, cur: Currency, days: number) => call<HistoryView>('marketHistory', ticker, cur, days),
  activity: (env: Env) => call<ActivityView>('activity', env),
  reconcile: () => call('reconcile'),
  prepareSend: (p: { accountId: string; assetId: string; to: string; amount: string; speed?: 'slow' | 'normal' | 'fast'; memo?: string }) => call<SendReview>('prepareSend', p),
  prepareReplace: (hash: string, mode: 'speedup' | 'cancel') => call<SendReview>('prepareReplace', hash, mode),
  confirmSend: (id: string) => call<{ hash: string; explorerUrl: string }>('confirmSend', id),
  cancelSend: (id: string) => call('cancelSend', id),
  updateGet: () => call<UpdateState>('updateGet'),
  updateCheck: () => call<UpdateState>('updateCheck'),
  updateDownload: () => call<UpdateState>('updateDownload'),
  updateInstall: () => call('updateInstall'),
  updateAuto: (v: boolean) => call<UpdateState>('updateAuto', v),
  onUpdate: (cb: (s: UpdateState) => void) => { const h = (_e: unknown, s: UpdateState) => cb(s); ipcRenderer.on('slint:update', h); return () => { ipcRenderer.removeListener('slint:update', h) } },
  swapNetworks: () => call<{ key: string; label: string }[]>('swapNetworks'),
  swapTokens: (net: string) => call<SwapToken[]>('swapTokens', net),
  swapQuote: (p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }) => call<SwapReview>('swapQuote', p),
  swapConfirm: (id: string) => call<{ id: string }>('swapConfirm', id),
  swapStatus: (id: string) => call<SwapStatus>('swapStatus', id),
  swapCancel: (id: string) => call('swapCancel', id),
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
  onIncoming: (cb: (e: IncomingEvent) => void) => { const h = (_e: unknown, p: IncomingEvent) => cb(p); ipcRenderer.on('slint:incoming', h); return () => { ipcRenderer.removeListener('slint:incoming', h) } },
  onDapp: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('slint:dapp', h); return () => { ipcRenderer.removeListener('slint:dapp', h) } },
  onLocked: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('slint:locked', h); return () => { ipcRenderer.removeListener('slint:locked', h) } },
  onMaximized: (cb: (m: boolean) => void) => { const h = (_e: unknown, m: boolean) => cb(m); ipcRenderer.on('slint:maximized', h); return () => { ipcRenderer.removeListener('slint:maximized', h) } }
}
contextBridge.exposeInMainWorld('slint', api)
export type SlintApi = typeof api
