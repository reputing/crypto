import { useEffect, useMemo, useState } from 'react'
import { Trash2, ArrowDown, ArrowUp, ArrowDownToLine, ArrowUpRight, ChevronDown, ChevronUp, ExternalLink, Eye, EyeOff, Pencil, Search } from 'lucide-react'
import type { ActivityItem, ActivityView, AssetView, Env, Family, HistoryView, PortfolioView } from '../shared/types'
import { fmtFiat, fmtUnits } from '../shared/format'
import { ACCENTS, NAV_ITEMS, usePrefs } from './prefs'
import { Chart } from './components/Chart'
import { TokenIcon } from './components/TokenIcon'
import { CopyButton, Field, PageHead, Segmented, Switch } from './components/ui'
import { amountText, fmtWhen, HIDDEN, TxRow } from './Portfolio'
import { FAMILY_LABEL, netLabel, type Acct } from './types'
import { ReplaceDialog } from './dialogs'
import { DuressCard, HeldSendsCard, PanicCard, QuickCard, SendLimitCard } from './securityui'
import { WalletsCard } from './walletsui'
import { LANGS, type Lang } from './i18n'
import { BackgroundCard, BackupCard, NetworksCard, ProfileCard, TonImportCard, UpdatesCard, PrivateKeyImportCard } from './settingsui'

type Load<T> = { data: T | null; error: string | null; loading: boolean }

// ------------------------------------------------------------------ Activity
export function ActivityPage({ act, onRefresh, preview, utc }: { act: Load<ActivityView>; onRefresh: () => void; preview: boolean; utc: boolean }) {
  const { p } = usePrefs()
  const [f, setF] = useState<'all' | 'in' | 'out' | 'pending'>('all'); const [rep, setRep] = useState<{ hash: string; mode: 'speedup' | 'cancel' } | null>(null)
  const items = (act.data?.items ?? []).filter(i => f === 'all' || (f === 'in' && i.direction === 'in') || (f === 'out' && i.direction === 'out') || (f === 'pending' && (i.status === 'pending' || i.status === 'unknown')))
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Activity" sub={preview ? 'Preview data' : 'Transactions sent from Slint plus history discovered on-chain (Bitcoin, Solana).'} right={!preview && <button className="ghost-btn" onClick={() => { void window.slint.reconcile().catch(() => {}); onRefresh() }}>Refresh</button>}/>
      <Segmented label="Filter" value={f} onChange={setF} options={[{ v: 'all', l: 'All' }, { v: 'in', l: 'Received' }, { v: 'out', l: 'Sent' }, { v: 'pending', l: 'Pending' }]}/>
      {(act.data?.notes ?? []).map(n => <div className="notice" key={n} style={{ marginTop: 12 }}>{n}</div>)}
      {act.error && <div className="err" role="alert">{act.error}</div>}
      <div style={{ marginTop: 14 }}>
        {items.map(i => (
          <div className="list-row" key={i.id} style={{ alignItems: 'flex-start' }}>
            <span className={`tx-ic ${i.direction}`}>{i.direction === 'in' ? <ArrowDown size={20}/> : <ArrowUp size={20}/>}</span>
            <div className="grow"><b>{i.direction === 'in' ? 'Received' : 'Sent'} {i.symbol}</b> <span className="tag">{i.chain}</span><span className={`tag ${i.status === 'failed' || i.status === 'unknown' ? 'watch' : ''}`}>{i.status}</span>
              <small>{fmtWhen(i.at, utc)} · {i.origin === 'local' ? 'sent from Slint' : 'found on chain'}</small>
              {i.note && <small>{i.note}</small>}
              {i.counterparty && <small className="mono">To {i.counterparty}</small>}
              {i.hash && <small className="mono">{i.hash}</small>}</div>
            <div style={{ textAlign: 'right' }}><b className={`num ${i.direction === 'in' ? 'up' : 'down'}`}>{p.hideBalance ? HIDDEN : `${i.direction === 'in' ? '+' : '−'}${fmtUnits(i.amountBase, i.decimals, Math.min(i.dp, 6))} ${i.symbol}`}</b>
              {i.explorerUrl && <div><button className="linkish" onClick={() => void window.slint.openExplorer(i.explorerUrl!)}>Explorer <ExternalLink size={11}/></button></div>}
              {!preview && i.origin === 'local' && i.chain === 'evm' && i.hash && (i.status === 'pending' || i.status === 'unknown') && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}><button className="linkish" onClick={() => setRep({ hash: i.hash!, mode: 'speedup' })}>Speed up</button><button className="linkish" onClick={() => setRep({ hash: i.hash!, mode: 'cancel' })}>Cancel</button></div>}</div>
          </div>
        ))}
        {!items.length && <div className="notice">{act.loading ? 'Loading activity…' : 'Nothing here yet.'}</div>}
      </div>
      {rep && <ReplaceDialog hash={rep.hash} mode={rep.mode} onClose={() => setRep(null)} onDone={onRefresh}/>}
    </div></div>
  )
}

