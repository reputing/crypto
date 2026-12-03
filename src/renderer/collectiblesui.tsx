import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, ImageOff } from 'lucide-react'
import type { NftItem, NftList } from '../preload'
import type { SendReview } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { Dialog } from './components/Dialog'
import { Field, PageHead } from './components/ui'
import { usePrefs } from './prefs'

/** Pictures are fetched by the main process (the page itself cannot reach the internet), one at a time as cards scroll into view. */
function Picture({ item }: { item: NftItem }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined); const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current; if (!el || !item.image) { setSrc(null); return }
    let live = true; const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); void window.slint.nftImage(item.image!).then(s => { if (live) setSrc(s) }).catch(() => { if (live) setSrc(null) }) } })
    io.observe(el); return () => { live = false; io.disconnect() }
  }, [item.image])
  return <div ref={ref} style={{ aspectRatio: '1 / 1', background: 'var(--panel-2, rgba(255,255,255,.06))', borderRadius: 10, display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
    {src ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }}/> : <ImageOff size={28} opacity={0.4} aria-label={src === undefined ? 'Loading picture' : 'No picture'}/>}</div>
}

/**
 * Collectibles: NFTs held by your Ethereum-network and TON accounts, with sending. What you see comes from public indexers, so names
 * and pictures are only text and images (never run or opened). Suspected spam is hidden until you ask for it, and never touched by Slint.
 */
export function CollectiblesPage({ preview, onSent }: { preview: boolean; onSent: () => void }) {
  const { p } = usePrefs(); const [data, setData] = useState<NftList | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [spam, setSpam] = useState(false); const [sel, setSel] = useState<NftItem | null>(null)
  const load = useCallback(() => { setBusy(true); setErr(''); void window.slint.nftList(p.env).then(setData).catch(e => setErr((e as Error).message)).finally(() => setBusy(false)) }, [p.env])
  useEffect(() => { if (!preview) load() }, [preview, load])
  const shown = useMemo(() => (data?.items ?? []).filter(i => spam || !i.spam), [data, spam])
  const hidden = (data?.items ?? []).length - (data?.items ?? []).filter(i => !i.spam).length
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Collectibles"/><div className="notice">Not available in preview mode.</div></div></div>
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Collectibles" sub="NFTs on Ethereum networks and TON. Send them to anyone; Slint checks on the chain that you own the item before it signs."/>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}><button className="ghost-btn" disabled={busy} onClick={load}>{busy ? 'Looking…' : 'Refresh'}</button>
        {hidden > 0 && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={spam} onChange={e => setSpam(e.target.checked)}/> Show {hidden} suspected spam</label>}</div>
      {data?.errors.map((e, i) => <div className="notice warn" key={i}>Could not read {e}</div>)}
      {data && !shown.length && !busy && <div className="notice">Nothing here yet. Collectibles you receive on your Ethereum-network or TON accounts show up automatically.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 }}>
        {shown.map(i => (
          <button key={i.id} className="panel" style={{ textAlign: 'left', padding: 8, cursor: 'pointer' }} onClick={() => setSel(i)} aria-label={`${i.name}, ${i.collection}`}>
            <Picture item={i}/><div style={{ marginTop: 6, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</div>
            <small className="muted" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.collection}{i.amount !== '1' ? ` · ×${i.amount}` : ''}</small>
            {i.spam && <small className="tag">suspected spam</small>}</button>))}
      </div>
      {err && <div className="err" role="alert">{err}</div>}
      {sel && <NftDialog item={sel} accountId={data?.sendable[sel.id]} onClose={() => setSel(null)} onSent={() => { onSent(); load() }}/>}
    </div></div>
  )
}

