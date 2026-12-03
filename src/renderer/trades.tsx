import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import type { Family } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { parseUnits } from '../core/amounts'
import { verifiedFor } from '../core/tokens'
import { netFamily, itemFamily, type ItemKind } from '../core/tradeKinds'
import type { TradeBody } from '../core/trade'
import { CopyButton, Field, PageHead } from './components/ui'
import type { Acct } from './types'

interface TradeView { id: string; role: 'seller' | 'buyer'; body: TradeBody; sigStatus: 'valid' | 'unsigned' | 'invalid' | 'unverifiable'; parties: { buyer?: { receiveWallet: string; payFrom: string }; paymentTx?: string }; verdict?: { stage: string; itemWith: string; paid: boolean; lines: string[] }; checkedAt?: number; code: string }
const KINDS: { v: ItemKind; l: string }[] = [{ v: 'ton-username', l: 'Telegram username' }, { v: 'ton-domain', l: '.ton domain' }, { v: 'ton-nft', l: 'TON NFT (by address)' }, { v: 'evm-nft', l: 'Ethereum-network NFT' }]
const PAY_NETS = [{ k: 'ton', l: 'TON' }, { k: 'ethereum', l: 'Ethereum' }, { k: 'base', l: 'Base' }, { k: 'polygon', l: 'Polygon' }, { k: 'arbitrum', l: 'Arbitrum' }, { k: 'optimism', l: 'Optimism' }, { k: 'bsc', l: 'BNB Chain' }, { k: 'avalanche', l: 'Avalanche' }]
const NATIVE: Record<string, { symbol: string; decimals: number }> = { ton: { symbol: 'TON', decimals: 9 }, bsc: { symbol: 'BNB', decimals: 18 }, polygon: { symbol: 'POL', decimals: 18 }, avalanche: { symbol: 'AVAX', decimals: 18 } }
const STAGE: Record<string, { text: string; cls: string }> = { waiting: { text: 'Waiting', cls: '' }, 'item-moved': { text: 'Item delivered, payment not confirmed', cls: '' }, paid: { text: 'Paid, item not delivered', cls: '' }, completed: { text: 'Completed', cls: '' }, warning: { text: 'Warning', cls: 'watch' } }
const short = (a: string) => (a.length > 18 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a)

/** Peer-to-peer trades: no server, no escrow. Slint writes the agreement and checks the chain; the two people exchange directly. */
export function TradesPage({ accts, preview }: { accts: Acct[]; preview: boolean }) {
  const [list, setList] = useState<TradeView[]>([]); const [open, setOpen] = useState<string | null>(null); const [mode, setMode] = useState<'list' | 'sell' | 'accept'>('list'); const [err, setErr] = useState('')
  const load = useCallback(() => { if (!preview) void window.slint.tradeList().then(setList).catch(e => setErr((e as Error).message)) }, [preview])
  useEffect(load, [load])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Trades"/><div className="notice">Trades are not available in preview mode.</div></div></div>
  const cur = list.find(t => t.id === open)
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Trades" sub="Sell or buy usernames and NFTs person to person. Slint holds nothing: it records the deal and checks the blockchain to see who owns the item and whether the payment arrived."
        right={mode === 'list' && !cur && <div className="row"><button className="btn-primary" onClick={() => setMode('sell')}>I'm selling</button><button className="ghost-btn" onClick={() => setMode('accept')}>I have a trade code</button></div>}/>
      <div className="notice warn"><b>Slint is not an escrow and not a middleman.</b> Whoever sends first can be cheated. Check the item's owner and the other person's history before you send anything, never send to a "middleman" someone else introduces, and for anything valuable use a trusted escrow. Slint only reports what the blockchain shows.</div>
      {err && <div className="err" role="alert">{err}</div>}
      {mode === 'sell' && <SellForm accts={accts} onDone={t => { setMode('list'); setOpen(t.id); load() }} onCancel={() => setMode('list')}/>}
      {mode === 'accept' && <AcceptForm onDone={t => { setMode('list'); setOpen(t.id); load() }} onCancel={() => setMode('list')}/>}
      {mode === 'list' && cur && <Detail t={cur} accts={accts} onBack={() => setOpen(null)} onChanged={load}/>}
      {mode === 'list' && !cur && <>
        {list.map(t => <button key={t.id} className="list-row" style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => setOpen(t.id)}>
          <div className="grow"><b>{t.body.item.label}</b> <span className="tag">{t.role === 'seller' ? 'selling' : 'buying'}</span>{t.verdict && <span className={`tag ${STAGE[t.verdict.stage]?.cls}`}>{STAGE[t.verdict.stage]?.text}</span>}
            <small>{fmtUnits(t.body.price.amountBase, t.body.price.decimals, Math.min(t.body.price.decimals, 8))} {t.body.price.symbol} · seller {short(t.body.seller.itemWallet)}</small></div></button>)}
        {!list.length && <div className="notice">No trades yet. Start one with "I'm selling", or paste a code someone sent you.</div>}
      </>}
    </div></div>
  )
}