// ------------------------------------------------------------------ Accounts
export function AccountsPage({ accts, setAccts, env, preview }: { accts: Acct[]; setAccts: (a: Acct[]) => void; env: Env; preview: boolean }) {
  const [err, setErr] = useState(''); const [edit, setEdit] = useState<string | null>(null); const [name, setName] = useState('')
  const [wid, setWid] = useState<string | undefined>(undefined); const [wf, setWf] = useState<Family>('evm'); const [wn, setWn] = useState<Env>(env); const [wa, setWa] = useState(''); const [wname, setWname] = useState('')
  const run = async (fn: () => Promise<Acct[]>) => { setErr(''); try { setAccts(await fn()) } catch (e) { setErr((e as Error).message) } }
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Accounts"/><div className="notice">Accounts are not shown in preview mode.</div></div></div>
  const move = (i: number, d: -1 | 1) => { const ids = accts.map(a => a.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; void run(() => window.slint.reorder(ids)) }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Accounts" sub="Accounts are identified by network and address. Names and order are only labels stored in your encrypted vault."/>
      {err && <div className="err" role="alert">{err}</div>}
      {accts.map((a, i) => (
        <div className="list-row" key={a.id}>
          <div className="grow">
            {edit === a.id
              ? <form className="row" onSubmit={e => { e.preventDefault(); void run(() => window.slint.rename(a.id, name)).then(() => setEdit(null)) }}><input className="input" style={{ maxWidth: 260 }} autoFocus value={name} maxLength={40} onChange={e => setName(e.target.value)} aria-label="Account name"/><button className="ghost-btn">Save</button><button type="button" className="ghost-btn" onClick={() => setEdit(null)}>Cancel</button></form>
              : <><b>{a.name}</b><span className="tag">{netLabel(a)}</span>{a.walletId && <span className="tag">extra wallet</span>}{a.kind === 'watch' && <span className="tag watch">watch-only · cannot sign</span>}{a.kind === 'imported' && <span className="tag">imported key</span>}{a.variant && <span className="tag">{a.variant}</span>}{a.network === 'testnet' && <span className="tag test">test</span>}</>}
            <div className="mono muted">{a.address}</div>{a.path && <small>{a.path}</small>}
          </div>
          <CopyButton text={a.address}/>
          <button className="icon-btn" aria-label={`Rename ${a.name}`} onClick={() => { setEdit(a.id); setName(a.name) }}><Pencil size={16}/></button>
          {!(a.kind === 'hd' && a.index === 0) && <button className="icon-btn" aria-label={`Remove ${a.name}`} title="Remove from this list (funds stay on-chain; HD accounts can be added again)" onClick={() => { if (window.confirm(`Remove "${a.name}" from Slint? Your funds are not affected.${a.kind === 'imported' ? ' The imported key is deleted from this device, so keep its recovery phrase.' : ''}`)) void run(() => window.slint.removeAccount(a.id)) }}><Trash2 size={16}/></button>}
          <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={17}/></button>
          <button className="icon-btn" aria-label="Move down" disabled={i === accts.length - 1} onClick={() => move(i, 1)}><ChevronDown size={17}/></button>
        </div>
      ))}
      <WalletsCard setAccts={setAccts} onPick={setWid} pick={wid}/>
      <div className="sec">Add an account</div>
      <p className="muted" style={{ marginTop: 0 }}>Derived from the recovery phrase of the wallet chosen above, so a restore brings it back.</p>
      <div className="row">{(['bitcoin', 'litecoin', 'evm', 'solana', 'ton'] as Family[]).flatMap(f => (['mainnet', 'testnet'] as Env[]).map(n => <button key={f + n} className="ghost-btn" onClick={() => void run(() => window.slint.addAccount(f, n, undefined, undefined, wid))}>+ {FAMILY_LABEL[f]} {n === 'testnet' ? 'test' : ''}</button>))}</div>
      <PrivateKeyImportCard setAccts={setAccts}/>
      <TonImportCard setAccts={setAccts}/>
      <div className="sec">Watch-only address</div>
      <div className="notice">Watch-only accounts show balances and activity. They can never sign or send.</div>
      <div className="cust-grid">
        <Field label="Chain"><select value={wf} onChange={e => setWf(e.target.value as Family)}>{(['bitcoin', 'litecoin', 'evm', 'solana', 'ton'] as Family[]).map(f => <option key={f} value={f}>{FAMILY_LABEL[f]}</option>)}</select></Field>
        <Field label="Network"><select value={wn} onChange={e => setWn(e.target.value as Env)}><option value="mainnet">Mainnet</option><option value="testnet">Test network</option></select></Field>
      </div>
      <Field label="Address"><input value={wa} onChange={e => setWa(e.target.value)} spellCheck={false} autoComplete="off"/></Field>
      <Field label="Name"><input value={wname} onChange={e => setWname(e.target.value)} maxLength={40} placeholder="Watch-only"/></Field>
      <button className="btn-primary" disabled={!wa.trim()} onClick={() => void run(() => window.slint.addWatch(wf, wn, wa, wname)).then(() => setWa(''))}>Add watch-only account</button>
    </div></div>
  )
}

