import { useEffect, useMemo, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpRight, EyeOff, Eye, FileDown, KeyRound, MoreVertical, QrCode, RefreshCw, Search, ShieldAlert, Plus, Trash2 } from 'lucide-react'
import type { AssetView, ActivityItem, Env, HistoryView } from '../shared/types'
import { fmtFiat, fmtUnits } from '../shared/format'
import { usePrefs } from './prefs'
import { groupAssets, type AssetGroup } from './assets'
import { Chart } from './components/Chart'
import { Dialog } from './components/Dialog'
import { Menu } from './components/Menu'
import { NetworkPicker } from './components/NetworkPicker'
import { TokenIcon } from './components/TokenIcon'
import { CopyButton, Field, PageHead } from './components/ui'
import { HIDDEN, TxRow } from './Portfolio'
import { RiskBadge, RiskCard, riskKey, useRisk } from './components/Risk'
import { netLabel, type Acct } from './types'

const amountOf = (a: AssetView, hidden: boolean) => (a.balanceBase === null ? 'Unavailable' : hidden ? HIDDEN : `${fmtUnits(a.balanceBase, a.decimals, a.dp)} ${a.symbol}`)

// ------------------------------------------------------------------ view a private key (fresh authentication)
export function RevealKeyDialog({ accounts, onClose }: { accounts: Acct[]; onClose: () => void }) {
  const [id, setId] = useState(accounts[0]?.id ?? ''); const [pw, setPw] = useState(''); const [key, setKey] = useState<{ account: string; address: string; format: string; value: string } | null>(null); const [err, setErr] = useState(''); const [left, setLeft] = useState(0)
  useEffect(() => { if (!key) return; setLeft(30); const t = setInterval(() => setLeft(l => { if (l <= 1) { setKey(null); return 0 } return l - 1 }), 1000); return () => clearInterval(t) }, [key])
  useEffect(() => () => setKey(null), [])
  const go = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { setKey(await window.slint.revealKey(pw, id)) } catch (x) { setErr((x as Error).message === 'Wrong password' ? 'Wrong password' : (x as Error).message) } finally { setPw('') } }
  return (
    <Dialog title="View private key" onClose={onClose}>
      <div className="notice warn"><ShieldAlert size={15} style={{ verticalAlign: -3 }}/> Anyone with this key can take everything in this account. Never paste it into a website or send it to anyone, including support. Slint will never ask for it.</div>
      {!key ? <form onSubmit={go}>
        <Field label="Account"><select value={id} onChange={e => setId(e.target.value)}>{accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {netLabel(a)}</option>)}</select></Field>
        <Field label="Your password"><input data-autofocus type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password"/></Field>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={!pw || !id}>Show key</button>
      </form> : <>
        <p className="muted" style={{ margin: '8px 0 4px' }}>{key.account} · {key.format}. Hides itself in {left}s.</p>
        <div className="keybox" aria-label="Private key">{key.value}</div>
        <div className="row" style={{ marginTop: 10 }}><CopyButton text={key.value} label="Copy key"/><button className="ghost-btn" onClick={() => setKey(null)}>Hide now</button></div>
      </>}
    </Dialog>
  )
}

// ------------------------------------------------------------------ add a token on a chosen network
export function AddTokenDialog({ networks, env, onClose, onAdded }: { networks: { key: string; family: string; env: Env; label: string }[]; env: Env; onClose: () => void; onAdded: () => void }) {
  const opts = networks.filter(n => n.env === env && (n.family === 'evm' || n.family === 'solana'))
  const [net, setNet] = useState(opts[0]?.key ?? ''); const [addr, setAddr] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const go = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await window.slint.customTokenAdd(net, addr.trim()); onAdded(); onClose() } catch (x) { setErr((x as Error).message) } finally { setBusy(false) } }
  return (
    <Dialog title="Add a token" onClose={onClose}>
      <form onSubmit={go}>
        <p className="muted" style={{ marginTop: 0 }}>Choose the network the token lives on, then paste its contract (or mint) address. Slint reads the symbol and decimals from the chain itself. Tokens you add are shown as <b>unverified</b>.</p>
        <Field label="Network"><select value={net} onChange={e => setNet(e.target.value)}>{opts.map(n => <option key={n.key} value={n.key}>{n.label}</option>)}</select></Field>
        <Field label="Contract / mint address"><input data-autofocus value={addr} onChange={e => setAddr(e.target.value)} spellCheck={false} autoComplete="off"/></Field>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={busy || !addr.trim() || !net}>{busy ? 'Checking the chain…' : 'Add token'}</button>
      </form>
    </Dialog>
  )
}