function NftDialog({ item, accountId, onClose, onSent }: { item: NftItem; accountId: string | undefined; onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState(''); const [qty, setQty] = useState('1'); const [review, setReview] = useState<SendReview | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [ack, setAck] = useState(false); const [result, setResult] = useState<{ hash: string; explorerUrl: string } | null>(null)
  const prepare = async () => {
    setBusy(true); setErr('')
    try { setReview(await window.slint.nftPrepare({ accountId: accountId!, network: item.network, standard: item.standard, contract: item.contract, tokenId: item.tokenId, to: to.trim(), amount: item.standard === 'ERC-1155' ? qty : undefined, label: `${item.name} (${item.collection})` })) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const confirm = async () => { if (!review) return; setBusy(true); setErr(''); try { setResult(await window.slint.confirmSend(review.id)); onSent() } catch (e) { setErr((e as Error).message); setReview(null) } finally { setBusy(false) } }
  const footer = result ? <button className="btn-primary" onClick={onClose}>Done</button>
    : review ? <><button className="ghost-btn" onClick={() => { void window.slint.cancelSend(review.id).catch(() => {}); setReview(null); setAck(false) }}>Back</button>
      <button className="btn-primary" disabled={busy || review.simulation.status === 'reverted' || (!!review.guard?.lookalikeOf && !ack)} onClick={() => void confirm()}>{busy ? 'Signing…' : 'Confirm and send'}</button></>
      : <><button className="ghost-btn" onClick={onClose}>Close</button>{accountId && <button className="btn-primary" disabled={busy || !to.trim() || !/^[1-9]\d*$/.test(qty)} onClick={() => void prepare()}>{busy ? 'Preparing…' : 'Review'}</button>}</>
  return (
    <Dialog title={item.name} onClose={onClose} footer={footer} wide>
      {result ? <><div className="notice">Sent. It shows up in Activity while it confirms.</div><a className="linkish" href={result.explorerUrl} target="_blank" rel="noreferrer">View on the explorer <ExternalLink size={13}/></a></>
        : review ? <>
          <dl className="review">
            <div><dt>Network</dt><dd>{review.networkLabel}</dd></div><div><dt>From</dt><dd>{review.account.name}<div className="mono">{review.account.address}</div></dd></div>
            <div><dt>To (full address)</dt><dd className="mono">{review.to}</dd></div>
            {review.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd className={l.mono ? 'mono' : undefined}>{l.value}</dd></div>)}
            {item.standard === 'ERC-1155' && <div><dt>Quantity</dt><dd><b>{review.amountBase}</b></dd></div>}
            {review.fees.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{fmtUnits(f.amountBase, f.decimals, Math.min(f.decimals, 8))} {f.symbol}{f.note && <> <small className="muted">{f.note}</small></>}</dd></div>)}
          </dl>
          {review.warnings.map((w, i) => <div key={i} className={review.guard?.lookalikeOf && i === review.warnings.length - 1 ? 'err' : 'notice warn'}>{w}</div>)}
          {review.guard?.lookalikeOf && <label className="row" style={{ gap: 8, marginTop: 8 }}><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)}/> I compared the full address with {review.guard.lookalikeOf} and this is the one I mean</label>}
          {review.simulation.status === 'ok' && <div className="notice">The network dry-run succeeded. This is not a safety guarantee about the recipient.</div>}
          {review.simulation.status === 'unavailable' && <div className="notice warn">Simulation unavailable ({review.simulation.reason}).</div>}
        </> : <>
          <div style={{ maxWidth: 220, margin: '0 auto 10px' }}><Picture item={item}/></div>
          <small className="muted">{item.collection} · {item.standard}{item.tokenId ? ` · #${item.tokenId.length > 14 ? item.tokenId.slice(0, 6) + '…' + item.tokenId.slice(-4) : item.tokenId}` : ''}{item.spam ? ' · suspected spam' : ''}</small>
          {item.spam && <div className="notice warn">This looks like spam. Do not interact with it or open links in it. Sending it somewhere usually costs fees for nothing.</div>}
          {!accountId ? <div className="notice">This one is held by a watch-only account, so it cannot be sent from here.</div> : <>
            <Field label="Send to" hint={item.standard === 'TON' ? 'A TON address.' : 'An Ethereum-style address on the same network.'}><input value={to} onChange={e => setTo(e.target.value)} spellCheck={false} autoComplete="off" placeholder="Paste the full address"/></Field>
            {item.standard === 'ERC-1155' && <Field label={`How many (you have ${item.amount})`}><input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))}/></Field>}</>}
        </>}
      {err && <div className="err" role="alert">{err}</div>}
    </Dialog>
  )
}