// ------------------------------------------------------------------ Security
export function SecurityPage({ preview, setAccts, onLock, riskOn, setRiskOn }: { preview: boolean; setAccts: (a: Acct[]) => void; onLock: () => void; riskOn: boolean; setRiskOn: (v: boolean) => void }) {
  const [pw, setPw] = useState(''); const [phrase, setPhrase] = useState(''); const [np, setNp] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [idle, setIdle] = useState(5)
  useEffect(() => { if (!phrase) return; const t = setTimeout(() => setPhrase(''), 30_000); return () => clearTimeout(t) }, [phrase])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Security"/><div className="notice">Security settings are not available in preview mode.</div></div></div>
  const run = async (fn: () => Promise<unknown>, ok: string) => { setErr(''); setMsg(''); try { await fn(); setMsg(ok) } catch (e) { setErr((e as Error).message === 'Wrong password' ? 'Wrong password' : (e as Error).message) } }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Security" right={<button className="ghost-btn" onClick={onLock}>Lock now</button>}/>
      <div className="sec">Auto-lock</div>
      <div className="row"><Field label="Lock after (minutes of inactivity)"><input type="number" min={1} max={1440} value={idle} onChange={e => setIdle(+e.target.value)} style={{ width: 140 }}/></Field><button className="ghost-btn" style={{ marginTop: 8 }} onClick={() => void run(() => window.slint.setIdleMinutes(idle), 'Auto-lock saved')}>Save</button></div>
      <small className="muted">The wallet also locks when your OS locks the screen or sleeps. The timer runs in the privileged process, not in this window.</small>
      <SendLimitCard/>
      <HeldSendsCard/>
      <PanicCard/>
      <QuickCard/>
      <DuressCard/>
      <div className="sec">Recovery phrase and password</div>
      <p className="muted" style={{ marginTop: 0 }}>Re-enter your password. A recovery restores accounts derived from the phrase; names, order, watch-only entries and preferences stay on this device.</p>
      <Field label="Current password"><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password"/></Field>
      <div className="row"><button className="btn-primary" disabled={!pw} onClick={() => void run(async () => { const r = await window.slint.reveal(pw); setPhrase(r.mnemonic) }, 'Shown for 30 seconds').finally(() => setPw(''))}>Reveal recovery phrase</button></div>
      {phrase && <div className="words" aria-label="Recovery phrase">{phrase.split(' ').map((w, i) => <span key={i}><i>{i + 1}</i>{w}</span>)}</div>}
      <Field label="New password (10+ characters)"><input type="password" value={np} onChange={e => setNp(e.target.value)} autoComplete="new-password"/></Field>
      <button className="ghost-btn" disabled={!pw || np.length < 10} onClick={() => void run(() => window.slint.changePassword(pw, np), 'Password changed').finally(() => { setNp(''); setPw('') })}>Change password (uses the current password above)</button>
      {err && <div className="err" role="alert">{err}</div>}<div role="status" className="muted">{msg}</div>
      <div className="sec">Token risk check (optional)</div>
      <div className="list-row"><div className="grow"><b>Rate tokens you receive</b><small>When on, unverified tokens get a rating (low, medium, high or unknown) from public security data: scam flags, honeypot checks, mint and freeze powers. It is informational only and never blocks anything. Only the token's contract address is sent to GoPlus, RugCheck, the TON indexer and block explorers: never your addresses or balances.</small></div><Switch label="Token risk check" checked={riskOn} onChange={setRiskOn}/></div>
      <UpdatesCard/>
      <BackupCard setAccts={setAccts}/>
      <NetworksCard/>
      <div className="sec">What this protects</div>
      <div className="notice">The vault is encrypted with a key derived from your password (scrypt) using XChaCha20-Poly1305. It protects a stolen vault file. It does not protect against malware on this computer while the wallet is unlocked. Slint has not had an independent security audit.</div>
    </div></div>
  )
}

