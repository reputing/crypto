import { useEffect, useMemo, useState } from 'react'
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import type { AssetView } from '../../shared/types'
import type { RiskRating } from '../../preload'

export const riskKey = (a: Pick<AssetView, 'network' | 'contract'>) => `${a.network}:${(a.contract ?? '').toLowerCase()}`
const WORD = { high: 'High risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Unknown' } as const

/** Ratings for the given tokens, fetched only when the optional check is on. Informational: nothing here blocks anything. */
export function useRisk(assets: AssetView[], enabled: boolean) {
  const [map, setMap] = useState<Record<string, RiskRating>>({}); const [loading, setLoading] = useState(false)
  const sig = useMemo(() => assets.filter(a => a.contract).map(riskKey).sort().join('|'), [assets])
  useEffect(() => {
    if (!enabled || !sig) return
    let dead = false; setLoading(true)
    window.slint.riskRate(assets.filter(a => a.contract).map(a => ({ net: a.network, address: a.contract! }))).then(r => { if (!dead && r) setMap(r) }).catch(() => {}).finally(() => { if (!dead) setLoading(false) })
    return () => { dead = true }
  }, [enabled, sig]) // eslint-disable-line react-hooks/exhaustive-deps
  return { map, loading }
}

export function RiskBadge({ r, loading }: { r?: RiskRating; loading?: boolean }) {
  if (!r) return loading ? <span className="risk r-wait" aria-busy="true">Checking…</span> : null
  const Ic = r.level === 'high' || r.level === 'medium' ? ShieldAlert : r.level === 'low' ? ShieldCheck : ShieldQuestion
  const tip = [...r.reasons, ...r.good].slice(0, 6).join('\n') || 'No information found'
  return <span className={`risk r-${r.level}`} title={`${WORD[r.level]} (what public security data says; informational only)\n${tip}\nSources: ${r.sources.join(', ') || 'none reachable'}`}><Ic size={12}/>{WORD[r.level]}</span>
}

export function RiskCard({ r, loading }: { r?: RiskRating; loading?: boolean }) {
  if (!r) return <div className="cust-card"><h3>Chain rating</h3><div className="muted">{loading ? 'Checking public security data…' : 'Risk check is off. Turn it on in Security to see a rating for tokens you receive.'}</div></div>
  return (
    <div className="cust-card"><h3>Chain rating <RiskBadge r={r}/></h3>
      {r.reasons.length > 0 && <ul className="risk-list bad">{r.reasons.map(x => <li key={x}>{x}</li>)}</ul>}
      {r.good.length > 0 && <ul className="risk-list good">{r.good.map(x => <li key={x}>{x}</li>)}</ul>}
      {!r.reasons.length && !r.good.length && <div className="muted">Nothing is known about this token.</div>}
      <small className="muted">Sources: {r.sources.join(', ') || 'none reachable'} · checked {new Date(r.checkedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Informational only: it never blocks anything and is not advice.</small>
    </div>
  )
}
