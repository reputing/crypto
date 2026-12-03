import { useEffect, useState } from 'react'
import type { Currency } from '../shared/types'
import type { PnlView } from '../main/pnlservice'
import { fmtFiat } from '../shared/format'
import { PageHead } from './components/ui'

/** Gains and taxes: FIFO realised gains from your transaction history, with a CSV for your accountant. */
export function PnlPage({ preview, currency }: { preview: boolean; currency: Currency }) {
  const [r, setR] = useState<PnlView | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false)
  useEffect(() => { if (preview) return; setR(null); setErr(''); void window.slint.pnlReport(currency).then(setR).catch(e => setErr((e as Error).message)) }, [preview, currency])
  const money = (n: number) => fmtFiat(n, currency); const tone = (n: number) => ({ color: n > 0 ? 'var(--good, #2e9e6b)' : n < 0 ? 'var(--bad, #d6455d)' : undefined })
  const unreal = r ? r.holdings.reduce((s, h) => s + (r.current[h.symbol] !== undefined ? h.qty * r.current[h.symbol] - h.cost : 0), 0) : 0
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Gains and taxes" sub="What you made or lost on coins you sold, swapped or spent, worked out from your transaction history."/>
      {preview ? <div className="notice">Not available in preview mode.</div> : <>
        {!r && !err && <p className="muted">Reading your history and looking up prices…</p>}
        {err && <div className="err" role="alert">{err}</div>}
        {r && <>
          <dl className="review">
            <div><dt>Realised gain or loss</dt><dd><b style={tone(r.summary.realized)}>{money(r.summary.realized)}</b></dd></div>
            <div><dt>Short-term (held a year or less)</dt><dd style={tone(r.summary.shortTerm)}>{money(r.summary.shortTerm)}</dd></div>
            <div><dt>Long-term (held over a year)</dt><dd style={tone(r.summary.longTerm)}>{money(r.summary.longTerm)}</dd></div>
            <div><dt>Total proceeds / cost basis</dt><dd>{money(r.summary.proceeds)} / {money(r.summary.cost)}</dd></div>
            <div><dt>Unrealised on what you still hold</dt><dd style={tone(unreal)}>{money(unreal)}</dd></div>
          </dl>
          {r.holdings.length > 0 && <><div className="sec">Still holding (by cost basis)</div>
            {r.holdings.map(h => <div className="list-row" key={h.symbol}><div className="grow"><b>{h.symbol}</b><small>{h.qty.toFixed(6)} bought for {money(h.cost)}</small></div><span className="muted">{r.current[h.symbol] !== undefined ? `now ${money(h.qty * r.current[h.symbol])}` : 'no price'}</span></div>)}</>}
          <div className="sec">Sales ({r.disposals.length})</div>
          {r.disposals.slice(0, 50).map((d, i) => <div className="list-row" key={i}><div className="grow"><b>{d.qty.toFixed(6)} {d.symbol}</b><small>{new Date(d.acquiredAt).toLocaleDateString()} → {new Date(d.disposedAt).toLocaleDateString()} · {d.term === 'long' ? 'long-term' : 'short-term'}</small></div><b style={tone(d.gain)}>{money(d.gain)}</b></div>)}
          {r.disposals.length > 50 && <p className="muted">Showing the latest 50. The CSV has all {r.disposals.length}.</p>}
          {!r.disposals.length && <div className="notice">No sales found yet.</div>}
          {r.unpriced.length > 0 && <div className="notice warn">{r.unpriced.length} transaction{r.unpriced.length > 1 ? 's' : ''} had no market price for their day (usually small or new tokens) and {r.unpriced.length > 1 ? 'are' : 'is'} left out: {[...new Set(r.unpriced.map(u => u.symbol))].slice(0, 8).join(', ')}.</div>}
          {r.shortfalls.length > 0 && <div className="notice warn">You sold more {r.shortfalls.map(s => s.symbol).join(', ')} than your history shows you received (older history may be missing), so those sales have no cost basis and are not counted.</div>}
          <div className="row" style={{ marginTop: 10, gap: 8 }}><button className="btn-primary" disabled={busy || !r.disposals.length} onClick={() => { setBusy(true); setSaved(false); void window.slint.pnlExport(currency).then(() => setSaved(true)).catch(e => setErr((e as Error).message)).finally(() => setBusy(false)) }}>{busy ? 'Saving…' : 'Save as CSV'}</button>{saved && <span className="muted">Saved.</span>}</div>
          {r.note.map((n, i) => <p className="muted" key={i} style={{ margin: '6px 0 0' }}>{n}</p>)}
        </>}
      </>}
    </div></div>
  )
}