// ------------------------------------------------------------------ Customize
export function CustomizePage({ preview }: { preview: boolean }) {
  const { p, set, reset } = usePrefs()
  const move = (id: string, d: -1 | 1) => { const o = [...p.navOrder, ...NAV_ITEMS.map(n => n.id).filter(x => !p.navOrder.includes(x))]; const i = o.indexOf(id); const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; set({ navOrder: o }) }
  const toggleNav = (id: string) => set({ navHidden: p.navHidden.includes(id) ? p.navHidden.filter(x => x !== id) : [...p.navHidden, id] })
  const swatches = useMemo(() => ACCENTS, [])
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Customize" sub="Everything applies instantly and is saved on this device." right={<button className="ghost-btn" onClick={reset}>Reset to defaults</button>}/>
      <div className="cust-grid">
        <ProfileCard preview={preview}/>
        <BackgroundCard preview={preview}/>
        <div className="cust-card"><h3>Theme</h3>
          <div className="theme-pick" role="radiogroup" aria-label="Theme">
            <button role="radio" aria-checked={p.theme === 'blackberry'} onClick={() => set({ theme: 'blackberry' })}><i style={{ background: 'linear-gradient(135deg,#2c112b,#5c2352 60%,#c26bb4)' }}/>Blackberry satin</button>
            <button role="radio" aria-checked={p.theme === 'cotton'} onClick={() => set({ theme: 'cotton' })}><i style={{ background: 'linear-gradient(135deg,#ffd6ea,#cfc4ff 55%,#b9e0ff)' }}/>Cotton candy</button>
          </div></div>
        <div className="cust-card"><h3>Accent colour</h3>
          <div className="sw-dots" role="radiogroup" aria-label="Accent colour">{swatches.map(c => <button key={c || 'def'} role="radio" aria-checked={p.accent === c} aria-label={c || 'Theme default'} title={c || 'Theme default'} onClick={() => set({ accent: c })} style={{ background: c || 'conic-gradient(#e07fcb,#c59bff,#8fd3ff,#e07fcb)' }}/>)}
            <input type="color" aria-label="Custom accent" value={p.accent || '#e07fcb'} onChange={e => set({ accent: e.target.value })} style={{ width: 34, height: 28, padding: 0, border: 0, background: 'none' }}/></div></div>
        <div className="cust-card"><h3>Glass</h3>
          <Field label={`Blur: ${p.blur}px`}><input type="range" min={0} max={32} value={p.blur} onChange={e => set({ blur: +e.target.value })}/></Field>
          <Field label={`Opacity: ${Math.round(p.glass * 100)}%`}><input type="range" min={55} max={130} value={Math.round(p.glass * 100)} onChange={e => set({ glass: +e.target.value / 100 })}/></Field></div>
        <div className="cust-card"><h3>Window layout</h3>
          <Segmented label="Window layout" value={p.layout} onChange={v => set({ layout: v })} options={[{ v: 'compact', l: 'Compact' }, { v: 'comfortable', l: 'Comfortable' }, { v: 'wide', l: 'Wide' }, { v: 'full', l: 'Fill window' }]}/>
          <small className="muted">Keeps the app centred at a comfortable size so you can see the background around it. Fill window uses every pixel.</small></div>
        <div className="cust-card"><h3>Shape and density</h3>
          <Segmented label="Corners" value={p.radius} onChange={v => set({ radius: v })} options={[{ v: 'sharp', l: 'Crisp' }, { v: 'modest', l: 'Soft' }, { v: 'round', l: 'Pillowy' }]}/>
          <div style={{ height: 10 }}/><Segmented label="Density" value={p.density} onChange={v => set({ density: v })} options={[{ v: 'comfortable', l: 'Comfortable' }, { v: 'compact', l: 'Compact' }]}/>
          <Field label={`Text size: ${Math.round(p.fontScale * 100)}%`}><input type="range" min={90} max={120} value={Math.round(p.fontScale * 100)} onChange={e => set({ fontScale: +e.target.value / 100 })} style={{ marginTop: 10 }}/></Field></div>
        <div className="cust-card"><h3>Artwork</h3>
          <div className="row sb"><span>Clasp</span><Switch label="Clasp" checked={p.clasp} onChange={v => set({ clasp: v })}/></div>
          <div className="row sb" style={{ marginTop: 8 }}><span>Coin-purse charm</span><Switch label="Charm" checked={p.charm} onChange={v => set({ charm: v })}/></div>
          <Field label={`Satin folds: ${Math.round(p.folds * 100)}%`}><input type="range" min={0} max={130} value={Math.round(p.folds * 100)} onChange={e => set({ folds: +e.target.value / 100 })} style={{ marginTop: 10 }}/></Field></div>
        <div className="cust-card"><h3>Chart</h3>
          <Segmented label="Line style" value={p.chartStyle} onChange={v => set({ chartStyle: v })} options={[{ v: 'smooth', l: 'Smooth' }, { v: 'straight', l: 'Straight' }, { v: 'steps', l: 'Steps' }]}/>
          <div className="row sb" style={{ marginTop: 12 }}><span>Area fill</span><Switch label="Area fill" checked={p.chartFill} onChange={v => set({ chartFill: v })}/></div></div>
        <div className="cust-card"><h3>Money and privacy</h3>
          <Field label="Language"><select value={p.lang} onChange={e => set({ lang: e.target.value as Lang })}>{LANGS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Field>
          <Field label="Fiat currency"><select value={p.currency} onChange={e => set({ currency: e.target.value as 'USD' | 'EUR' | 'GBP' })}><option value="USD">US dollar</option><option value="EUR">Euro</option><option value="GBP">Pound sterling</option></select></Field>
          <div className="row sb"><span>Hide balances</span><Switch label="Hide balances" checked={p.hideBalance} onChange={v => set({ hideBalance: v })}/></div>
          <div className="row sb" style={{ marginTop: 8 }}><span>Show full receipt after sending</span><Switch label="Show full transaction receipt" checked={p.txDetails} onChange={v => set({ txDetails: v })}/></div>
          <small className="muted">TXID, explorer link, destination tag or comment, fee and confirmations.</small></div>
        <div className="cust-card"><h3>Motion</h3><Segmented label="Motion" value={p.motion} onChange={v => set({ motion: v })} options={[{ v: 'full', l: 'Full' }, { v: 'reduced', l: 'Reduced' }]}/><small className="muted">Reduced also follows your system setting.</small></div>
        <div className="cust-card"><h3>Sidebar</h3>
          <Segmented label="Sidebar" value={p.sidebar} onChange={v => set({ sidebar: v })} options={[{ v: 'hidden', l: 'Auto-hide' }, { v: 'rail', l: 'Icons' }, { v: 'expanded', l: 'Full' }]}/>
          <small className="muted">Auto-hide keeps the portfolio edge-to-edge; touch the left edge or press Ctrl+B.</small></div>
      </div>
      <div className="sec">Sidebar items</div>
      {[...p.navOrder, ...NAV_ITEMS.map(n => n.id).filter(id => !p.navOrder.includes(id))].map((id, i, arr) => { const n = NAV_ITEMS.find(x => x.id === id)!; return (
        <div className="list-row" key={id}><b className="grow">{n.label}</b>
          <button className="icon-btn" aria-label={`Move ${n.label} up`} disabled={i === 0} onClick={() => move(id, -1)}><ChevronUp size={17}/></button>
          <button className="icon-btn" aria-label={`Move ${n.label} down`} disabled={i === arr.length - 1} onClick={() => move(id, 1)}><ChevronDown size={17}/></button>
          <Switch label={`Show ${n.label}`} checked={!p.navHidden.includes(id) || id === 'customize'} onChange={() => id !== 'customize' && toggleNav(id)}/></div>) })}
    </div></div>
  )
}
