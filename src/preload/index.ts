import { contextBridge, ipcRenderer } from 'electron'

const call = async (ch: string, ...a: unknown[]) => {
  const r = await ipcRenderer.invoke(`slint:${ch}`, ...a)
  if (!r.ok) throw new Error(r.error)
  return r.value
}
const api = {
  status: () => call('status'),
  beginCreate: (words: 12 | 24) => call('beginCreate', words),
  finishCreate: (pw: string, confirm: Record<number, string>, name?: string) => call('finishCreate', pw, confirm, name),
  previewImport: (m: string, pass: string) => call('previewImport', m, pass),
  finishImport: (m: string, pass: string, pw: string, name?: string) => call('finishImport', m, pass, pw, name),
  unlock: (pw: string) => call('unlock', pw),
  lock: () => call('lock'),
  accounts: () => call('accounts'),
  addAccount: (f: string, n: string, name?: string) => call('addAccount', f, n, name),
  rename: (id: string, name: string) => call('rename', id, name),
  reorder: (ids: string[]) => call('reorder', ids),
  reveal: (pw: string) => call('reveal', pw),
  changePassword: (o: string, n: string) => call('changePassword', o, n),
  setIdleMinutes: (m: number) => call('setIdleMinutes', m),
  onLocked: (cb: () => void) => { const h = () => cb(); ipcRenderer.on("slint:locked", h); return () => { ipcRenderer.removeListener("slint:locked", h) } }
}
contextBridge.exposeInMainWorld('slint', api)
export type SlintApi = typeof api
