import { useEffect, useState } from 'react'
import type { EarnOption } from '../main/earn'
import { PageHead } from './components/ui'

/** Staking through liquid staking tokens: one swap in, one swap out, no lock-up. The Swap page does the work and shows every number first. */
export function EarnPage({ preview, onStake }: { preview: boolean; onStake: (from: string, to: string) => void }) {
  const [opts, setOpts] = useState<EarnOption[]>([]); const [err, setErr] = useState('')
  useEffect(() => { if (!preview) void window.slint.earnOptions().then(setOpts).catch(e => setErr((e as Error).message)) }, [preview])
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Staking" sub="Earn on ETH and SOL by swapping into a staking token. It grows in value as rewards accrue, and you can swap back at any time. Nothing is locked."/>
      {preview ? <div className="notice">Not available in preview mode.</div> : <>
        <div className="cust-grid">
          {opts.map(o => (
            <div className="cust-card" key={o.id}>
              <h3>{o.coin} → {o.token}</h3>
              <p style={{ margin: '0 0 4px' }}><b style={{ fontSize: 22 }}>{o.apy === null ? '–' : `${o.apy.toFixed(2)}%`}</b> <span className="muted">APY, {o.provider} on {o.networkLabel}</span></p>
              <p className="muted" style={{ marginTop: 0 }}>{o.about}{o.tvlUsd ? ` About $${(o.tvlUsd / 1e6).toFixed(0)}M staked.` : ''}</p>
              <button className="btn-primary" onClick={() => onStake(o.from, o.to)}>Stake {o.coin}</button>
            </div>
          ))}
        </div>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="notice warn" style={{ marginTop: 12 }}>Rates come from DefiLlama and change daily; they are not a promise. Staking tokens carry risk: a smart-contract bug, a validator penalty, or the token trading slightly below its fair value when you swap back. The swap itself shows its price and fees before you confirm. Staking TON is not offered yet.</div>
      </>}
    </div></div>
  )
}
