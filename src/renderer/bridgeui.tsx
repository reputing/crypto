import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, Check, ExternalLink, Loader2, X } from 'lucide-react'
import type { AssetView, BridgeAsset, BridgeReview, BridgeStatus, Env } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { parseUnits } from '../core/amounts'
import { Field, PageHead, Segmented } from './components/ui'
import type { Acct } from './types'
import { FromAccountField, useFromAccount } from './fromaccount'

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`
const u = (v: string, d: number) => fmtUnits(v, d, Math.min(d, 8))
const PROVIDER_TEXT: Record<BridgeStatus['provider'], string> = {
  WAITING: 'Waiting for your transfer', PENDING_DEPOSIT: 'Waiting for the deposit to arrive', KNOWN_DEPOSIT_TX: 'Deposit seen, waiting for confirmations', PROCESSING: 'Swapping and paying out on the other chain',
  SUCCESS: 'Paid out', REFUNDED: 'Refunded to your account', FAILED: 'Failed', INCOMPLETE_DEPOSIT: 'Deposit was too small, it will be refunded', UNKNOWN: 'Checking…'
}

/**
 * Cross-chain swap: sell on one chain, receive on another (TON, Bitcoin, Litecoin, Solana, Ethereum and the other EVM chains).
 * A third-party service takes a one-time deposit address on the chain you sell from and pays out on the chain you buy on.
 * The review shows that address, the recipient and every number before you confirm.
 */
export function BridgePage({ accts, assets, env, preview, onChanged }: { accts: Acct[]; assets: AssetView[]; env: Env; preview: boolean; onChanged: () => void }) {
  const [list, setList] = useState<BridgeAsset[]>([]); const [loadErr, setLoadErr] = useState('')
  const [sellId, setSellId] = useState(''); const [buyId, setBuyId] = useState(''); const [amount, setAmount] = useState(''); const [slip, setSlip] = useState(100)
  const [custom, setCustom] = useState(false); const [recipient, setRecipient] = useState('')
  const [review, setReview] = useState<BridgeReview | null>(null); const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [left, setLeft] = useState(0)
  const poll = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => { if (!preview) void window.slint.bridgeAssets().then(setList).catch(e => setLoadErr((e as Error).message)) }, [preview])
  useEffect(() => () => { if (poll.current) clearInterval(poll.current) }, [])
  useEffect(() => { if (!review || status) return; const t = setInterval(() => setLeft(Math.max(0, Math.round((review.expiresAt - Date.now()) / 1000))), 500); return () => clearInterval(t) }, [review, status])
  useEffect(() => () => { if (review && !status) void window.slint.bridgeCancel(review.id).catch(() => {}) }, [review, status])

  const ids = useMemo(() => new Set(list.map(a => a.id.toLowerCase())), [list])
  /** What you can sell: assets you hold that the provider supports. */
  const held = useMemo(() => assets.filter(a => a.balanceBase !== null && a.balanceBase !== '0' && ids.has(a.id.toLowerCase()) && a.network !== 'bitcoin-testnet'), [assets, ids])
  const sell = held.find(a => a.id === (sellId || held[0]?.id))
  const buyOptions = list.filter(a => a.id.toLowerCase() !== (sell?.id ?? '').toLowerCase())
  const buy = buyOptions.find(a => a.id === buyId) ?? buyOptions.find(a => a.net !== sell?.network) ?? buyOptions[0]
  const from = useFromAccount(accts, sell?.chain ?? '', sell?.id, preview); const acct = sell ? from.acct : undefined
  const groups = useMemo(() => { const m = new Map<string, BridgeAsset[]>(); for (const a of buyOptions) m.set(a.networkLabel, [...(m.get(a.networkLabel) ?? []), a]); return [...m.entries()] }, [buyOptions])

  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Cross-chain"/><div className="notice">Cross-chain swaps are not available in preview mode.</div></div></div>
  if (env === 'testnet') return <div className="page"><div className="page-in panel"><PageHead title="Cross-chain"/><div className="notice warn">Cross-chain swaps run on main networks only. Switch to the main network from the Portfolio page.</div></div></div>

  const amtOk = (() => { try { return !!sell && parseUnits(amount, sell.decimals) > 0n } catch { return false } })()
  const getQuote = async () => {
    if (!acct || !sell || !buy) return
    setBusy(true); setErr('')
    try { const r = await window.slint.bridgeQuote({ accountId: acct.id, from: sell.id, to: buy.id, amount, slippageBps: slip, recipient: custom ? recipient.trim() : undefined }); setReview(r); setStatus(null); setLeft(Math.round((r.expiresAt - Date.now()) / 1000)) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!review) return
    setBusy(true); setErr('')
    try {
      await window.slint.bridgeConfirm(review.id)
      const tick = async () => { try { const s = await window.slint.bridgeStatus(review.id); setStatus(s); if (s.finished) { if (poll.current) clearInterval(poll.current); onChanged() } } catch { /* keep polling */ } }
      await tick(); poll.current = setInterval(() => void tick(), 2000)
    } catch (e) { setErr((e as Error).message); setReview(null) } finally { setBusy(false) }
  }
  const reset = () => { setReview(null); setStatus(null); setAmount(''); setErr('') }
  const stepIcon = (s: 'todo' | 'active' | 'done' | 'failed', n: number) => s === 'done' ? <Check size={16}/> : s === 'active' ? <Loader2 size={16} className="spin"/> : s === 'failed' ? <X size={16}/> : n

  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Cross-chain" sub="Sell on one chain and receive on another, for example TON for ETH, or ETH for Solana or Bitcoin. A third-party service (NEAR Intents) does the exchange; Slint checks its quote against your request before it sends anything."/>
      {loadErr && <div className="err" role="alert">{loadErr}</div>}
      {!review && <>
        <Field label="You sell" hint={held.length ? undefined : 'No supported assets with a balance. Receive some first.'}>
          <div className="row"><select style={{ flex: 1 }} value={sell?.id ?? ''} onChange={e => setSellId(e.target.value)}>{held.map(a => <option key={a.id} value={a.id}>{a.symbol} on {a.chainLabel} · balance {fmtUnits(a.balanceBase!, a.decimals, Math.min(a.decimals, 6))}</option>)}</select>
            <input style={{ flex: 1 }} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.0" aria-label="Amount to sell"/></div></Field>
        {sell && <FromAccountField h={from} decimals={sell.decimals} symbol={sell.symbol}/>}
        <div style={{ display: 'grid', placeItems: 'center', color: 'var(--ink3)' }}><ArrowDownUp size={18}/></div>
        <Field label="You receive">
          <select value={buy?.id ?? ''} onChange={e => setBuyId(e.target.value)}>{groups.map(([label, items]) => <optgroup key={label} label={label}>{items.map(a => <option key={a.id} value={a.id}>{a.symbol}{a.native ? '' : ` · ${a.name}`}</option>)}</optgroup>)}</select></Field>
        <label className="row" style={{ gap: 8, margin: '6px 0' }}><input type="checkbox" checked={custom} onChange={e => setCustom(e.target.checked)}/> Send to a different address (default: your own account on {buy?.networkLabel ?? 'that chain'})</label>
        {custom && <Field label={`Recipient address on ${buy?.networkLabel ?? ''}`}><input className="mono" value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Paste the full address" spellCheck={false}/></Field>}
        <Field label="Slippage tolerance" hint="The most the price may move against you before the swap refunds itself.">
          <Segmented label="Slippage" value={String(slip)} onChange={v => setSlip(+v)} options={[{ v: '50', l: '0.5%' }, { v: '100', l: '1%' }, { v: '200', l: '2%' }, { v: '500', l: '5%' }]}/></Field>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={busy || !acct || !sell || !buy || !amtOk || (custom && !recipient.trim())} onClick={() => void getQuote()}>{busy ? 'Getting quote…' : 'Get quote'}</button>
      </>}
      {review && <>
        <p className="muted" style={{ marginTop: 0 }}>{status ? 'Following your swap.' : left > 0 ? `Quote valid for ${left}s. Check every line.` : 'This quote expired. Get a new one.'}</p>
        <dl className="review">
          <div><dt>From account</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
          <div><dt>You sell</dt><dd><b>{u(review.sell.amountBase, review.sell.decimals)} {review.sell.symbol}</b> <small className="muted">on {review.sell.networkLabel}</small></dd></div>
          <div><dt>You receive (about)</dt><dd><b>{u(review.buy.expectedBase, review.buy.decimals)} {review.buy.symbol}</b> <small className="muted">on {review.buy.networkLabel}{review.usdOut ? ` · about $${review.usdOut.toFixed(2)}` : ''}</small></dd></div>
          <div><dt>Minimum received</dt><dd>{u(review.buy.minBase, review.buy.decimals)} {review.buy.symbol} <small className="muted">at {pct(review.slippageBps)} slippage</small></dd></div>
          <div><dt>Paid out to</dt><dd>{review.recipientIsOwn ? 'Your own account' : <b>Another address</b>}<div className="mono">{review.recipient}</div></dd></div>
          <div><dt>Deposit address</dt><dd><div className="mono">{review.depositAddress}</div><small className="muted">One-time address from the swap service. Slint sends your {review.sell.symbol} here for you.</small></dd></div>
          <div><dt>Slint fee</dt><dd>{review.fee ? <>{pct(review.fee.bps)} · {u(review.fee.amountBase, review.sell.decimals)} {review.sell.symbol} <small className="muted">sent to {review.fee.to} as a separate transfer after the deposit confirms, on top of the amount you sell. It costs a second network fee.</small></> : 'None'}</dd></div>
          {review.timeEstimateSec !== null && <div><dt>Time</dt><dd>about {review.timeEstimateSec < 90 ? `${review.timeEstimateSec} seconds` : `${Math.round(review.timeEstimateSec / 60)} minutes`} after the transfer confirms</dd></div>}
        </dl>
        {review.warnings.map((w, i) => <div key={i} className={i === review.warnings.length - 1 ? 'notice' : 'notice warn'}>{w}</div>)}
        <div className="sec">Progress</div>
        <div className="list-row"><span aria-hidden="true">{stepIcon(status?.send ?? 'todo', 1)}</span><div className="grow"><b>Send {review.sell.symbol} to the deposit address</b><small>{!status || status.send === 'todo' ? 'Waiting' : status.send === 'active' ? 'In progress…' : status.send === 'done' ? 'Sent' : 'Failed'}</small></div>
          {status?.sendUrl && <button className="linkish" onClick={() => void window.slint.openExplorer(status.sendUrl!)}>View <ExternalLink size={11}/></button>}</div>
        <div className="list-row"><span aria-hidden="true">{status?.ok ? <Check size={16}/> : status?.finished ? <X size={16}/> : status?.send === 'done' ? <Loader2 size={16} className="spin"/> : 2}</span><div className="grow"><b>Receive {review.buy.symbol} on {review.buy.networkLabel}</b><small>{PROVIDER_TEXT[status?.provider ?? 'WAITING']}</small></div>
          {status?.outUrl && <button className="linkish" onClick={() => void window.slint.openExplorer(status.outUrl!)}>View <ExternalLink size={11}/></button>}</div>
        {status?.error && <div className={status.ok ? 'notice' : 'err'} role="alert">{status.error}</div>}
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row" style={{ marginTop: 12 }}>
          {!status && <><button className="ghost-btn" onClick={() => { void window.slint.bridgeCancel(review.id).catch(() => {}); reset() }}>Back</button>
            <button className="btn-primary" disabled={busy || left === 0} onClick={() => void confirm()}>{busy ? 'Starting…' : left === 0 ? 'Expired' : 'Confirm swap'}</button></>}
          {status?.finished && <button className="btn-primary" onClick={reset}>Done</button>}
          {status && !status.finished && <small className="muted">You can leave this page; the swap continues while Slint is open.</small>}
        </div>
      </>}
    </div></div>
  )
}
