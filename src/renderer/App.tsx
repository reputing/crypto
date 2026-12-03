import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AssetView, Env } from '../shared/types'
import { PrefsProvider, usePrefs } from './prefs'
import { Background } from './components/Background'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './Sidebar'
import { PortfolioScreen, rangeDays } from './Portfolio'
import { AccountsPage, ActivityPage, CustomizePage, SecurityPage } from './pages'
import { AssetDetail, AssetsPage } from './assetpages'
import { groupAssets, unverifiedAsGroup, type AssetGroup } from './assets'
import { ReceiveDialog, SendDialog } from './dialogs'
import { ConnectionsPage, DappApproval, usePending } from './dappui'
import { Create, Import, Unlock, Welcome } from './auth'
import { CoinsPage } from './coins'
import { ShopPage } from './shop'
import { SubWalletsPage, WatchPage } from './moneyui'
import { PeoplePage } from './peopleui'
import { CollectiblesPage } from './collectiblesui'
import { BridgePage } from './bridgeui'
import { EarnPage } from './earnui'
import { BuyPage } from './buyui'
import { PnlPage } from './pnlui'
import { AddressBookPage } from './settingsui'
import { SwapPage } from './swap'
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
      <Background active={unlocked}/>
      <TitleBar showSidebarToggle={false} label={info.preview === 'on' ? 'Preview data · not your wallet' : undefined}/>
      {body}
    </div>
  )
}

