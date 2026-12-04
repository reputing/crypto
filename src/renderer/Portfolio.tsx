import { useMemo, useState } from 'react'
import { WifiOff, ArrowDownToLine, ArrowUpRight, Calendar, Check, ChevronDown, ChevronRight, EyeOff, Eye, ArrowDown, ArrowUp, GitFork, RefreshCw } from 'lucide-react'
import type { ActivityItem, AssetView, Env, HistoryView, PortfolioView, ActivityView } from '../shared/types'
import { fmtFiat, fmtPct, fmtUnits } from '../shared/format'
import { usePrefs, useT, type RangeKey } from './prefs'
import { groupAssets, type AssetGroup } from './assets'
import { Clasp } from './components/Clasp'
import { Charm } from './components/Charm'
import { Chart } from './components/Chart'
import { Menu } from './components/Menu'
import { TokenIcon } from './components/TokenIcon'

const RANGES: { k: RangeKey; days: number }[] = [{ k: '1D', days: 1 }, { k: '7D', days: 7 }, { k: '30D', days: 30 }, { k: '90D', days: 90 }, { k: '1Y', days: 365 }]
export const rangeDays = (k: RangeKey) => RANGES.find(r => r.k === k)!.days
const NET_LABEL: Record<Env, { name: string; detail: string }> = { mainnet: { name: 'Mainnet', detail: 'Bitcoin · Ethereum · Solana' }, testnet: { name: 'Testnet', detail: 'Testnet4 · Sepolia · Devnet' } }
export const HIDDEN = '••••••'
const fmtDay = (t: number, utc: boolean) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: utc ? 'UTC' : undefined })
export const fmtWhen = (t: number, utc: boolean) => {
  const o = { timeZone: utc ? 'UTC' as const : undefined }
  return `${new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...o })} · ${new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...o })}`
}

export interface PortfolioProps {
  pf: { data: PortfolioView | null; error: string | null; loading: boolean }
  act: { data: ActivityView | null; error: string | null; loading: boolean }
  history: { view: HistoryView | null; loading: boolean }
  custom: { from: number; to: number } | null
  setCustom: (c: { from: number; to: number } | null) => void
  preview: boolean
  onSend: () => void; onReceive: () => void; onRefresh: () => void
  onOpenAsset: (g: AssetGroup) => void; onOpenActivity: () => void; onOpenUnverified?: () => void
  online?: boolean
}

export function amountText(a: Pick<AssetView, 'balanceBase' | 'decimals' | 'dp' | 'symbol'>, hidden: boolean) {
  if (a.balanceBase === null) return 'Unavailable'
  return hidden ? HIDDEN : `${fmtUnits(a.balanceBase, a.decimals, a.dp)} ${a.symbol}`
}

function Balance({ pf, hidden, loading, error }: { pf: PortfolioView | null; hidden: boolean; loading: boolean; error: string | null }) {
  const { p } = usePrefs()
  if (!pf) return <><div className="bal skel" aria-busy={loading}>{error ? 'Unavailable' : '—'}</div></>
  if (pf.env === 'testnet') return <><div className="bal small">No market value</div><span className="chip warn">Test network</span></>
  if (pf.totalFiat === null) return <><div className="bal small">Prices unavailable</div><span className="chip warn">Balances shown in crypto</span></>
  return (
    <>
      <div className="bal" aria-label={hidden ? 'Balance hidden' : `Estimated total ${fmtFiat(pf.totalFiat, p.currency)}`}>{hidden ? HIDDEN : (pf.complete ? '' : '≥ ') + fmtFiat(pf.totalFiat, p.currency)}</div>
      {!pf.complete ? <span className="chip warn" title="Some assets or networks could not be priced or read, so this total is a lower bound.">Incomplete estimate</span>
        : pf.change24hPct !== null ? <span className={`chip ${pf.change24hPct >= 0 ? 'up' : 'down'}`}>{fmtPct(pf.change24hPct)} today</span> : <span className="chip">24h change unavailable</span>}
    </>
  )
}