// ------------------------------------------------------------------ Assets page
export function AssetsPage({ pf, onOpen, onRefresh, preview, networks, onAdded, riskOn, setRiskOn }: { pf: { data: { assets: AssetView[]; env: Env } | null; error: string | null; loading: boolean }; onOpen: (g: AssetGroup) => void; onRefresh: () => void; preview: boolean; networks: { key: string; family: string; env: Env; label: string }[]; onAdded: () => void; riskOn: boolean; setRiskOn: (v: boolean) => void }) {
  const { p, set } = usePrefs()
  const [askRisk, setAskRisk] = useState(false)
  const [q, setQ] = useState(''); const [showHidden, setShowHidden] = useState(false); const [showUnv, setShowUnv] = useState(true); const [adding, setAdding] = useState(false)
  const env = pf.data?.env ?? p.env
  const { groups, unverified } = useMemo(() => groupAssets(pf.data?.assets ?? [], env), [pf.data, env])
  const match = (t: string) => !q || t.toLowerCase().includes(q.toLowerCase())
  const gs = groups.filter(g => match(`${g.name} ${g.symbol} ${g.members.map(m => m.contract ?? '').join(' ')} ${g.members.map(m => m.chainLabel).join(' ')}`))
  const hiddenIds = (g: AssetGroup) => g.members.every(m => p.hiddenAssets.includes(m.id))
  const visible = gs.filter(g => !hiddenIds(g)), hidden = gs.filter(hiddenIds)
  const toggle = (g: AssetGroup) => { const ids = g.members.map(m => m.id); const all = ids.every(i => p.hiddenAssets.includes(i)); set({ hiddenAssets: all ? p.hiddenAssets.filter(x => !ids.includes(x)) : [...new Set([...p.hiddenAssets, ...ids])] }) }
  const uv = unverified.filter(a => match(`${a.name} ${a.symbol} ${a.contract ?? ''} ${a.chainLabel}`))
  const risk = useRisk(uv, riskOn && !preview)
  const Row = ({ g }: { g: AssetGroup }) => (
    <div className="list-row">
      <TokenIcon asset={g.icon} size={38}/>
      <button className="linkrow grow" onClick={() => onOpen(g)} aria-label={`${g.name} details`}><b>{g.name}</b> <span className="tag">{g.members.length > 1 ? `${g.members.length} networks` : g.icon.chainLabel}</span><small>{g.symbol}</small></button>
      <div style={{ textAlign: 'right' }}><b className="num">{g.balance === null ? 'Unavailable' : p.hideBalance ? HIDDEN : g.fiat !== null ? fmtFiat(g.fiat, p.currency) : '—'}</b><small className="num">{g.balance === null ? '' : p.hideBalance ? HIDDEN : `${fmtUnits(g.balance.base, g.balance.decimals, g.dp)} ${g.symbol}`}</small></div>
      <button className="icon-btn" aria-label={hiddenIds(g) ? `Show ${g.symbol}` : `Hide ${g.symbol}`} onClick={() => toggle(g)}>{hiddenIds(g) ? <Eye size={17}/> : <EyeOff size={17}/>}</button>
    </div>)
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Assets" sub={preview ? 'Preview data' : `${visible.length} shown · ${hidden.length} hidden · ${unverified.length} unverified`} right={!preview && <div className="row"><button className="ghost-btn" onClick={() => setAdding(true)}><Plus size={15}/>Add token</button><button className="ghost-btn" onClick={onRefresh}>Refresh</button></div>}/>
      <div style={{ position: 'relative', marginBottom: 14 }}><Search size={16} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--ink3)' }}/><input className="input" style={{ paddingLeft: 34 }} placeholder="Search by name, symbol, network or contract" value={q} onChange={e => setQ(e.target.value)} aria-label="Search assets"/></div>
      {pf.error && <div className="err" role="alert">{pf.error}</div>}
      {visible.map(g => <Row key={g.key} g={g}/>)}
      {!visible.length && <div className="notice">{pf.loading ? 'Loading…' : 'No assets match.'}</div>}
      {hidden.length > 0 && <><button className="ghost-btn" onClick={() => setShowHidden(s => !s)}>{showHidden ? 'Hide' : 'Show'} {hidden.length} hidden asset{hidden.length === 1 ? '' : 's'}</button>{showHidden && <div style={{ marginTop: 8 }}>{hidden.map(g => <Row key={g.key} g={g}/>)}</div>}</>}
      {uv.length > 0 && <>
        <div className="sec">Unverified tokens</div>
        <div className="notice warn">These tokens arrived at your addresses but are not in Slint's verified registry. They have no price and are not counted in your total. Scam tokens exist: do not interact with tokens you do not recognise. You can still send them out of your wallet.</div>
        <div className="row"><button className="ghost-btn" onClick={() => setShowUnv(s => !s)}>{showUnv ? 'Hide' : 'Show'} {uv.length} unverified</button>
          {!riskOn && !preview && <button className="ghost-btn" onClick={() => setAskRisk(true)}><ShieldAlert size={15}/>Check token risk (optional)</button>}
          {riskOn && <small className="muted">Risk ratings come from public security data. Informational only.</small>}</div>
        {showUnv && <div style={{ marginTop: 8 }}>{uv.map(a => (
          <div className="list-row" key={a.id}><TokenIcon asset={a} size={38}/>
            <button className="linkrow grow" onClick={() => onOpen({ key: a.id, symbol: a.symbol, name: a.name, color: a.color, icon: a, members: [a], balance: a.balanceBase === null ? null : { base: BigInt(a.balanceBase), decimals: a.decimals }, partial: false, fiat: null, allocation: null, price: null, verified: false, stale: !!a.stale, native: false, dp: a.dp })}><b>{a.name}</b> <span className="tag">{a.chainLabel}</span><span className="tag watch">unverified</span><RiskBadge r={risk.map[riskKey(a)]} loading={riskOn && risk.loading}/><small>{a.symbol} · {a.contract}</small></button>
            <div style={{ textAlign: 'right' }}><small className="num">{amountOf(a, p.hideBalance)}</small></div></div>))}</div>}
      </>}
      {askRisk && <Dialog title="Check token risk?" onClose={() => setAskRisk(false)} footer={<><button className="ghost-btn" onClick={() => setAskRisk(false)}>Not now</button><button className="btn-primary" onClick={() => { setRiskOn(true); setAskRisk(false) }}>Turn on</button></>}>
        <p>Slint can look up unverified tokens you receive and show what public security data says about them: scam flags, honeypot checks, whether the issuer can mint more, and similar.</p>
        <ul className="risk-list"><li>It is <b>informational only</b>. It never blocks, hides or changes anything.</li><li>Only the <b>token's contract address</b> is sent, to GoPlus, RugCheck, the TON indexer and block explorers. Never your addresses or balances.</li><li>You can turn it off any time in Security.</li></ul></Dialog>}
      {adding && <AddTokenDialog networks={networks} env={env} onClose={() => setAdding(false)} onAdded={onAdded}/>}
    </div></div>
  )
}