interface Toast { id: number; title: string; body: string; assetId?: string }
function Wallet({ preview, clean, accts, setAccts, onLock }: { preview: boolean; clean: boolean; accts: Acct[]; setAccts: (a: Acct[]) => void; onLock: () => void }) {
  const { p } = usePrefs()
  const [page, setPage] = useState('portfolio')
  const [groupKey, setGroupKey] = useState<string | null>(null)
  const [dlg, setDlg] = useState<null | { kind: 'send' | 'receive' | 'move'; asset: AssetView | null; members?: AssetView[]; to?: string }>(null)
  const [custom, setCustom] = useState<{ from: number; to: number } | null>(null)
  const [networks, setNetworks] = useState<{ key: string; family: string; env: Env; label: string; symbol: string; chainId: number | null }[]>([])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [riskOn, setRiskOnState] = useState(false)
  useEffect(() => { if (!preview) void window.slint.settingsGet().then(s => setRiskOnState(s.riskScan)).catch(() => {}) }, [preview])
  const setRiskOn = (v: boolean) => { setRiskOnState(v); void window.slint.settingsSet({ riskScan: v }).catch(() => setRiskOnState(!v)) }
  const d = useWalletData(p.env, p.currency, preview, true)
  const h = useHistory(p.env, p.currency, preview, page === 'portfolio', rangeDays(p.range), custom, 0)
  const dp = usePending(!preview)
  useEffect(() => { if (!preview) void window.slint.networks().then(setNetworks).catch(() => {}) }, [preview])
  // incoming funds: toast in the app + refresh now (the OS notification is raised by the privileged process)
  useEffect(() => {
    if (preview) return
    return window.slint.onIncoming(e => {
      const id = Date.now() + Math.random(); setToasts(t => [...t.slice(-3), { id, title: e.title, body: e.body, assetId: e.assetId }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 9000)
      void d.refresh(true)
    })
  }, [preview, d.refresh])
  const pending = (d.act.data?.items ?? []).filter(i => i.status === 'pending' || i.status === 'unknown').length
  const assets = d.pf.data?.assets ?? []
  const grouped = useMemo(() => groupAssets(assets, p.env), [assets, p.env])
  const openGroup: AssetGroup | null = useMemo(() => (groupKey ? grouped.groups.find(g => g.key === groupKey) ?? (grouped.unverified.find(a => a.id === groupKey) ? unverifiedAsGroup(grouped.unverified.find(a => a.id === groupKey)!) : null) : null), [grouped, groupKey])
  const go = (pg: string) => { setPage(pg); setGroupKey(null) }
  void clean
  const detail = openGroup && (
    <AssetDetail riskOn={riskOn} group={openGroup} accounts={accts} activity={d.act.data?.items ?? []} env={p.env} preview={preview} utc={preview} onBack={() => setGroupKey(null)}
      onSend={m => setDlg({ kind: 'send', asset: m })} onReceive={m => setDlg({ kind: 'receive', asset: m, members: openGroup.members })} onMove={m => setDlg({ kind: 'move', asset: m })} onRefreshNet={net => void d.refresh(true, net)}/>)
  let main: React.ReactNode
  if ((page === 'portfolio' || page === 'assets') && detail) main = detail
  else if (page === 'portfolio') main = <PortfolioScreen pf={d.pf} act={d.act} history={h} custom={custom} setCustom={setCustom} preview={preview} online={d.online}
    onSend={() => setDlg({ kind: 'send', asset: null })} onReceive={() => setDlg({ kind: 'receive', asset: null })} onRefresh={() => void d.refresh(true)}
    onOpenAsset={g => setGroupKey(g.key)} onOpenActivity={() => go('activity')} onOpenUnverified={() => go('assets')}/>
  else if (page === 'assets') main = <AssetsPage pf={d.pf} onOpen={g => setGroupKey(g.key)} onRefresh={() => void d.refresh(true)} preview={preview} networks={networks} onAdded={() => void d.refresh(true)} riskOn={riskOn} setRiskOn={setRiskOn}/>
  else if (page === 'coins') main = <CoinsPage accts={accts} env={p.env} preview={preview} onReceive={(a, m) => setDlg({ kind: 'receive', asset: a, members: m })}/>
  else if (page === 'shop') main = <ShopPage preview={preview}/>
  else if (page === 'pnl') main = <PnlPage preview={preview} currency={p.currency}/>
  else if (page === 'buy') main = <BuyPage accts={accts} preview={preview}/>
  else if (page === 'earn') main = <EarnPage preview={preview} onStake={(f, t) => { localStorage.setItem('slint.swap.prefill', JSON.stringify({ from: f, to: t })); go('swap') }}/>
  else if (page === 'bridge') main = <BridgePage accts={accts} assets={assets} env={p.env} preview={preview} onChanged={() => void d.refresh(true)}/>
  else if (page === 'subwallets') main = <SubWalletsPage accts={accts} assets={assets} env={p.env} preview={preview} onChanged={() => void d.refresh(true)}/>
  else if (page === 'collectibles') main = <CollectiblesPage preview={preview} onSent={() => void d.refresh(true)}/>
  else if (page === 'people') main = <PeoplePage accts={accts} preview={preview} onWatched={setAccts} onTip={(fam, to) => { const a = assets.find(x => x.chain === fam && x.native && networks.find(n => n.key === x.network)?.env === 'mainnet') ?? null; setDlg({ kind: 'send', asset: a, to }) }}/>
  else if (page === 'watch') main = <WatchPage preview={preview}/>
  else if (page === 'swap') main = <SwapPage accts={accts} assets={assets} env={p.env} preview={preview} onChanged={() => void d.refresh(true)}/>
  else if (page === 'activity') main = <ActivityPage act={d.act} onRefresh={() => void d.refresh(true)} preview={preview} utc={preview}/>
  else if (page === 'contacts') main = <AddressBookPage preview={preview} onSend={c => { const a = assets.find(x => x.chain === c.family && x.native && networks.find(n => n.key === x.network)?.env === c.network) ?? null; setDlg({ kind: 'send', asset: a, to: c.address }) }}/>
  else if (page === 'accounts') main = <AccountsPage accts={accts} setAccts={setAccts} env={p.env} preview={preview}/>
  else if (page === 'connections') main = <ConnectionsPage preview={preview}/>
  else if (page === 'customize') main = <CustomizePage preview={preview}/>
  else main = <SecurityPage preview={preview} setAccts={setAccts} onLock={onLock} riskOn={riskOn} setRiskOn={setRiskOn}/>
  return (
    <>
      <Sidebar page={page} setPage={go} pending={pending} onLock={onLock} locked={false} preview={preview}/>
      <div className="app-main" key={page + (groupKey ?? '')}>{main}</div>
      <div className="toasts" aria-live="polite">{toasts.map(t => (
        <div className="toast" role="status" key={t.id}><b>{t.title}</b><span>{t.body}</span><button className="linkish" onClick={() => { const g = grouped.groups.find(x => x.members.some(m => m.id === t.assetId)); if (g) { setPage('portfolio'); setGroupKey(g.key) } setToasts(x => x.filter(y => y.id !== t.id)) }}>View</button></div>))}</div>
      {dp.list[0] && <DappApproval key={dp.list[0].id} p={dp.list[0]} onDone={dp.refresh}/>}
      {dlg?.kind === 'receive' && <ReceiveDialog accounts={accts} env={p.env} asset={dlg.asset} members={dlg.members} preview={preview} onClose={() => setDlg(null)}/>}
      {(dlg?.kind === 'send' || dlg?.kind === 'move') && <SendDialog accounts={accts} assets={assets} env={p.env} initial={dlg.asset} prefillTo={dlg.to} mode={dlg.kind === 'move' ? 'move' : 'send'} preview={preview} onClose={() => setDlg(null)} onSent={() => void d.refresh(true)}/>}
    </>
  )
}
