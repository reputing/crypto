import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { ExternalLink } from 'lucide-react'
import type { AssetView, Env, SendReview } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { parseUnits } from '../core/amounts'
import { Dialog } from './components/Dialog'
import { CopyButton, Field } from './components/ui'
import { netLabel, type Acct } from './types'

const TESTBADGE = <span className="tag test">TEST NETWORK · no real value</span>

/** Receive: pick the account/network (and a specific asset); QR and copy both encode exactly the address printed. */
export function ReceiveDialog({ accounts, env, asset, onClose, preview }: { accounts: Acct[]; env: Env; asset: AssetView | null; onClose: () => void; preview: boolean }) {
  const candidates = useMemo(() => accounts.filter(a => a.network === env && (!asset || a.family === asset.chain)), [accounts, env, asset])
  const [id, setId] = useState(candidates[0]?.id ?? '')
  const acct = candidates.find(a => a.id === id) ?? candidates[0]
  const [qr, setQr] = useState('')
  useEffect(() => { if (acct) void QRCode.toDataURL(acct.address, { margin: 1, width: 232 }).then(setQr) }, [acct?.address])
  if (preview) return <Dialog title="Receive" onClose={onClose}><div className="notice">This is preview data, not a wallet. Open a real wallet to get a receiving address.</div></Dialog>
  const what = asset ? `${asset.name} (${asset.symbol})` : acct ? (acct.family === 'bitcoin' ? 'Bitcoin (BTC)' : acct.family === 'evm' ? 'ETH and ERC-20 tokens' : 'SOL and SPL tokens') : ''
  return (
    <Dialog title={`Receive ${asset?.symbol ?? ''}`.trim()} onClose={onClose}>
      {!acct ? <div className="notice">No account for this network.</div> : <>
        {candidates.length > 1 && <Field label="Account"><select value={acct.id} onChange={e => setId(e.target.value)}>{candidates.map(a => <option key={a.id} value={a.id}>{a.name} · {netLabel(a)}</option>)}</select></Field>}
        <p style={{ margin: '4px 0 10px' }}>Network: <b>{netLabel(acct)}</b> {env === 'testnet' && TESTBADGE}</p>
        <div style={{ textAlign: 'center' }}>{qr && <div className="qr"><img src={qr} width={232} height={232} alt={`QR code for ${acct.address}`}/></div>}</div>
        <div className="mono" aria-label="Full address" style={{ margin: '12px 0' }}>{acct.address}</div>
        <div className="row"><CopyButton text={acct.address} label="Copy address"/></div>
        <div className="notice warn" style={{ marginTop: 14 }}>Only send <b>{what}</b> on <b>{netLabel(acct)}</b> to this address. Assets sent on a different network can be lost.</div>
        {acct.kind === 'watch' && <div className="notice">Watch-only account: you can receive here but cannot sign from it.</div>}
      </>}
    </Dialog>
  )
}