function useAccountPicker(accts: Acct[], family: 'ton' | 'evm') {
  return accts.filter(a => a.family === family && a.network === 'mainnet' && a.kind !== 'watch')
}

function SellForm({ accts, onDone, onCancel }: { accts: Acct[]; onDone: (t: TradeView) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ItemKind>('ton-username'); const [ref, setRef] = useState(''); const [net, setNet] = useState('ethereum'); const [tokenId, setTokenId] = useState('')
  const [wallet, setWallet] = useState(''); const [payNet, setPayNet] = useState('ton'); const [asset, setAsset] = useState('native'); const [amount, setAmount] = useState(''); const [payTo, setPayTo] = useState(''); const [note, setNote] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const itemFam = itemFamily(kind), payFam = netFamily(payNet)
  const mineItem = useAccountPicker(accts, itemFam), minePay = useAccountPicker(accts, payFam)
  const tokens = useMemo(() => verifiedFor(payNet), [payNet])
  const meta = asset === 'native' ? (NATIVE[payNet] ?? { symbol: 'ETH', decimals: 18 }) : (tokens.find(t => t.address === asset) ?? { symbol: '', decimals: 18 })
  useEffect(() => { setAsset('native') }, [payNet])
  const create = async () => {
    setErr(''); setBusy(true)
    try {
      const amountBase = parseUnits(amount, meta.decimals).toString()
      onDone(await window.slint.tradeCreate({ item: { kind, ref, network: kind === 'evm-nft' ? net : undefined, tokenId: kind === 'evm-nft' ? tokenId : undefined, label: '' }, price: { network: payNet, asset, symbol: meta.symbol, decimals: meta.decimals, amountBase }, itemWallet: wallet, payTo, note: note || undefined }))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const sel = (mine: Acct[], v: string, set: (s: string) => void, label: string, hint?: string) => (
    <Field label={label} hint={hint}><div className="row">{mine.length > 0 && <select value="" onChange={e => e.target.value && set(e.target.value)}><option value="">My accounts…</option>{mine.map(a => <option key={a.id} value={a.address}>{a.name} · {short(a.address)}</option>)}</select>}
      <input style={{ flex: 1 }} value={v} onChange={e => set(e.target.value)} spellCheck={false} placeholder="Paste an address"/></div></Field>)
  return (
    <div className="cust-card" style={{ marginTop: 12 }}><h3>New listing</h3>
      <Field label="What are you selling?"><select value={kind} onChange={e => setKind(e.target.value as ItemKind)}>{KINDS.map(k => <option key={k.v} value={k.v}>{k.l}</option>)}</select></Field>
      <Field label={kind === 'ton-username' ? 'Username' : kind === 'ton-domain' ? 'Domain (name.ton)' : kind === 'ton-nft' ? 'NFT address' : 'Contract address'}><input value={ref} onChange={e => setRef(e.target.value)} spellCheck={false} placeholder={kind === 'ton-username' ? '@name' : ''}/></Field>
      {kind === 'evm-nft' && <div className="cust-grid"><Field label="Network"><select value={net} onChange={e => setNet(e.target.value)}>{PAY_NETS.filter(n => n.k !== 'ton').map(n => <option key={n.k} value={n.k}>{n.l}</option>)}</select></Field><Field label="Token ID"><input value={tokenId} onChange={e => setTokenId(e.target.value)} inputMode="numeric"/></Field></div>}
      {sel(mineItem, wallet, setWallet, 'Wallet that holds it now', mineItem.some(a => a.address === wallet) ? 'This is your wallet, so the request will be signed with it and buyers can see it came from the owner.' : 'Not one of your Slint accounts, so the request will be unsigned.')}
      <div className="cust-grid"><Field label="Payment network"><select value={payNet} onChange={e => setPayNet(e.target.value)}>{PAY_NETS.map(n => <option key={n.k} value={n.k}>{n.l}</option>)}</select></Field>
        <Field label="Payment in"><select value={asset} onChange={e => setAsset(e.target.value)}><option value="native">{(NATIVE[payNet] ?? { symbol: 'ETH' }).symbol} (coin)</option>{tokens.map(t => <option key={t.address} value={t.address}>{t.symbol}</option>)}</select></Field></div>
      <Field label={`Price (${meta.symbol})`}><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.0"/></Field>
      {sel(minePay, payTo, setPayTo, 'Pay me at (on the payment network)')}
      <Field label="Note for the buyer (optional)"><input value={note} maxLength={200} onChange={e => setNote(e.target.value)}/></Field>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="btn-primary" disabled={busy || !ref.trim() || !wallet.trim() || !payTo.trim() || !amount.trim()} onClick={() => void create()}>Create trade code</button><button className="ghost-btn" onClick={onCancel}>Cancel</button></div>
    </div>
  )
}

function AcceptForm({ onDone, onCancel }: { onDone: (t: TradeView) => void; onCancel: () => void }) {
  const [code, setCode] = useState(''); const [err, setErr] = useState('')
  return (
    <div className="cust-card" style={{ marginTop: 12 }}><h3>Open a trade code</h3>
      <Field label="Trade code (starts with slinttrade1.)"><textarea rows={4} value={code} onChange={e => setCode(e.target.value)} spellCheck={false}/></Field>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="btn-primary" disabled={!code.trim()} onClick={() => void window.slint.tradeImport(code).then(onDone).catch(e => setErr((e as Error).message))}>Open</button><button className="ghost-btn" onClick={onCancel}>Cancel</button></div>
    </div>
  )
}

function Detail({ t, accts, onBack, onChanged }: { t: TradeView; accts: Acct[]; onBack: () => void; onChanged: () => void }) {
  const b = t.body; const itemFam = itemFamily(b.item.kind), payFam = netFamily(b.price.network)
  const [recv, setRecv] = useState(t.parties.buyer?.receiveWallet ?? ''); const [from, setFrom] = useState(t.parties.buyer?.payFrom ?? ''); const [tx, setTx] = useState(t.parties.paymentTx ?? '')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const mineRecv = accts.filter(a => a.family === (itemFam as Family) && a.network === 'mainnet' && a.kind !== 'watch'), mineFrom = accts.filter(a => a.family === (payFam as Family) && a.network === 'mainnet' && a.kind !== 'watch')
  const run = async (fn: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await fn(); onChanged() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const save = () => (recv.trim() && from.trim() ? window.slint.tradeUpdate(t.id, { buyer: { receiveWallet: recv, payFrom: from }, paymentTx: tx }) : Promise.resolve(null))
  const v = t.verdict
  return (
    <div style={{ marginTop: 12 }}>
      <button className="linkish" onClick={onBack}>← All trades</button>
      <div className="row sb" style={{ marginTop: 6 }}><h2 style={{ margin: 0 }}>{b.item.label}</h2>{v && <span className={`tag ${STAGE[v.stage]?.cls}`}>{STAGE[v.stage]?.text}</span>}</div>
      <dl className="review">
        <div><dt>Item</dt><dd>{KINDS.find(k => k.v === b.item.kind)?.l}: <span className="mono">{b.item.ref}{b.item.tokenId ? ` #${b.item.tokenId}` : ''}</span></dd></div>
        <div><dt>Price</dt><dd><b>{fmtUnits(b.price.amountBase, b.price.decimals, Math.min(b.price.decimals, 8))} {b.price.symbol}</b> on {PAY_NETS.find(n => n.k === b.price.network)?.l}</dd></div>
        <div><dt>Seller's wallet (holds the item)</dt><dd className="mono">{b.seller.itemWallet}</dd></div>
        <div><dt>Seller is paid at</dt><dd className="mono">{b.seller.payTo}</dd></div>
        {b.note && <div><dt>Note</dt><dd>{b.note}</dd></div>}
        <div><dt>Signature</dt><dd>{t.sigStatus === 'valid' ? <span className="tag">signed by the wallet that holds the item</span> : t.sigStatus === 'unsigned' ? <span className="tag watch">unsigned: anyone could have written this</span> : t.sigStatus === 'invalid' ? <span className="tag watch">INVALID: this request was altered or forged</span> : <span className="tag watch">could not be checked right now</span>}</dd></div>
      </dl>
      <div className="row"><CopyButton text={t.code} label="Copy trade code"/></div>
      <div className="sec">Buyer details</div>
      <Field label="Wallet that will receive the item">
        <div className="row">{mineRecv.length > 0 && <select value="" onChange={e => e.target.value && setRecv(e.target.value)}><option value="">My accounts…</option>{mineRecv.map(a => <option key={a.id} value={a.address}>{a.name}</option>)}</select>}<input style={{ flex: 1 }} value={recv} onChange={e => setRecv(e.target.value)} spellCheck={false}/></div></Field>
      <Field label="Wallet that will pay">
        <div className="row">{mineFrom.length > 0 && <select value="" onChange={e => e.target.value && setFrom(e.target.value)}><option value="">My accounts…</option>{mineFrom.map(a => <option key={a.id} value={a.address}>{a.name}</option>)}</select>}<input style={{ flex: 1 }} value={from} onChange={e => setFrom(e.target.value)} spellCheck={false}/></div></Field>
      <Field label="Payment transaction ID (once paid)" hint="Paste the ID from your wallet or the sender's receipt. Slint finds it on-chain and checks sender, receiver, token and amount."><input value={tx} onChange={e => setTx(e.target.value)} spellCheck={false}/></Field>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="btn-primary" disabled={busy} onClick={() => void run(async () => { await save(); await window.slint.tradeCheck(t.id) })}><RefreshCw size={15}/> Save and check the chain</button>
        <button className="ghost-btn" onClick={() => { if (window.confirm('Delete this trade from Slint? Nothing on-chain changes.')) void window.slint.tradeDelete(t.id).then(() => { onBack(); onChanged() }) }}><Trash2 size={15}/> Delete</button></div>
      {v && <>
        <div className="sec">What the blockchain shows{t.checkedAt ? <small className="muted"> · checked {new Date(t.checkedAt).toLocaleTimeString()}</small> : null}</div>
        {v.lines.map((l, i) => <div key={i} className={`notice ${/WARNING|not accepted/.test(l) ? 'warn' : ''}`}>{l}</div>)}
        {v.stage === 'completed' && <div className="notice">Completed: the item is in the buyer's wallet and the payment matches the agreement.</div>}
      </>}
    </div>
  )
}
