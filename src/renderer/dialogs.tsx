import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { ExternalLink } from 'lucide-react'
import type { AssetView, Env, SendReview } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { parseUnits } from '../core/amounts'
import { wrongNetworkMessage } from '../core/address'
import { checkRecipient, guardWarnings } from '../core/guard'
import { Dialog } from './components/Dialog'
import { NetworkPicker } from './components/NetworkPicker'
import { CopyButton, Field, Switch } from './components/ui'
import { usePrefs } from './prefs'
import { netLabel, type Acct } from './types'

const TESTBADGE = <span className="tag test">TEST NETWORK · no real value</span>

/** Receive: pick the asset and the NETWORK; the QR and copy button both encode exactly the address printed. */
export function ReceiveDialog({ accounts, env, asset, members, onClose, preview }: { accounts: Acct[]; env: Env; asset: AssetView | null; members?: AssetView[]; onClose: () => void; preview: boolean }) {
  const [sel, setSel] = useState<string>(asset?.network ?? '')
  const cur = members?.find(m => m.network === sel) ?? asset
  const candidates = useMemo(() => accounts.filter(a => a.network === env && (!cur || a.family === cur.chain)), [accounts, env, cur])
  const [id, setId] = useState(candidates[0]?.id ?? '')
  const acct = candidates.find(a => a.id === id) ?? candidates[0]
  const [qr, setQr] = useState('')
  useEffect(() => { if (acct) void QRCode.toDataURL(acct.address, { margin: 1, width: 232 }).then(setQr) }, [acct?.address])
  if (preview) return <Dialog title="Receive" onClose={onClose}><div className="notice">This is preview data, not a wallet. Open a real wallet to get a receiving address.</div></Dialog>
  const what = cur ? `${cur.name} (${cur.symbol})` : acct ? 'assets on this network' : ''
  const where = cur?.chainLabel ?? (acct ? netLabel(acct) : '')
  return (
    <Dialog title={`Receive ${cur?.symbol ?? ''}`.trim()} onClose={onClose}>
      {!acct ? <div className="notice">No account for this network.</div> : <>
        {members && members.length > 1 && <div style={{ marginBottom: 10 }}><NetworkPicker label="Receive on network" value={sel || members[0].network} onChange={setSel} rows={members.map(m => ({ key: m.network, label: m.chainLabel, amount: '', icon: m }))}/></div>}
        {candidates.length > 1 && <Field label="Account"><select value={acct.id} onChange={e => setId(e.target.value)}>{candidates.map(a => <option key={a.id} value={a.id}>{a.name} · {netLabel(a)}</option>)}</select></Field>}
        <p style={{ margin: '4px 0 10px' }}>Network: <b>{where}</b> {env === 'testnet' && TESTBADGE}</p>
        <div style={{ textAlign: 'center' }}>{qr && <div className="qr"><img src={qr} width={232} height={232} alt={`QR code for ${acct.address}`}/></div>}</div>
        <div className="mono" aria-label="Full address" style={{ margin: '12px 0' }}>{acct.address}</div>
        <div className="row"><CopyButton text={acct.address} label="Copy address"/></div>
        <div className="notice warn" style={{ marginTop: 14 }}>Only send <b>{what}</b> on <b>{where}</b> to this address. Funds sent on a different network or chain are not guaranteed to be recoverable.</div>
        {acct.family === 'evm' && <div className="notice" style={{ marginTop: 8 }}>This address is the same on every Ethereum-type network (Ethereum, Base, Optimism, Arbitrum, Polygon, BNB, Avalanche). If someone sent funds on a different one of those networks, they are still yours: switch the network above to see them.</div>}
        {acct.family === 'ton' && <div className="notice" style={{ marginTop: 8 }}>TON accepts Toncoin and TON-network tokens (jettons, such as USDT on TON). Tokens that arrive here show up under Assets, even ones Slint does not recognise.</div>}
        {acct.kind === 'watch' && <div className="notice">Watch-only account: you can receive here but cannot sign from it.</div>}
      </>}
    </Dialog>
  )
}

