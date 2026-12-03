import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AssetView } from '../shared/types'
import { PrefsProvider, usePrefs } from './prefs'
import { Background } from './components/Background'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './Sidebar'
import { PortfolioScreen, rangeDays } from './Portfolio'
import { AccountsPage, ActivityPage, AssetDetail, AssetsPage, CustomizePage, SecurityPage } from './pages'
import { ReceiveDialog, SendDialog } from './dialogs'
import { ConnectionsPage, DappApproval, usePending } from './dappui'
import { Create, Import, Unlock, Welcome } from './auth'
import { useHistory, useWalletData } from './data'
import type { Acct } from './types'

type Info = { preview: 'off' | 'on' | 'clean'; platform: string }
type Status = { hasVault: boolean; unlocked: boolean; vaultName: string }

export function App() {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => { void window.slint.appInfo().then(setInfo) }, [])
  if (!info) return null
  return <PrefsProvider><Root info={info}/></PrefsProvider>
}

function Root({ info }: { info: Info }) {
  const preview = info.preview !== 'off'
  const { p, set } = usePrefs()
  const [st, setSt] = useState<Status | null>(null)
  const [accts, setAccts] = useState<Acct[]>([])
  const [mode, setMode] = useState<'welcome' | 'create' | 'import'>('welcome')
  const refreshStatus = useCallback(async () => {
    const s = await window.slint.status(); setSt(s)
    if (s.unlocked) setAccts(await window.slint.accounts())
  }, [])
  useEffect(() => { if (preview) return; void refreshStatus(); return window.slint.onLocked(() => { setAccts([]); setMode('welcome'); void window.slint.status().then(setSt) }) }, [preview, refreshStatus])
  const enter = (a: Acct[]) => { setAccts(a); setMode('welcome'); void window.slint.status().then(setSt) }

  // Ctrl/Cmd+B cycles the sidebar between hidden, icons and full.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); set({ sidebar: p.sidebar === 'hidden' ? 'rail' : p.sidebar === 'rail' ? 'expanded' : 'hidden' }) } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [p.sidebar, set])

  const unlocked = preview || !!st?.unlocked
  let body: React.ReactNode
  if (!preview && !st) body = null
  else if (unlocked) body = <Wallet preview={preview} clean={info.preview === 'clean'} accts={accts} setAccts={setAccts} onLock={async () => { await window.slint.lock(); setAccts([]); setMode('welcome'); void window.slint.status().then(setSt) }}/>
  else if (mode === 'create') body = <Create onDone={enter} back={() => setMode('welcome')}/>
  else if (mode === 'import') body = <Import onDone={enter} back={() => setMode('welcome')} replacing={!!st?.hasVault}/>
  else if (st?.hasVault) body = <Unlock name={st.vaultName} onDone={enter} onRecover={() => setMode('import')}/>
  else body = <Welcome onCreate={() => setMode('create')} onImport={() => setMode('import')}/>
  return (
    <div className="app">
      <Background/>
      <TitleBar showSidebarToggle={false} label={info.preview === 'on' ? 'Preview data · not your wallet' : undefined}/>
      {body}
    </div>
  )
}

function Wallet({ preview, clean, accts, setAccts, onLock }: { preview: boolean; clean: boolean; accts: Acct[]; setAccts: (a: Acct[]) => void; onLock: () => void }) {
  const { p } = usePrefs()
  const [page, setPage] = useState('portfolio')
  const [assetId, setAssetId] = useState<string | null>(null)
  const [dlg, setDlg] = useState<null | { kind: 'send' | 'receive'; asset: AssetView | null }>(null)
  const [custom, setCustom] = useState<{ from: number; to: number } | null>(null)
  const d = useWalletData(p.env, p.currency, preview, true)
  const h = useHistory(p.env, p.currency, preview, page === 'portfolio', rangeDays(p.range), custom, 0)
  const dp = usePending(!preview)
  const pending = (d.act.data?.items ?? []).filter(i => i.status === 'pending' || i.status === 'unknown').length
  const assets = d.pf.data?.assets ?? []
  const open = useMemo(() => assets.find(a => a.id === assetId) ?? null, [assets, assetId])
  const go = (pg: string) => { setPage(pg); setAssetId(null) }
  // hidden assets disappear from the portfolio list only (totals stay honest)
  const pfView = useMemo(() => (d.pf.data ? { ...d.pf, data: { ...d.pf.data, assets: d.pf.data.assets.filter(a => !p.hiddenAssets.includes(a.id)) } } : d.pf), [d.pf, p.hiddenAssets])
  void clean
  let main: React.ReactNode
  if (page === 'portfolio' && assetId && open) main = <AssetDetail asset={open} accounts={accts} activity={d.act.data?.items ?? []} env={p.env} preview={preview} utc={preview} onBack={() => setAssetId(null)} onSend={() => setDlg({ kind: 'send', asset: open })} onReceive={() => setDlg({ kind: 'receive', asset: open })}/>
  else if (page === 'portfolio') main = <PortfolioScreen pf={pfView} act={d.act} history={h} custom={custom} setCustom={setCustom} preview={preview}
    onSend={() => setDlg({ kind: 'send', asset: null })} onReceive={() => setDlg({ kind: 'receive', asset: null })} onRefresh={() => void d.refresh(true)}
    onOpenAsset={a => setAssetId(a.id)} onOpenActivity={() => go('activity')}/>
  else if (page === 'assets' && assetId && open) main = <AssetDetail asset={open} accounts={accts} activity={d.act.data?.items ?? []} env={p.env} preview={preview} utc={preview} onBack={() => setAssetId(null)} onSend={() => setDlg({ kind: 'send', asset: open })} onReceive={() => setDlg({ kind: 'receive', asset: open })}/>
  else if (page === 'assets') main = <AssetsPage pf={d.pf} onOpen={a => setAssetId(a.id)} onRefresh={() => void d.refresh(true)} preview={preview}/>
  else if (page === 'activity') main = <ActivityPage act={d.act} onRefresh={() => void d.refresh(true)} preview={preview} utc={preview}/>
  else if (page === 'accounts') main = <AccountsPage accts={accts} setAccts={setAccts} env={p.env} preview={preview}/>
  else if (page === 'connections') main = <ConnectionsPage preview={preview}/>
  else if (page === 'customize') main = <CustomizePage/>
  else main = <SecurityPage preview={preview} onLock={onLock}/>
  return (
    <>
      <Sidebar page={page} setPage={go} pending={pending} onLock={onLock} locked={false} preview={preview}/>
      <div className="app-main" key={page + (assetId ?? '')}>{main}</div>
      {dp.list[0] && <DappApproval key={dp.list[0].id} p={dp.list[0]} onDone={dp.refresh}/>}
      {dlg?.kind === 'receive' && <ReceiveDialog accounts={accts} env={p.env} asset={dlg.asset} preview={preview} onClose={() => setDlg(null)}/>}
      {dlg?.kind === 'send' && <SendDialog accounts={accts} assets={assets} env={p.env} initial={dlg.asset} preview={preview} onClose={() => setDlg(null)} onSent={() => void d.refresh(true)}/>}
    </>
  )
}