export function PortfolioScreen(x: PortfolioProps) {
  const { p, set } = usePrefs(); const t = useT()
  const pf = x.pf.data
  const hidden = p.hideBalance
  const { groups: allGroups, unverified } = useMemo(() => groupAssets(pf?.assets ?? [], pf?.env ?? p.env), [pf, p.env])
  const shown = allGroups.filter(g => !g.members.every(m => p.hiddenAssets.includes(m.id)))
  const notOk = pf ? Object.values(pf.nets).filter(n => n.status !== 'ok') : []
  const offline = x.online === false || !!pf?.offline
  const asOf = pf?.fetchedAt
  const utc = x.preview
  const range = x.custom ? `${fmtDay(x.custom.from, utc)} – ${fmtDay(x.custom.to, utc)}` : (() => {
    const pts = x.history.view?.points; if (pts && pts.length > 1) return `${fmtDay(pts[0].t, utc)} – ${fmtDay(pts[pts.length - 1].t, utc)}`
    const to = utc ? Date.UTC(2026, 0, 31) : Date.now(); return `${fmtDay(to - rangeDays(p.range) * 86400000, utc)} – ${fmtDay(to, utc)}`
  })()
  const hv = x.history.view
  const days = x.custom ? Math.max(1, Math.round((x.custom.to - x.custom.from) / 86400000)) : rangeDays(p.range)
  const first = hv?.points[0]?.v, last = hv?.points[hv.points.length - 1]?.v
  const rangeDelta = first && last ? ((last - first) / first) * 100 : null
  const delta = pf?.change24hPct ?? rangeDelta  // reference shows today's change next to the value; fall back to the range change when 24h is unknown

  return (
    <div className="stage">
      <section className="panel panel-left" aria-label="Portfolio">
        {p.clasp && <Clasp/>}
        <div className="pl-head">
          <Menu label="Network" className="net" trigger={open => (<><GitFork size={20} strokeWidth={1.5} style={{ transform: 'scaleY(-1)' }}/><span>{NET_LABEL[p.env].name}</span><ChevronDown size={17} strokeWidth={1.8} className={open ? 'flip' : ''}/></>)}>
            {close => (['mainnet', 'testnet'] as Env[]).map(e => (
              <button key={e} role="menuitemradio" aria-checked={p.env === e} className="mi" onClick={() => { set({ env: e }); close() }}>
                <span><b>{NET_LABEL[e].name}</b><small>{NET_LABEL[e].detail}</small></span>{p.env === e && <Check size={16}/>}
              </button>))}
          </Menu>
          <div className="sp"/>
          {p.env === 'testnet' && <span className="pill test">TEST NETWORK · no real value</span>}
          {!x.preview && <button className="icon-btn" aria-label="Refresh balances" title="Refresh" onClick={x.onRefresh} disabled={x.pf.loading}><RefreshCw size={16} className={x.pf.loading ? 'spin' : ''}/></button>}
          <button className="toggle" role="switch" aria-checked={hidden} onClick={() => set({ hideBalance: !hidden })}>
            {hidden ? <Eye size={20} strokeWidth={1.6}/> : <EyeOff size={20} strokeWidth={1.6}/>}<span>{t('Hide balance')}</span><i className="sw"><b/></i>
          </button>
        </div>
        <h1 className="pl-title">{t('Portfolio')}</h1>
        <div className="pl-bal">
          <Balance pf={pf} hidden={hidden} loading={x.pf.loading} error={x.pf.error}/>
          <div className="actions">
            <button className="btn-send" onClick={x.onSend}><ArrowUpRight size={19} strokeWidth={1.9}/>{t('Send')}</button>
            <button className="btn-recv" onClick={x.onReceive}><ArrowDownToLine size={19} strokeWidth={1.9}/>{t('Receive')}</button>
          </div>
        </div>
        {(offline || notOk.length > 0 || x.pf.error) && !x.preview && (
          <div className="stale-note" role="status">
            <WifiOff size={14}/>
            <span>{offline ? 'No connection.' : notOk.length ? `Could not reach ${notOk.map(n => n.label).slice(0, 3).join(', ')}${notOk.length > 3 ? ` and ${notOk.length - 3} more` : ''}.` : 'Could not refresh.'} Showing last known balances{asOf ? ` from ${new Date(asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}. Retrying automatically.</span>
            <button className="linkish" onClick={x.onRefresh}>Retry now</button>
          </div>)}

        <div className="card chart-card">
          <div className="cc-head">
            <div>
              <div className="cc-title">{t(hv?.kind === 'market' ? 'Market price' : hv?.kind === 'chain' ? 'Balance history (on-chain)' : 'Balance history')}</div>
              <div className="cc-val"><span>{hidden ? HIDDEN : last !== undefined ? fmtFiat(last, p.currency) : pf?.totalFiat != null ? fmtFiat(pf.totalFiat, p.currency) : '—'}</span>{delta !== null && <em className={delta >= 0 ? 'up' : 'down'} title={pf?.change24hPct != null ? 'Change in the last 24 hours' : 'Change over the selected range'}>{fmtPct(delta)}</em>}</div>
            </div>
            <div className="cc-ctrl">
              <div className="seg" role="radiogroup" aria-label="Chart range">
                {RANGES.map(r => <button key={r.k} role="radio" aria-checked={!x.custom && p.range === r.k} className={!x.custom && p.range === r.k ? 'on' : ''} onClick={() => { x.setCustom(null); set({ range: r.k }) }}>{r.k}</button>)}
              </div>
              <DatePicker label={range} utc={utc} custom={x.custom} setCustom={x.setCustom}/>
            </div>
          </div>
          <div className={`cc-plot${hv?.kind === 'chain' && hv.note && hv.points.length >= 2 ? ' has-note' : ''}`}>
            {hv && hv.points.length >= 2
              ? <Chart points={hv.points} hidden={hidden} currency={p.currency} style={p.chartStyle} fill={p.chartFill} rangeDays={days} utc={utc} label={`Balance history for ${range}`}/>
              : <div className="chart-empty"><b>{x.history.loading ? 'Loading history…' : 'Not enough history yet'}</b><span>{hv?.note ?? ''}</span></div>}
          </div>
          {hv?.kind === 'chain' && hv.note && hv.points.length >= 2 && <small className="cc-note" title={hv.note}>{hv.note}</small>}
        </div>

        <div className="assets-head"><h2>Assets</h2><span className="muted num">{shown.length} asset{shown.length === 1 ? '' : 's'}{'\u00a0\u00a0•\u00a0\u00a0'}{hidden ? HIDDEN : pf?.totalFiat != null ? (pf.complete ? '' : '≥ ') + fmtFiat(pf.totalFiat, p.currency) : 'No value'}</span></div>
        <div className="assets-list" role="list">
          {shown.map(g => (
            <button key={g.key} role="listitem" className="arow" onClick={() => x.onOpenAsset(g)} aria-label={`${g.name}, open details`}>
              <span className="a-id"><TokenIcon asset={g.icon}/><span className="a-name"><b>{g.name}</b><small>{g.symbol}{g.members.length > 1 ? ` · ${g.members.filter(m => m.balanceBase && m.balanceBase !== '0').length || 1} network${g.members.filter(m => m.balanceBase && m.balanceBase !== '0').length > 1 ? 's' : ''}` : !g.native ? ` · ${g.icon.chainLabel}` : ''}</small></span></span>
              <span className="a-amt"><b className="num">{g.balance === null ? 'Unavailable' : hidden ? HIDDEN : g.fiat !== null ? (g.partial ? '≥ ' : '') + fmtFiat(g.fiat, p.currency) : '—'}</b><small className="num">{g.balance === null ? 'Could not read balance' : hidden ? HIDDEN : (g.partial ? '≥ ' : '') + fmtUnits(g.balance.base, g.balance.decimals, g.dp) + ' ' + g.symbol}{g.stale && !hidden ? ' · last known' : ''}</small></span>
              <span className="a-pct num">{g.allocation !== null ? `${g.allocation.toFixed(1)}%` : '—'}</span>
              <ChevronRight size={20} strokeWidth={1.7} className="a-chev"/>
            </button>
          ))}
          {unverified.length > 0 && x.onOpenUnverified && <button className="arow unv" onClick={x.onOpenUnverified}><span className="a-id"><span className="unv-ic" aria-hidden="true">?</span><span className="a-name"><b>{unverified.length} unverified token{unverified.length === 1 ? '' : 's'}</b><small>Received on your addresses. Not checked by Slint.</small></span></span><span/><span/><ChevronRight size={20} strokeWidth={1.7} className="a-chev"/></button>}
          {!shown.length && <div className="empty-note">{x.pf.loading ? 'Loading balances…' : 'No assets to show.'}</div>}
        </div>
      </section>

      <aside className="panel panel-right" aria-label="Activity">
        {p.charm && <Charm/>}
        <h2 className="pr-title">Activity</h2>
        <div className="pr-sub">{t('Recent transactions')}</div>
        <ul className="tx-list">
          {(x.act.data?.items ?? []).slice(0, 5).map(i => <TxRow key={i.id} i={i} hidden={hidden} utc={utc}/>)}
        </ul>
        {!x.act.data?.items.length && <div className="empty-note tight">{x.act.loading ? 'Loading activity…' : 'No transactions yet.'}</div>}
        {(x.act.data?.notes ?? []).slice(0, 1).map(n => <div key={n} className="note">{n}</div>)}
        <button className="viewall" onClick={x.onOpenActivity}>{t('View all activity')}<ChevronRight size={19} strokeWidth={1.7}/></button>
      </aside>
    </div>
  )
}

export function TxRow({ i, hidden, utc }: { i: ActivityItem; hidden: boolean; utc: boolean }) {
  const { p } = usePrefs()
  const inn = i.direction === 'in'
  const short = fmtUnits(i.amountBase, i.decimals, Math.min(i.dp, 4))
  // "(unverified)" is a status, not part of the symbol: keeping it in the amount made rows overflow into the icon.
  const unv = /\s*\(unverified\)\s*$/i.test(i.symbol); const sym = i.symbol.replace(/\s*\(unverified\)\s*$/i, '')
  const amt = `${inn ? '+' : '−'}${short.startsWith('<') ? fmtUnits(i.amountBase, i.decimals, Math.min(i.dp, 8)) : short} ${sym}`
  const bad = i.status === 'failed' || i.status === 'unknown'
  return (
    <li className="tx">
      <span className={`tx-ic ${inn ? 'in' : 'out'}`}>{inn ? <ArrowDown size={22} strokeWidth={1.8}/> : <ArrowUp size={22} strokeWidth={1.8}/>}</span>
      <span className="tx-main"><b>{inn ? 'Received' : 'Sent'}{i.status !== 'confirmed' && <em className={`st ${bad ? 'bad' : ''}`}>{i.status}</em>}</b><small>{fmtWhen(i.at, utc)}</small></span>
      <span className="tx-amt"><b className={`num ${inn ? 'up' : 'down'}`}>{hidden ? HIDDEN : amt}</b><small className="num">{hidden ? HIDDEN : i.fiat !== null ? `${inn ? '+' : '−'}${fmtFiat(i.fiat, p.currency)}` : (unv ? 'Unverified token' : i.status === 'confirmed' ? 'Confirmed' : i.status)}</small></span>
    </li>
  )
}

function DatePicker({ label, custom, setCustom, utc }: { label: string; custom: { from: number; to: number } | null; setCustom: (c: { from: number; to: number } | null) => void; utc: boolean }) {
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
  const [a, setA] = useState(custom ? iso(custom.from) : ''); const [b, setB] = useState(custom ? iso(custom.to) : '')
  const bad = !a || !b || a > b
  return (
    <Menu label="Date range" align="right" className="date" trigger={open => (<><Calendar size={17} strokeWidth={1.6}/><span>{label}</span><ChevronDown size={14} strokeWidth={1.8} className={open ? 'flip' : ''}/></>)}>
      {close => (
        <form className="date-pop" onSubmit={e => { e.preventDefault(); if (bad) return; setCustom({ from: Date.parse(a + 'T00:00:00' + (utc ? 'Z' : '')), to: Date.parse(b + 'T23:59:59' + (utc ? 'Z' : '')) }); close() }}>
          <label>From<input type="date" value={a} onChange={e => setA(e.target.value)}/></label>
          <label>To<input type="date" value={b} onChange={e => setB(e.target.value)}/></label>
          <div className="row"><button className="btn-recv sm" type="submit" disabled={bad}>Apply</button><button type="button" className="linkish" onClick={() => { setCustom(null); close() }}>Use preset</button></div>
        </form>
      )}
    </Menu>
  )
}