type SendStep = 'form' | 'review' | 'sent'
/** Send: network-explicit form -> prepare (privileged process freezes the payload) -> review -> single confirm -> copyable transaction link. */
export function SendDialog({ accounts, assets, env, initial, prefillTo, mode = 'send', onClose, onSent, preview }: { accounts: Acct[]; assets: AssetView[]; env: Env; initial: AssetView | null; prefillTo?: string; mode?: 'send' | 'move'; onClose: () => void; onSent: () => void; preview: boolean }) {
  const sendable = assets.filter(a => a.balanceBase !== null && (a.native ? true : a.balanceBase !== '0') && (!a.native || true))
  const [assetId, setAssetId] = useState(initial?.id ?? sendable.find(a => a.chain === 'evm' && a.native)?.id ?? sendable.find(a => a.chain === 'evm')?.id ?? sendable[0]?.id ?? '')
  const asset = assets.find(a => a.id === assetId)
  const candidates = accounts.filter(a => asset && a.family === asset.chain && a.network === env && a.kind !== 'watch')
  const [accId, setAccId] = useState(candidates[0]?.id ?? '')
  const acct = candidates.find(a => a.id === accId) ?? candidates[0]
  const own = accounts.filter(a => asset && a.family === asset.chain && a.network === env && a.id !== acct?.id)
  const [to, setTo] = useState(prefillTo ?? ''); const [book, setBook] = useState<{ id: string; name: string; family: string; network: string; address: string }[]>([])
  useEffect(() => { if (!preview) void window.slint.contacts().then(setBook).catch(() => {}) }, [preview])
  const [amount, setAmount] = useState(''); const [max, setMax] = useState(mode === 'move')
  const [step, setStep] = useState<SendStep>('form'); const [review, setReview] = useState<SendReview | null>(null)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [result, setResult] = useState<{ hash: string; explorerUrl: string } | null>(null)
  const [ack, setAck] = useState(false)
  // Names (alice.eth, alice.ton, @alice) are looked up in the privileged process. The result is shown in full and only used when you press the button; it never silently replaces what you typed.
  const [named, setNamed] = useState<{ for: string; address?: string; name?: string; source?: string; error?: string } | null>(null)
  useEffect(() => {
    const q = to.trim(); setNamed(null); if (!/^@?[a-z0-9_.-]+\.(eth|ton|t\.me)$|^@[a-z][a-z0-9_]{3,31}$/i.test(q)) return
    const t = setTimeout(() => { void window.slint.resolveName(q).then(r => setNamed(asset && r.family !== asset.chain ? { for: q, error: `${r.name} is a ${r.family === 'evm' ? 'Ethereum' : 'TON'} name, but you are sending ${asset.symbol} on ${asset.chainLabel}.` } : { for: q, address: r.address, name: r.name, source: r.source })).catch(e => setNamed({ for: q, error: (e as Error).message })) }, 450)
    return () => clearTimeout(t)
  }, [to, asset?.chain]) // eslint-disable-line react-hooks/exhaustive-deps
  const [left, setLeft] = useState(0); const [speed, setSpeed] = useState<'slow' | 'normal' | 'fast'>('normal'); const [memo, setMemo] = useState('')
  useEffect(() => { if (!review) return; const t = setInterval(() => setLeft(Math.max(0, Math.round((review.expiresAt - Date.now()) / 1000))), 500); return () => clearInterval(t) }, [review])
  useEffect(() => () => { if (review && step === 'review') void window.slint.cancelSend(review.id).catch(() => {}) }, [review, step])
  if (preview) return <Dialog title="Send" onClose={onClose}><div className="notice">This is preview data, not a wallet. Open a real wallet to send.</div></Dialog>
  const utxo = asset?.chain === 'bitcoin' || asset?.chain === 'litecoin'; const evm = asset?.chain === 'evm'; const isTon = asset?.chain === 'ton'
  const wrong = asset && to.trim() ? wrongNetworkMessage(to, asset.chain, env) : null
  // Instant check while typing or pasting, against what this window knows (your accounts and address book). The review repeats it with your sent history too.
  const live = asset && to.trim() && !wrong ? checkRecipient(to, { own: accounts.filter(a => a.family === asset.chain && a.network === env).map(a => a.address), contacts: book.filter(c => c.family === asset.chain && c.network === env).map(c => c.address), sent: [] }) : null
  const amtOk = max || (() => { try { return parseUnits(amount, asset?.decimals ?? 18) > 0n } catch { return false } })()
  const prepare = async () => {
    if (!acct || !asset) return
    setBusy(true); setErr('')
    try { const r = await window.slint.prepareSend({ accountId: acct.id, assetId: asset.id, to, amount: max ? 'max' : amount, ...(utxo || evm ? { speed } : {}), ...(isTon && memo.trim() ? { memo: memo.trim() } : {}) }); setReview(r); setAck(false); setLeft(Math.round((r.expiresAt - Date.now()) / 1000)); setStep('review') }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!review) return
    setBusy(true); setErr('')
    try { setResult(await window.slint.confirmSend(review.id)); setStep('sent'); onSent() }
    catch (e) { setErr((e as Error).message); setReview(null); setStep('form') } finally { setBusy(false) }
  }
  const title = mode === 'move' ? 'Move funds' : 'Send'
  const footer = step === 'form'
    ? <><button className="ghost-btn" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !acct || !to.trim() || !amtOk || !!wrong} onClick={prepare}>{busy ? 'Preparing…' : 'Review'}</button></>
    : step === 'review' && review
      ? <><button className="ghost-btn" onClick={() => { void window.slint.cancelSend(review.id).catch(() => {}); setReview(null); setStep('form') }}>Back</button>
        <button className="btn-primary" disabled={busy || left === 0 || review.simulation.status === 'reverted' || (!!review.guard?.lookalikeOf && !ack)} onClick={confirm}>{busy ? 'Signing…' : left === 0 ? 'Expired' : 'Confirm and send'}</button></>
      : <button className="btn-primary" onClick={onClose}>Done</button>
  return (
    <Dialog title={title} onClose={onClose} footer={footer} wide>
      {step === 'form' && <>
        <Field label="Asset and network" hint="Every asset is listed per network. Make sure the network matches where the recipient expects the funds."><select value={assetId} onChange={e => { setAssetId(e.target.value); setAccId(''); if (mode !== 'move') setMax(false) }}>{sendable.map(a => <option key={a.id} value={a.id}>{a.name} ({a.symbol}) · on {a.chainLabel}{a.listed ? '' : ' · unverified'}</option>)}</select></Field>
        {<>
            <Field label="From account"><select value={acct?.id ?? ''} onChange={e => setAccId(e.target.value)}>{candidates.map(a => <option key={a.id} value={a.id}>{a.name} · {netLabel(a)}</option>)}</select></Field>
            {!candidates.length && <div className="notice warn">No signing account on this network (watch-only accounts cannot sign).</div>}
            {mode === 'move'
              ? <Field label="Move to one of your accounts"><select value={to} onChange={e => setTo(e.target.value)}><option value="">Choose an account</option>{own.map(a => <option key={a.id} value={a.address}>{a.name} · {a.address.slice(0, 10)}…{a.address.slice(-6)}</option>)}</select></Field>
              : <><Field label="Recipient address" hint={asset ? `Must be an address on ${asset.chainLabel}` : undefined}><input data-autofocus value={to} onChange={e => setTo(e.target.value)} spellCheck={false} autoComplete="off" placeholder="Paste the full address, or a name like alice.eth, alice.ton or @alice"/></Field>
                {asset && book.filter(c => c.family === asset.chain && c.network === env).length > 0 && <Field label="Or choose from your address book"><select value="" onChange={e => e.target.value && setTo(e.target.value)}><option value="">Address book…</option>{book.filter(c => c.family === asset.chain && c.network === env).map(c => <option key={c.id} value={c.address}>{c.name} · {c.address.slice(0, 10)}…{c.address.slice(-6)}</option>)}</select></Field>}</>}
            {named?.address && <div className="notice" role="status"><b>{named.name}</b> points to <span className="mono">{named.address}</span> <small className="muted">({named.source})</small> <button className="linkish" onClick={() => setTo(named.address!)}>Use this address</button><div className="muted">Names can be changed by their owner. Check the address, not just the name.</div></div>}
            {named?.error && <div className="notice warn" role="alert">{named.error}</div>}
            {wrong && !named && <div className="notice warn" role="alert">{wrong}</div>}
            {live?.lookalikeOf && <div className="err" role="alert"><b>Possible address-poisoning scam.</b> {guardWarnings(live)[0]}</div>}
            <Field label={`Amount (${asset?.symbol})`}>
              <div className="row"><input style={{ flex: 1 }} inputMode="decimal" value={max ? 'Maximum available' : amount} disabled={max} onChange={e => setAmount(e.target.value)} placeholder="0.0"/>{mode !== 'move' && <button className="ghost-btn" onClick={() => setMax(m => !m)} aria-pressed={max}>{max ? 'Enter amount' : 'Send max'}</button>}</div>
            </Field>
            {utxo && <Field label="Network fee speed" hint="Higher speed costs more and confirms sooner. You see the exact fee before confirming."><select value={speed} onChange={e => setSpeed(e.target.value as 'slow' | 'normal' | 'fast')}><option value="slow">Slow (about 2 hours)</option><option value="normal">Normal (about 30 minutes)</option><option value="fast">Fast (next block)</option></select></Field>}
            {evm && <Field label="Network fee speed" hint="Fast bids a higher tip so the transaction is picked up sooner; slow bids less and may wait. The review shows the most it can cost."><select value={speed} onChange={e => setSpeed(e.target.value as 'slow' | 'normal' | 'fast')}><option value="slow">Slow (cheaper, may take minutes)</option><option value="normal">Normal</option><option value="fast">Fast (higher tip, usually next block)</option></select></Field>}
            {isTon && <Field label="Comment (optional)" hint="Public on-chain. Exchanges often need a memo here; double-check what they ask for."><input value={memo} maxLength={120} onChange={e => setMemo(e.target.value)} placeholder="Optional comment"/></Field>}
            {asset?.balanceBase != null && <small className="muted">Available: {fmtUnits(asset.balanceBase, asset.decimals, Math.min(asset.decimals, 8))} {asset.symbol} on {asset.chainLabel}</small>}
          </>}
        {err && <div className="err" role="alert">{err}</div>}
      </>}
      {step === 'review' && review && <>
        <p className="muted" style={{ marginTop: 0 }}>Check every line. This exact transaction is what will be signed. {left > 0 ? `Valid for ${left}s.` : 'This review expired.'}</p>
        <dl className="review">
          <div><dt>Network</dt><dd>{review.networkLabel}{review.chainId ? ` (chain ${review.chainId})` : ''} {review.env === 'testnet' && TESTBADGE}</dd></div>
          <div><dt>From</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
          <div><dt>To (full address)</dt><dd className="mono">{review.to}</dd></div>
          <div><dt>Amount</dt><dd><b>{fmtUnits(review.amountBase, review.decimals, review.decimals > 8 ? 8 : review.decimals)} {review.symbol}</b></dd></div>
          {review.contract && <div><dt>Token contract</dt><dd className="mono">{review.contract}</dd></div>}
          {review.fees.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{fmtUnits(f.amountBase, f.decimals, Math.min(f.decimals, 8))} {f.symbol}{f.note && <> <small className="muted">{f.note}</small></>}</dd></div>)}
          {review.remaining && <div><dt>Remaining after</dt><dd>{fmtUnits(review.remaining.amountBase, review.remaining.decimals, Math.min(review.remaining.decimals, 8))} {review.remaining.symbol}</dd></div>}
          {review.lines.map((l, i) => <div key={'l' + i}><dt>{l.label}</dt><dd className={l.mono ? 'mono' : undefined}>{l.value}</dd></div>)}
        </dl>
        {review.released && <div className="notice">This send was on hold because of your spending limit and has now been released. Confirm to send it.</div>}
        {review.warnings.map((w, i) => <div key={i} className={review.guard?.lookalikeOf && i === review.warnings.length - 1 ? 'err' : 'notice warn'}>{w}</div>)}
        {review.guard?.lookalikeOf && <label className="row" style={{ gap: 8, marginTop: 8 }}><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)}/> I compared the full address with {review.guard.lookalikeOf} and this is the one I mean.</label>}
        {review.simulation.status === 'ok' && <div className="notice">The network dry-run succeeded. This is not a safety guarantee about the recipient.</div>}
        {review.simulation.status === 'unavailable' && <div className="notice warn">Simulation unavailable ({review.simulation.reason}). That does not mean this transaction is safe.</div>}
        {review.simulation.status === 'reverted' && <div className="notice warn">The network predicts this transaction would fail: {review.simulation.reason}. Sending is blocked.</div>}
        {err && <div className="err" role="alert">{err}</div>}
      </>}
      {step === 'sent' && result && review && <TxReceipt review={review} result={result} memo={isTon ? memo.trim() : ''}/>}
    </Dialog>
  )
}

