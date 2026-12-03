import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, Trash2 } from 'lucide-react'
import type { AssetView, Env, SubPlan, SubResult, SubView } from '../shared/types'
import { fmtFiat, fmtUnits } from '../shared/format'
import { VERIFIED } from '../core/tokens'
import { NETS } from '../core/networks'
import { Field, PageHead } from './components/ui'
import { usePrefs } from './prefs'
import type { WatchState } from '../preload'
import type { Acct } from './types'

const txt = (v: string | null, d: number, sym: string) => (v === null ? 'unknown' : `${fmtUnits(v, d, Math.min(d, 6))} ${sym}`)

// ------------------------------------------------------------------ Sub-wallets
/**
 * One main account, smaller accounts that each keep a target amount. "Top up" fills what is missing from the main account;
 * "Collect back" sends everything home. Only your own accounts are ever the destination, and each move is an ordinary,
 * guarded send. Amounts are recomputed from fresh balances at the moment you press the button.
 */
export function SubWalletsPage({ accts, assets, env, preview, onChanged }: { accts: Acct[]; assets: AssetView[]; env: Env; preview: boolean; onChanged: () => void }) {
  const [plans, setPlans] = useState<SubPlan[]>([]); const [sel, setSel] = useState(''); const [view, setView] = useState<SubView | null>(null)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [results, setResults] = useState<SubResult[] | null>(null); const [confirm, setConfirm] = useState<'topup' | 'collect' | null>(null)
  const load = useCallback(() => void window.slint.subList().then(p => { setPlans(p); setSel(s => (p.some(x => x.id === s) ? s : p[0]?.id ?? '')) }).catch(e => setErr((e as Error).message)), [])
  useEffect(() => { if (!preview) load() }, [preview, load])
  const refresh = useCallback(() => { if (!sel) { setView(null); return } setErr(''); void window.slint.subView(sel).then(setView).catch(e => { setView(null); setErr((e as Error).message) }) }, [sel])
  useEffect(() => { setResults(null); setConfirm(null); if (!preview) refresh() }, [sel, preview, refresh])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Sub-wallets"/><div className="notice">Not available in preview mode.</div></div></div>
  const run = async (mode: 'topup' | 'collect') => { setBusy(true); setErr(''); setConfirm(null); try { setResults(await window.slint.subRun(sel, mode)); onChanged(); refresh() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Sub-wallets" sub="A main wallet with smaller wallets that each keep a target amount. Top them up or collect everything back in one go."/>
      {plans.length > 1 && <Field label="Plan"><select value={sel} onChange={e => setSel(e.target.value)}>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      {view && <>
        <div className="list-row"><div className="grow"><b>{view.plan.name}</b><small>Main: {view.main.name} · {txt(view.main.balanceBase, view.decimals, view.symbol)} on {view.networkLabel}</small></div>
          <button className="ghost-btn" onClick={() => void window.slint.subDelete(view.plan.id).then(p => { setPlans(p); setSel(p[0]?.id ?? '') })}><Trash2 size={15}/>Delete plan</button></div>
        {view.lines.map(l => (
          <div className="list-row" key={l.accountId}><div className="grow"><b>{l.name}</b><small>Holds {txt(l.balanceBase, view.decimals, view.symbol)} · target {txt(l.targetBase, view.decimals, view.symbol)}</small></div>
            <span className="tag">{l.action === 'topup' ? `needs ${txt(l.deltaBase, view.decimals, view.symbol)}` : l.action === 'over' ? 'above target' : l.action === 'ok' ? 'at target' : 'balance unknown'}</span></div>
        ))}
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          {confirm === null ? <><button className="btn-primary" disabled={busy} onClick={() => setConfirm('topup')}>Top up all</button><button className="ghost-btn" disabled={busy} onClick={() => setConfirm('collect')}>Collect back</button><button className="ghost-btn" disabled={busy} onClick={refresh}>Refresh</button></>
            : <><span className="muted">{confirm === 'topup' ? `Send each wallet what it is missing from ${view.main.name}?` : `Send everything from the smaller wallets back to ${view.main.name}?`} Only your own accounts are used.</span>
              <button className="btn-primary" disabled={busy} onClick={() => void run(confirm)}>{busy ? 'Working…' : 'Yes, do it'}</button><button className="ghost-btn" onClick={() => setConfirm(null)}>Cancel</button></>}
        </div>
      </>}
      {results && <div style={{ marginTop: 12 }}>{results.map(r => <div key={r.accountId + (r.hash ?? '')} className={r.ok ? 'notice' : 'err'}>{r.name}: {r.hash ? 'sent' : r.skipped ? `skipped (${r.skipped})` : r.error}</div>)}</div>}
      {err && <div className="err" role="alert">{err}</div>}
      <NewPlan accts={accts} assets={assets} env={env} onSaved={p => { setPlans(p); setSel(p[p.length - 1]?.id ?? '') }}/>
    </div></div>
  )
}

function NewPlan({ accts, assets, env, onSaved }: { accts: Acct[]; assets: AssetView[]; env: Env; onSaved: (p: SubPlan[]) => void }) {
  const signers = accts.filter(a => a.network === env && a.kind !== 'watch'); const [name, setName] = useState(''); const [mainId, setMainId] = useState('')
  const main = signers.find(a => a.id === mainId) ?? signers[0]; const mine = main ? signers.filter(a => a.family === main.family && a.id !== main.id) : []
  const opts = assets.filter(a => main && a.chain === main.family && (a.native || a.listed)); const [assetId, setAssetId] = useState('')
  const asset = opts.find(a => a.id === assetId) ?? opts.find(a => a.native)
  const [targets, setTargets] = useState<Record<string, string>>({}); const [err, setErr] = useState('')
  const chosen = mine.filter(a => targets[a.id] !== undefined && targets[a.id] !== '')
  const save = async () => { setErr(''); try { onSaved(await window.slint.subSave({ name, mainId: main!.id, assetId: asset!.id, children: chosen.map(a => ({ accountId: a.id, target: targets[a.id] })) })); setName(''); setTargets({}) } catch (e) { setErr((e as Error).message) } }
  if (!main) return null
  return (
    <>
      <div className="sec">New plan</div>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="Spending wallets"/></Field>
        <Field label="Main account"><select value={main.id} onChange={e => { setMainId(e.target.value); setAssetId(''); setTargets({}) }}>{signers.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Asset kept in each"><select value={asset?.id ?? ''} onChange={e => setAssetId(e.target.value)}>{opts.map(a => <option key={a.id} value={a.id}>{a.symbol} on {a.chainLabel}</option>)}</select></Field>
      </div>
      {!mine.length ? <div className="notice">Add another account of the same chain on the Accounts page first. Each smaller wallet is a separate account.</div>
        : mine.map(a => <div className="list-row" key={a.id}><div className="grow"><b>{a.name}</b><small className="mono">{a.address.slice(0, 12)}…{a.address.slice(-6)}</small></div>
          <input aria-label={`Target for ${a.name}`} inputMode="decimal" style={{ width: 130 }} placeholder="target (blank = skip)" value={targets[a.id] ?? ''} onChange={e => setTargets(t => ({ ...t, [a.id]: e.target.value }))}/></div>)}
      {err && <div className="err" role="alert">{err}</div>}
      <button className="btn-primary" style={{ marginTop: 8 }} disabled={!name.trim() || !chosen.length || !asset} onClick={() => void save()}>Save plan</button>
    </>
  )
}

// ------------------------------------------------------------------ Watchlist and price alerts
const KNOWN = [...new Set([...NETS.filter(n => n.env === 'mainnet').map(n => n.native.symbol), ...VERIFIED.filter(t => NETS.find(n => n.key === t.net)?.env === 'mainnet').map(t => t.symbol)])].sort()

export function WatchPage({ preview }: { preview: boolean }) {
  const { p } = usePrefs(); const [s, setS] = useState<WatchState | null>(null); const [q, setQ] = useState<Record<string, { price: number; change24hPct: number | null }>>({}); const [pick, setPick] = useState('')
  const [al, setAl] = useState({ ticker: '', dir: 'above' as 'above' | 'below', price: '' }); const [err, setErr] = useState('')
  const load = useCallback(() => void window.slint.watchGet().then(setS).catch(e => setErr((e as Error).message)), [])
  useEffect(() => { if (!preview) load() }, [preview, load])
  useEffect(() => { if (!s || !s.watchlist.length) return; const go = () => void window.slint.watchQuotes(s.watchlist, p.currency).then(r => setQ(r.quotes)).catch(() => {}); go(); const t = setInterval(go, 45_000); return () => clearInterval(t) }, [s?.watchlist.join(','), p.currency]) // eslint-disable-line react-hooks/exhaustive-deps
  const addable = useMemo(() => KNOWN.filter(k => !s?.watchlist.includes(k)), [s])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Watchlist"/><div className="notice">Not available in preview mode.</div></div></div>
  const act = async (fn: () => Promise<WatchState>) => { setErr(''); try { setS(await fn()) } catch (e) { setErr((e as Error).message) } }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Watchlist" sub="Follow prices without holding anything, and get a notification when one crosses a level. Alerts work while the wallet is locked, as long as Slint is running."/>
      {s?.watchlist.map(t => { const x = q[t]; return (
        <div className="list-row" key={t}><div className="grow"><b>{t}</b><small>{x ? `${fmtFiat(x.price, p.currency)}${x.change24hPct !== null ? ` · ${x.change24hPct >= 0 ? '+' : ''}${x.change24hPct.toFixed(1)}% 24h` : ''}` : 'price unavailable'}</small></div>
          <button className="ghost-btn" aria-label={`Remove ${t}`} onClick={() => void act(() => window.slint.watchDrop(t))}><Trash2 size={15}/></button></div>) })}
      <div className="row" style={{ gap: 8, marginTop: 6 }}>
        <select aria-label="Add to watchlist" value={pick} onChange={e => setPick(e.target.value)}><option value="">Add a coin…</option>{addable.map(k => <option key={k} value={k}>{k}</option>)}</select>
        <button className="ghost-btn" disabled={!pick} onClick={() => { void act(() => window.slint.watchAdd(pick)); setPick('') }}>Add</button>
      </div>
      <div className="sec"><Bell size={15} style={{ verticalAlign: '-2px' }}/> Price alerts (in USD)</div>
      <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="Coin"><select value={al.ticker} onChange={e => setAl({ ...al, ticker: e.target.value })}><option value="">Choose…</option>{s?.watchlist.map(t => <option key={t} value={t}>{t}</option>)}</select></Field>
        <Field label="When the price is"><select value={al.dir} onChange={e => setAl({ ...al, dir: e.target.value as 'above' | 'below' })}><option value="above">at or above</option><option value="below">at or below</option></select></Field>
        <Field label="Price (USD)"><input inputMode="decimal" value={al.price} onChange={e => setAl({ ...al, price: e.target.value })} style={{ width: 130 }}/></Field>
        <button className="btn-primary" style={{ marginBottom: 2 }} disabled={!al.ticker || !(Number(al.price) > 0)} onClick={() => { void act(() => window.slint.alertAdd(al.ticker, al.dir, Number(al.price))); setAl({ ...al, price: '' }) }}>Add alert</button>
      </div>
      {s?.alerts.map(a => (
        <div className="list-row" key={a.id}><div className="grow"><b>{a.ticker} {a.dir === 'above' ? '≥' : '≤'} ${a.price.toLocaleString('en-US')}</b><small>{a.firedAt ? `Fired ${new Date(a.firedAt).toLocaleString()} at about $${a.firedPrice?.toLocaleString('en-US', { maximumFractionDigits: 6 })}` : 'Waiting'}</small></div>
          <button className="ghost-btn" aria-label="Remove alert" onClick={() => void act(() => window.slint.alertDrop(a.id))}><Trash2 size={15}/></button></div>
      ))}
      {err && <div className="err" role="alert">{err}</div>}
    </div></div>
  )
}