// ------------------------------------------------------------------ Asset detail (one asset, many networks)
export function AssetDetail({ group, accounts, activity, env, onBack, onSend, onReceive, onMove, onRefreshNet, preview, utc, riskOn }: {
  riskOn: boolean; group: AssetGroup; accounts: Acct[]; activity: ActivityItem[]; env: Env; onBack: () => void
  onSend: (m: AssetView | null) => void; onReceive: (m: AssetView | null) => void; onMove: (m: AssetView) => void; onRefreshNet: (net?: string) => void; preview: boolean; utc: boolean
}) {
  const { p } = usePrefs()
  const members = group.members
  const [sel, setSel] = useState<string>(members.length > 1 ? 'all' : members[0].network)
  const [h, setH] = useState<HistoryView | null>(null); const [showKey, setShowKey] = useState(false); const [msg, setMsg] = useState('')
  const m = sel === 'all' ? null : members.find(x => x.network === sel) ?? null
  const riskAssets = !group.verified ? [group.icon] : []
  const risk = useRisk(riskAssets, riskOn && !preview)
  const target = m ?? members.find(x => x.balanceBase && x.balanceBase !== '0') ?? members[0]
  useEffect(() => {
    setH(null); const t = group.icon.priceTicker; if (preview || !t) return
    let dead = false; window.slint.marketHistory(t, p.currency, 30).then(v => { if (!dead) setH(v) }).catch(() => { if (!dead) setH({ kind: 'market', points: [], note: 'Market history unavailable' }) })
    return () => { dead = true }
  }, [group.key, group.icon.priceTicker, p.currency, preview])
  const mine = accounts.filter(a => target.accountIds.includes(a.id) || (target.accountIds.length === 0 && a.family === target.chain && a.network === env))
  const rel = activity.filter(i => i.symbol.replace(' (unverified)', '') === group.symbol && (!m || i.network === m.network))
  const signAccts = accounts.filter(a => a.family === target.chain && a.network === env && a.kind !== 'watch')
  const bal = m ? (m.balanceBase === null ? null : { base: BigInt(m.balanceBase), decimals: m.decimals }) : group.balance
  const fiat = m ? m.fiat : group.fiat
  const act = async (fn: () => Promise<unknown>, ok: string) => { setMsg(''); try { const r = await fn(); setMsg(r === null ? '' : ok) } catch (e) { setMsg((e as Error).message) } }
  return (
    <div className="page"><div className="page-in panel">
      <button className="ghost-btn" onClick={onBack} style={{ marginBottom: 14 }}>← Back</button>
      <div className="row sb" style={{ marginBottom: 14, alignItems: 'flex-start' }}>
        <div className="row" style={{ gap: 16 }}><TokenIcon asset={group.icon} size={56}/><div><h1 style={{ fontSize: 28 }}>{group.name}</h1><div className="muted">{group.symbol}{!group.verified && ' · unverified token'}</div></div></div>
        <div className="row">
          <button className="btn-send" style={{ width: 108 }} onClick={() => onSend(target)}><ArrowUpRight size={18}/>Send</button>
          <button className="btn-recv" style={{ width: 120 }} onClick={() => onReceive(target)}><ArrowDownToLine size={18}/>Receive</button>
          {!preview && <Menu label={`More actions for ${group.symbol}`} className="kebab" align="right" trigger={() => <MoreVertical size={19}/>}>
            {close => (<>
              <button className="mi" role="menuitem" onClick={() => { close(); void act(async () => { onRefreshNet(m?.network); return true }, 'Refreshing from the blockchain…') }}><span className="ic"><RefreshCw size={16}/></span>Refresh blockchain</button>
              <button className="mi" role="menuitem" onClick={() => { close(); void act(() => window.slint.exportAddresses(env, target.network), 'Addresses exported') }}><span className="ic"><QrCode size={16}/></span>Export address</button>
              <button className="mi" role="menuitem" onClick={() => { close(); void act(() => window.slint.exportTransactions(env, m?.network, group.symbol), 'Transactions exported') }}><span className="ic"><FileDown size={16}/></span>Export transactions</button>
              <div className="mi-sep"/>
              <button className="mi" role="menuitem" disabled={!signAccts.length} onClick={() => { close(); setShowKey(true) }}><span className="ic"><KeyRound size={16}/></span>View private key</button>
              <button className="mi" role="menuitem" disabled={!signAccts.length} onClick={() => { close(); onMove(target) }}><span className="ic"><ArrowLeftRight size={16}/></span>Move funds</button>
            </>)}
          </Menu>}
        </div>
      </div>
      {msg && <div className="notice" role="status">{msg}</div>}
      {members.length > 1 && <div style={{ margin: '4px 0 12px' }}>
        <NetworkPicker value={sel} onChange={setSel} rows={members.map(x => ({ key: x.network, label: `${x.chainLabel}${x.native ? '' : ''}`, amount: amountOf(x, p.hideBalance), icon: x }))} total={{ label: `Total ${group.symbol} balance`, amount: bal ? (p.hideBalance ? HIDDEN : `${fmtUnits(bal.base, bal.decimals, group.dp)} ${group.symbol}`) : 'Unavailable', icon: group.icon }}/></div>}
      <div className="cust-grid">
        <div className="cust-card"><h3>{m ? `Balance on ${m.chainLabel}` : 'Total balance'}</h3>
          <div style={{ fontSize: 26, fontWeight: 750 }} className="num">{bal === null ? 'Unavailable' : p.hideBalance ? HIDDEN : `${fmtUnits(bal.base, bal.decimals, group.dp)} ${group.symbol}`}</div>
          <div className="muted num">{fiat !== null && !p.hideBalance ? fmtFiat(fiat, p.currency) : group.price === null ? 'Fiat value unavailable' : HIDDEN}{group.price !== null && !p.hideBalance && <> · 1 {group.symbol} = {fmtFiat(group.price, p.currency)}</>}</div>
          {(m?.stale || (!m && group.stale)) && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Last known value{(m?.asOf) ? ` from ${new Date(m.asOf).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}; the network could not be reached.</div>}</div>
        <div className="cust-card"><h3>Asset identity</h3>
          <div className="muted" style={{ fontSize: 13 }}>Network</div><div>{m ? m.chainLabel : members.map(x => x.chainLabel).join(', ')}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>{target.native ? 'Type' : target.chain === 'solana' ? 'Mint (full)' : target.chain === 'ton' ? 'Jetton master (full)' : 'Contract (full)'}</div>
          {target.contract ? <><div className="mono">{target.contract}</div><CopyButton text={target.contract} label="Copy"/></> : <div>Native asset</div>}
          {!group.verified && <div className="notice warn" style={{ marginTop: 8 }}>Unverified: Slint has not checked this token.</div>}</div>
      </div>
      {!group.verified && <div style={{ marginTop: 10 }}><RiskCard r={risk.map[riskKey(group.icon)]} loading={riskOn && risk.loading}/></div>}
      {!group.verified && <div className="notice" style={{ marginTop: 10 }}>You can still send this token out of your wallet. If you did not expect it, it may be a scam token: leave it alone.</div>}
      <div className="sec">Market price (30 days)</div>
      <div className="card" style={{ height: 230, position: 'relative' }}>
        {h && h.points.length > 1 ? <Chart points={h.points} hidden={false} currency={p.currency} style={p.chartStyle} fill={p.chartFill} rangeDays={30} label={`${group.symbol} market price`}/> : <div className="chart-empty"><b>{preview ? 'Preview' : group.icon.priceTicker ? (h ? 'Unavailable' : 'Loading…') : 'No market price'}</b><span>{h?.note ?? (group.icon.priceTicker ? '' : 'This asset has no price source (test networks and unverified tokens are not priced).')}</span></div>}
      </div>
      <div className="sec">Held in</div>
      {mine.length ? mine.map(a => <div className="list-row" key={a.id}><div className="grow"><b>{a.name}</b><span className="tag">{netLabel(a)}</span>{a.kind === 'watch' && <span className="tag watch">watch-only</span>}<div className="mono muted">{a.address}</div></div><CopyButton text={a.address}/></div>) : <div className="notice">{preview ? 'Preview data.' : 'No account holds this asset yet.'}</div>}
      <div className="sec">Activity</div>
      <ul className="tx-list">{rel.slice(0, 10).map(i => <TxRow key={i.id} i={i} hidden={p.hideBalance} utc={utc}/>)}</ul>
      {!rel.length && <div className="notice">No activity for {group.symbol} yet.</div>}
      {showKey && <RevealKeyDialog accounts={signAccts} onClose={() => setShowKey(false)}/>}
    </div></div>
  )
}
void Trash2