/** Speed up or cancel a pending EVM transaction: prepared and reviewed like any other send. */
export function ReplaceDialog({ hash, mode, onClose, onDone }: { hash: string; mode: 'speedup' | 'cancel'; onClose: () => void; onDone: () => void }) {
  const [review, setReview] = useState<SendReview | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [res, setRes] = useState<{ hash: string; explorerUrl: string } | null>(null)
  useEffect(() => { let live = true; void window.slint.prepareReplace(hash, mode).then(r => { if (live) setReview(r) }).catch(e => { if (live) setErr((e as Error).message) }); return () => { live = false } }, [hash, mode])
  useEffect(() => () => { if (review && !res) void window.slint.cancelSend(review.id).catch(() => {}) }, [review, res])
  const go = async () => { if (!review) return; setBusy(true); setErr(''); try { setRes(await window.slint.confirmSend(review.id)); onDone() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <Dialog title={mode === 'cancel' ? 'Cancel transaction' : 'Speed up transaction'} onClose={onClose} wide
      footer={res ? <button className="btn-primary" onClick={onClose}>Done</button> : <><button className="ghost-btn" onClick={onClose}>Close</button><button className="btn-primary" disabled={!review || busy} onClick={() => void go()}>{busy ? 'Signing…' : mode === 'cancel' ? 'Confirm cancellation' : 'Confirm speed-up'}</button></>}>
      {!review && !err && <p className="muted">Preparing…</p>}
      {review && !res && <>
        <dl className="review">
          <div><dt>Network</dt><dd>{review.networkLabel}</dd></div>
          <div><dt>Account</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
          {mode !== 'cancel' && <div><dt>Payment</dt><dd><b>{fmtUnits(review.amountBase, review.decimals, Math.min(review.decimals, 8))} {review.symbol}</b> to <span className="mono">{review.to}</span></dd></div>}
          {review.fees.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{fmtUnits(f.amountBase, f.decimals, 8)} {f.symbol} {f.note && <small className="muted">{f.note}</small>}</dd></div>)}
          {review.lines.map((l, i) => <div key={'l' + i}><dt>{l.label}</dt><dd className={l.mono ? 'mono' : undefined}>{l.value}</dd></div>)}
        </dl>
        {review.warnings.map((w, i) => <div key={i} className="notice warn">{w}</div>)}
      </>}
      {res && <><h3 style={{ marginBottom: 6 }}>Submitted</h3><p>The replacement was broadcast. Slint keeps checking which one the network confirms.</p><div className="mono">{res.hash}</div><div className="row" style={{ marginTop: 10 }}><CopyButton text={res.explorerUrl} label="Copy link"/></div></>}
      {err && <div className="err" role="alert">{err}</div>}
    </Dialog>
  )
}