type SendStep = 'form' | 'review' | 'sent'
/** Send: form -> prepare (privileged process builds and freezes the payload) -> review -> single confirm. */
export function SendDialog({ accounts, assets, env, initial, onClose, onSent, preview }: { accounts: Acct[]; assets: AssetView[]; env: Env; initial: AssetView | null; onClose: () => void; onSent: () => void; preview: boolean }) {
  const sendable = assets.filter(a => a.listed && (a.native || (a.balanceBase !== null && a.balanceBase !== '0')))
  const [assetId, setAssetId] = useState(initial?.id ?? sendable.find(a => a.chain === 'evm')?.id ?? sendable[0]?.id ?? '')
  const asset = assets.find(a => a.id === assetId)
  const candidates = accounts.filter(a => a.network === env && asset && a.family === asset.chain && a.kind === 'hd')
  const [accId, setAccId] = useState(candidates[0]?.id ?? '')
  const acct = candidates.find(a => a.id === accId) ?? candidates[0]
  const [to, setTo] = useState(''); const [amount, setAmount] = useState(''); const [max, setMax] = useState(false)
  const [step, setStep] = useState<SendStep>('form'); const [review, setReview] = useState<SendReview | null>(null)
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [result, setResult] = useState<{ hash: string; explorerUrl: string } | null>(null)
  const [left, setLeft] = useState(0)
  useEffect(() => { if (!review) return; const t = setInterval(() => setLeft(Math.max(0, Math.round((review.expiresAt - Date.now()) / 1000))), 500); return () => clearInterval(t) }, [review])
  useEffect(() => () => { if (review && step === 'review') void window.slint.cancelSend(review.id).catch(() => {}) }, [review, step])
  if (preview) return <Dialog title="Send" onClose={onClose}><div className="notice">This is preview data, not a wallet. Open a real wallet to send.</div></Dialog>
  const unsupported = asset && asset.chain !== 'evm'
  const amtOk = max || (() => { try { return parseUnits(amount, asset?.decimals ?? 18) > 0n } catch { return false } })()
  const prepare = async () => {
    if (!acct || !asset) return
    setBusy(true); setErr('')
    try { const r = await window.slint.prepareSend({ accountId: acct.id, assetId: asset.id, to, amount: max ? 'max' : amount }); setReview(r); setLeft(Math.round((r.expiresAt - Date.now()) / 1000)); setStep('review') }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!review) return
    setBusy(true); setErr('')
    try { setResult(await window.slint.confirmSend(review.id)); setStep('sent'); onSent() }
    catch (e) { setErr((e as Error).message); setReview(null); setStep('form') } finally { setBusy(false) }
  }
  const footer = step === 'form'
    ? <><button className="ghost-btn" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !acct || !to.trim() || !amtOk || !!unsupported} onClick={prepare}>{busy ? 'Preparing…' : 'Review'}</button></>
    : step === 'review' && review
      ? <><button className="ghost-btn" onClick={() => { void window.slint.cancelSend(review.id).catch(() => {}); setReview(null); setStep('form') }}>Back</button>
        <button className="btn-primary" disabled={busy || left === 0 || review.simulation.status === 'reverted'} onClick={confirm}>{busy ? 'Signing…' : left === 0 ? 'Expired' : 'Confirm and send'}</button></>
      : <button className="btn-primary" onClick={onClose}>Done</button>
  return (
    <Dialog title="Send" onClose={onClose} footer={footer} wide>
      {step === 'form' && <>
        <Field label="Asset"><select value={assetId} onChange={e => { setAssetId(e.target.value); setAccId(''); setMax(false) }}>{sendable.map(a => <option key={a.id} value={a.id}>{a.name} ({a.symbol}) · {a.chainLabel}</option>)}</select></Field>
        {unsupported
          ? <div className="notice warn">Sending {asset!.symbol} on {asset!.chainLabel} is not available in this build yet. Ethereum-network assets (ETH and ERC-20 tokens such as USDC and USDT) can be sent now. You can still receive and view this asset.</div>
          : <>
            <Field label="From account"><select value={acct?.id ?? ''} onChange={e => setAccId(e.target.value)}>{candidates.map(a => <option key={a.id} value={a.id}>{a.name} · {netLabel(a)}</option>)}</select></Field>
            {!candidates.length && <div className="notice warn">No signing account on this network (watch-only accounts cannot sign).</div>}
            <Field label="Recipient address" hint={asset ? `Must be an address on ${asset.chainLabel}` : undefined}><input data-autofocus value={to} onChange={e => setTo(e.target.value)} spellCheck={false} autoComplete="off" placeholder="0x…"/></Field>
            <Field label={`Amount (${asset?.symbol})`}>
              <div className="row"><input style={{ flex: 1 }} inputMode="decimal" value={max ? 'Maximum available' : amount} disabled={max} onChange={e => setAmount(e.target.value)} placeholder="0.0"/><button className="ghost-btn" onClick={() => setMax(m => !m)} aria-pressed={max}>{max ? 'Enter amount' : 'Send max'}</button></div>
            </Field>
            {asset?.balanceBase != null && <small className="muted">Available: {fmtUnits(asset.balanceBase, asset.decimals, Math.min(asset.decimals, 8))} {asset.symbol}</small>}
          </>}
        {err && <div className="err" role="alert">{err}</div>}
      </>}
      {step === 'review' && review && <>
        <p className="muted" style={{ marginTop: 0 }}>Check every line. This exact transaction is what will be signed. {left > 0 ? `Valid for ${left}s.` : 'This review expired.'}</p>
        <dl className="review">
          <div><dt>Network</dt><dd>{review.chainLabel} (chain {review.chainId}) {review.env === 'testnet' && TESTBADGE}</dd></div>
          <div><dt>From</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
          <div><dt>To (full address)</dt><dd className="mono">{review.to}</dd></div>
          <div><dt>Amount</dt><dd><b>{fmtUnits(review.amountBase, review.decimals, review.decimals > 8 ? 8 : review.decimals)} {review.symbol}</b></dd></div>
          {review.contract && <div><dt>Token contract</dt><dd className="mono">{review.contract}</dd></div>}
          <div><dt>Network fee (max)</dt><dd>{fmtUnits(review.fee.maxFeeBase, 18, 8)} {review.fee.symbol} <small className="muted">gas {review.fee.gas} × {review.fee.maxFeePerGasGwei} gwei</small></dd></div>
          <div><dt>Remaining after</dt><dd>{fmtUnits(review.remainingBase, review.decimals, Math.min(review.decimals, 8))} {review.remainingSymbol}</dd></div>
          <div><dt>Nonce</dt><dd>{review.nonce}</dd></div>
        </dl>
        {review.simulation.status === 'ok' && <div className="notice">Gas estimation succeeded. This is not a safety guarantee about the recipient.</div>}
        {review.simulation.status === 'unavailable' && <div className="notice warn">Simulation unavailable ({review.simulation.reason}). That does not mean this transaction is safe.</div>}
        {review.simulation.status === 'reverted' && <div className="notice warn">The network predicts this transaction would fail: {review.simulation.reason}. Sending is blocked.</div>}
        {err && <div className="err" role="alert">{err}</div>}
      </>}
      {step === 'sent' && result && <>
        <h3 style={{ marginBottom: 6 }}>Submitted</h3>
        <p>Your transaction was broadcast. It is <b>pending</b> until the network confirms it; Slint checks its status automatically and lists it in Activity.</p>
        <div className="mono">{result.hash}</div>
        <div className="row" style={{ marginTop: 10 }}><CopyButton text={result.hash} label="Copy hash"/><button className="ghost-btn" onClick={() => void window.slint.openExplorer(result.explorerUrl)}><ExternalLink size={15}/>View on explorer</button></div>
      </>}
    </Dialog>
  )
}

export function PreviewNote({ onClose, what }: { onClose: () => void; what: string }) {
  return <Dialog title={what} onClose={onClose}><div className="notice">This is preview data, not your wallet.</div></Dialog>
}
void (null as unknown as Env)
