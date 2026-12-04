import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, Check, ExternalLink, Loader2, X } from 'lucide-react'
import type { AssetView, Env, SwapReview, SwapStatus, SwapToken } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { parseUnits } from '../core/amounts'
import { Field, PageHead, Segmented } from './components/ui'
import type { Acct } from './types'
import { FromAccountField, useFromAccount } from './fromaccount'

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`
const u = (v: string, d: number) => fmtUnits(v, d, Math.min(d, 8))

/** Swap (Ethereum-compatible main networks, via Velora/ParaSwap). Everything the swap does is shown before you confirm, including Slint's fee. */
export function SwapPage({ accts, assets, env, preview, onChanged }: { accts: Acct[]; assets: AssetView[]; env: Env; preview: boolean; onChanged: () => void }) {
  const [nets, setNets] = useState<{ key: string; label: string }[]>([]); const [net, setNet] = useState('ethereum')
  const [tokens, setTokens] = useState<SwapToken[]>([]); const [sellId, setSellId] = useState(''); const [buyId, setBuyId] = useState('')
  const [amount, setAmount] = useState(''); const [max, setMax] = useState(false); const [slip, setSlip] = useState(100)
  const [review, setReview] = useState<SwapReview | null>(null); const [status, setStatus] = useState<SwapStatus | null>(null)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [left, setLeft] = useState(0)
  useEffect(() => { if (!preview) void window.slint.swapNetworks().then(setNets).catch(() => {}) }, [preview])
  // The Staking page can open this page with the pair already chosen.
  useEffect(() => { try { const pre = JSON.parse(localStorage.getItem('slint.swap.prefill') ?? 'null'); if (pre?.from && pre?.to) { localStorage.removeItem('slint.swap.prefill'); setNet(pre.from.split(':')[0]); setSellId(pre.from); setBuyId(pre.to) } } catch { /* ignore */ } }, [])
  useEffect(() => { if (!preview) void window.slint.swapTokens(net).then(setTokens).catch(() => setTokens([])); setReview(null) }, [net, preview])
  const isTon = net === 'ton'; const isSol = net === 'solana'; const fam = isTon ? 'ton' : isSol ? 'solana' : 'evm'
  const held = useMemo(() => assets.filter(a => a.network === net && a.balanceBase !== null && a.balanceBase !== '0' && (isTon || isSol ? a.chain === fam && (a.native || a.listed) : a.chain === 'evm' && (a.listed || a.source === 'custom'))), [assets, net, isTon])
  const sell = held.find(a => a.id === (sellId || held[0]?.id)); const sellKey = sell?.id ?? ''
  const from = useFromAccount(accts, fam, sell?.id, preview); const acct = from.acct
  const buyOptions = tokens.filter(t => `${net}:mainnet:${t.native ? 'native' : t.address}`.toLowerCase() !== sellKey.toLowerCase())
  const buy = buyOptions.find(t => `${net}:mainnet:${t.native ? 'native' : t.address}`.toLowerCase() === buyId.toLowerCase()) ?? buyOptions[0]
  const buyKey = buy ? `${net}:mainnet:${buy.native ? 'native' : buy.address}` : ''
  useEffect(() => { if (!review || status) return; const t = setInterval(() => setLeft(Math.max(0, Math.round((review.expiresAt - Date.now()) / 1000))), 500); return () => clearInterval(t) }, [review, status])
  // follow execution
  const poll = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => () => { if (poll.current) clearInterval(poll.current) }, [])
  useEffect(() => () => { if (review && !status) void window.slint.swapCancel(review.id).catch(() => {}) }, [review, status])

  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Swap"/><div className="notice">Swapping is not available in preview mode.</div></div></div>
  if (env === 'testnet') return <div className="page"><div className="page-in panel"><PageHead title="Swap"/><div className="notice warn">Swaps run on main networks only (test networks have no liquidity). Switch to the main network from the Portfolio page.</div></div></div>

  const amtOk = max || (() => { try { return !!sell && parseUnits(amount, sell.decimals) > 0n } catch { return false } })()
  const getQuote = async () => {
    if (!acct || !sell || !buy) return
    setBusy(true); setErr('')
    try { const r = await window.slint.swapQuote({ accountId: acct.id, from: sell.id, to: buyKey, amount: max ? 'max' : amount, slippageBps: slip }); setReview(r); setStatus(null); setLeft(Math.round((r.expiresAt - Date.now()) / 1000)) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!review) return
    setBusy(true); setErr('')
    try {
      await window.slint.swapConfirm(review.id)
      const tick = async () => { try { const s = await window.slint.swapStatus(review.id); setStatus(s); if (s.finished) { if (poll.current) clearInterval(poll.current); onChanged() } } catch { /* keep polling */ } }
      await tick(); poll.current = setInterval(() => void tick(), 1500)
    } catch (e) { setErr((e as Error).message); setReview(null) } finally { setBusy(false) }
  }
  const reset = () => { setReview(null); setStatus(null); setAmount(''); setMax(false); setErr('') }
  const rate = review ? (() => { try { return fmtUnits(((BigInt(review.buy.expectedBase) * 10n ** BigInt(review.sell.decimals)) / BigInt(review.swapAmountBase)).toString(), review.buy.decimals, 6) } catch { return '' } })() : ''

  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Swap" sub="Trade one token for another on the same network. Quotes come from Velora (ParaSwap) on Ethereum-compatible networks and STON.fi on TON and Jupiter on Solana; Slint checks the transaction it returns before you sign anything."/>
      {!acct && <div className="notice warn">Add {isTon ? 'a TON' : isSol ? 'a Solana' : 'an Ethereum-network'} account on the main network to swap.</div>}
      {!review && <>
        <Field label="Network"><select value={net} onChange={e => setNet(e.target.value)}>{nets.map(n => <option key={n.key} value={n.key}>{n.label}</option>)}</select></Field>
        <Field label="You sell" hint={held.length ? undefined : `No supported assets with a balance on this network. Receive some first.`}>
          <div className="row"><select style={{ flex: 1 }} value={sellKey} onChange={e => { setSellId(e.target.value); setMax(false) }}>{held.map(a => <option key={a.id} value={a.id}>{a.symbol} · balance {fmtUnits(a.balanceBase!, a.decimals, Math.min(a.decimals, 6))}</option>)}</select>
            <input style={{ flex: 1 }} inputMode="decimal" value={max ? 'Maximum available' : amount} disabled={max} onChange={e => setAmount(e.target.value)} placeholder="0.0" aria-label="Amount to sell"/>
            <button className="ghost-btn" onClick={() => setMax(m => !m)} aria-pressed={max}>{max ? 'Enter amount' : 'Max'}</button></div></Field>
        {sell && <FromAccountField h={from} decimals={sell.decimals} symbol={sell.symbol}/>}
        <div style={{ display: 'grid', placeItems: 'center', color: 'var(--ink3)' }}><ArrowDownUp size={18}/></div>
        <Field label="You receive"><select value={buyKey} onChange={e => setBuyId(e.target.value)}>{buyOptions.map(t => <option key={t.address} value={`${net}:mainnet:${t.native ? 'native' : t.address}`}>{t.symbol} · {t.name}{t.verified ? '' : ' · unverified'}</option>)}</select></Field>
        <Field label="Slippage tolerance" hint="The most the price may move against you before the swap cancels itself.">
          <Segmented label="Slippage" value={String(slip)} onChange={v => setSlip(+v)} options={[{ v: '50', l: '0.5%' }, { v: '100', l: '1%' }, { v: '200', l: '2%' }, { v: '500', l: '5%' }]}/></Field>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={busy || !acct || !sell || !buy || !amtOk} onClick={() => void getQuote()}>{busy ? 'Getting quote…' : 'Get quote'}</button>
      </>}
      {review && <>
        <p className="muted" style={{ marginTop: 0 }}>{status ? 'Following your swap.' : left > 0 ? `Quote valid for ${left}s. Check every line.` : 'This quote expired. Get a new one.'}</p>
        <dl className="review">
          <div><dt>Network</dt><dd>{review.networkLabel}</dd></div>
          <div><dt>Account</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
          <div><dt>You sell</dt><dd><b>{u(review.sell.amountBase, review.sell.decimals)} {review.sell.symbol}</b></dd></div>
          {review.fee && <>
            <div><dt>Slint fee ({pct(review.fee.bps)})</dt><dd><b>{u(review.fee.amountBase, review.sell.decimals)} {review.sell.symbol}</b> <small className="muted">sent to Slint as a separate transfer, only after the swap succeeds</small><div className="mono">{review.fee.to}</div></dd></div>
            <div><dt>Amount swapped</dt><dd>{u(review.swapAmountBase, review.sell.decimals)} {review.sell.symbol}</dd></div></>}
          {!review.fee && <div><dt>Slint fee</dt><dd>None</dd></div>}
          <div><dt>You receive (about)</dt><dd><b>{u(review.buy.expectedBase, review.buy.decimals)} {review.buy.symbol}</b></dd></div>
          <div><dt>Minimum received</dt><dd>{u(review.buy.minBase, review.buy.decimals)} {review.buy.symbol} <small className="muted">at {pct(review.slippageBps)} slippage, enforced by the contract</small></dd></div>
          {rate && <div><dt>Rate</dt><dd>1 {review.sell.symbol} ≈ {rate} {review.buy.symbol}</dd></div>}
          <div><dt>Network fees (est.)</dt><dd>{u(review.gas.amountBase, review.network === 'ton' || review.network === 'solana' ? 9 : 18)} {review.gas.symbol} <small className="muted">{review.gas.note}</small></dd></div>
          <div><dt>Swap contract</dt><dd className="mono">{review.spender}</dd></div>
          {review.buy.contract && <div><dt>Token contract</dt><dd className="mono">{review.buy.contract}</dd></div>}
        </dl>
        {review.warnings.map((w, i) => <div key={i} className="notice warn">{w}</div>)}
        <div className="sec">Steps</div>
        {(status?.steps ?? review.steps).map((s, i) => (
          <div className="list-row" key={s.key}><span aria-hidden="true">{s.state === 'done' ? <Check size={16}/> : s.state === 'active' ? <Loader2 size={16} className="spin"/> : s.state === 'failed' ? <X size={16}/> : i + 1}</span>
            <div className="grow"><b>{s.label}</b><small>{s.state === 'todo' ? 'Waiting' : s.state === 'active' ? 'In progress…' : s.state === 'done' ? 'Confirmed' : s.state === 'skipped' ? 'Not sent' : 'Failed'}</small>{s.error && <small className="err">{s.error}</small>}</div>
            {s.explorerUrl && <button className="linkish" onClick={() => void window.slint.openExplorer(s.explorerUrl!)}>View <ExternalLink size={11}/></button>}</div>))}
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row" style={{ marginTop: 12 }}>
          {!status && <><button className="ghost-btn" onClick={() => { void window.slint.swapCancel(review.id).catch(() => {}); reset() }}>Back</button>
            <button className="btn-primary" disabled={busy || left === 0} onClick={() => void confirm()}>{busy ? 'Starting…' : left === 0 ? 'Expired' : 'Confirm swap'}</button></>}
          {status?.finished && <button className="btn-primary" onClick={reset}>Done</button>}
          {status && !status.finished && <small className="muted">Keep Slint open until every step is confirmed.</small>}
        </div>
      </>}
    </div></div>
  )
}