/** Everything about the transaction you just sent. Switchable in Customize or right here. */
function TxReceipt({ review, result, memo }: { review: SendReview; result: { hash: string; explorerUrl: string }; memo: string }) {
  const { p, set } = usePrefs(); const sentAt = useRef(Date.now()).current
  const [d, setD] = useState<{ status: string; confirmations: number | null; block: number | null; feePaid: { amountBase: string; decimals: number; symbol: string } | null } | null>(null)
  useEffect(() => {
    if (!p.txDetails) return
    let live = true; let n = 0
    const tick = async () => { try { const r = await window.slint.txDetail(result.hash); if (live) setD(r); if (r.status === 'pending' || r.status === 'unknown' || !r.confirmations) { if (++n < 60 && live) t = setTimeout(tick, 6000) } } catch { if (++n < 60 && live) t = setTimeout(tick, 6000) } }
    let t = setTimeout(tick, 1500); return () => { live = false; clearTimeout(t) }
  }, [p.txDetails, result.hash])
  const amt = `${fmtUnits(review.amountBase, review.decimals, Math.min(review.decimals, 8))} ${review.symbol}`
  const fee = d?.feePaid ?? (review.fees[0] ? { amountBase: review.fees[0].amountBase, decimals: review.fees[0].decimals, symbol: review.fees[0].symbol } : null)
  const feeText = fee ? `${fmtUnits(fee.amountBase, fee.decimals, Math.min(fee.decimals, 8))} ${fee.symbol}${d?.feePaid ? '' : ' (estimate)'}` : 'n/a'
  const tag = memo || review.lines.find(l => l.label === 'Comment')?.value || ''
  const status = d?.status ?? 'pending'; const conf = d?.confirmations
  const text = [`Slint transaction receipt`, `Status: ${status}${conf ? ` (${conf} confirmation${conf === 1 ? '' : 's'})` : ''}`, `Network: ${review.networkLabel}`, `From: ${review.account.address}`, `To: ${review.to}`, `Amount: ${amt}`, `Network fee: ${feeText}`, `Destination tag / comment: ${tag || 'none'}`, `Transaction ID: ${result.hash}`, `Explorer: ${result.explorerUrl}`, `Sent: ${new Date(sentAt).toISOString()}`].join('\n')
  if (!p.txDetails) return (<>
    <h3 style={{ marginBottom: 6 }}>Submitted</h3><p>Your transaction was broadcast and is listed in Activity.</p>
    <div className="row" style={{ marginTop: 10 }}><CopyButton text={result.explorerUrl} label="Copy link"/><button className="ghost-btn" onClick={() => void window.slint.openExplorer(result.explorerUrl)}><ExternalLink size={15}/>Open in explorer</button></div>
    <div className="row sb" style={{ marginTop: 14 }}><span className="muted">Show full receipt</span><Switch label="Show full receipt" checked={false} onChange={v => set({ txDetails: v })}/></div></>)
  return (<>
    <div className="row sb"><h3 style={{ margin: 0 }}>{status === 'confirmed' ? 'Confirmed' : status === 'failed' ? 'Failed' : 'Submitted'}</h3><span className={`tag ${status === 'failed' ? 'watch' : ''}`}>{status}{conf ? ` · ${conf} confirmation${conf === 1 ? '' : 's'}` : ''}</span></div>
    {status === 'pending' && <p className="muted" style={{ marginTop: 4 }}>Waiting for the network. This updates by itself.</p>}
    <dl className="review">
      <div><dt>Transaction ID</dt><dd className="mono">{result.hash}</dd></div>
      <div><dt>Block explorer</dt><dd className="mono">{result.explorerUrl}</dd></div>
      <div><dt>Network</dt><dd>{review.networkLabel}</dd></div>
      <div><dt>From</dt><dd className="mono">{review.account.address}</dd></div>
      <div><dt>To</dt><dd className="mono">{review.to}</dd></div>
      <div><dt>Amount</dt><dd><b>{amt}</b></dd></div>
      <div><dt>Network fee</dt><dd>{feeText}</dd></div>
      <div><dt>Destination tag / comment</dt><dd>{tag || <span className="muted">none</span>}</dd></div>
      {d?.block != null && <div><dt>Block</dt><dd>{d.block}</dd></div>}
      <div><dt>Sent</dt><dd>{new Date(sentAt).toLocaleString()}</dd></div>
    </dl>
    <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}><CopyButton text={result.hash} label="Copy transaction ID"/><CopyButton text={result.explorerUrl} label="Copy link"/><CopyButton text={text} label="Copy receipt"/><button className="ghost-btn" onClick={() => void window.slint.openExplorer(result.explorerUrl)}><ExternalLink size={15}/>Open in explorer</button></div>
    <div className="row sb" style={{ marginTop: 14 }}><span className="muted">Show full receipt after sending</span><Switch label="Show full receipt" checked onChange={v => set({ txDetails: v })}/></div>
  </>)
}

export function PreviewNote({ onClose, what }: { onClose: () => void; what: string }) {
  return <Dialog title={what} onClose={onClose}><div className="notice">This is preview data, not your wallet.</div></Dialog>
}
void (null as unknown as Env)
