import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActivityView, Currency, Env, HistoryView, PortfolioView } from '../shared/types'
import { fixtureHistory, fixturePortfolio, FIXTURE_ACTIVITY } from './fixture'

export type Load<T> = { data: T | null; error: string | null; loading: boolean }
const DAY = 86_400_000

/** Portfolio + activity for the selected network. Preview reads only the isolated fixture; real mode only the privileged API. */
export function useWalletData(env: Env, currency: Currency, preview: boolean, active: boolean) {
  const [pf, setPf] = useState<Load<PortfolioView>>({ data: null, error: null, loading: true })
  const [act, setAct] = useState<Load<ActivityView>>({ data: null, error: null, loading: true })
  const seq = useRef(0)
  const refresh = useCallback(async (force = false) => {
    const s = ++seq.current
    if (preview) { setPf({ data: fixturePortfolio(env), error: null, loading: false }); setAct({ data: env === 'mainnet' ? FIXTURE_ACTIVITY : { items: [], notes: [] }, error: null, loading: false }); return }
    setPf(x => ({ ...x, loading: true })); setAct(x => ({ ...x, loading: true }))
    window.slint.portfolio(env, currency, force).then(v => { if (s === seq.current) setPf({ data: v, error: null, loading: false }) })
      .catch(e => { if (s === seq.current) setPf(x => ({ data: x.data?.env === env ? x.data : null, error: (e as Error).message, loading: false })) })
    window.slint.activity(env).then(v => { if (s === seq.current) setAct({ data: v, error: null, loading: false }) })
      .catch(e => { if (s === seq.current) setAct(x => ({ data: x.data, error: (e as Error).message, loading: false })) })
  }, [env, currency, preview])
  useEffect(() => { if (!active) return; setPf(x => ({ ...x, data: x.data?.env === env ? x.data : null, loading: true })); void refresh() }, [env, currency, active, refresh])
  useEffect(() => {
    if (!active || preview) return
    const id = setInterval(() => { if (!document.hidden) void refresh() }, 60_000)
    const rec = setInterval(() => { void window.slint.reconcile().catch(() => {}) }, 45_000)
    return () => { clearInterval(id); clearInterval(rec) }
  }, [active, preview, refresh])
  return { pf, act, refresh }
}

export function useHistory(env: Env, currency: Currency, preview: boolean, active: boolean, days: number, custom: { from: number; to: number } | null, tick: number) {
  const [h, setH] = useState<{ view: HistoryView | null; loading: boolean }>({ view: null, loading: true })
  useEffect(() => {
    if (!active) return
    let dead = false
    if (preview) {
      const pts = fixtureHistory(custom ? Math.max(1, Math.round((custom.to - custom.from) / DAY)) : days)
      setH({ view: { kind: 'snapshots', points: env === 'mainnet' ? pts : [], note: env === 'mainnet' ? 'Preview data' : 'Test networks have no market value, so there is no value history.' }, loading: false }); return
    }
    const to = custom?.to ?? Date.now(), from = custom?.from ?? to - days * DAY
    window.slint.history(env, currency, from, to).then(v => { if (!dead) setH({ view: v, loading: false }) }).catch(() => { if (!dead) setH({ view: { kind: 'snapshots', points: [], note: 'History unavailable' }, loading: false }) })
    return () => { dead = true }
  }, [env, currency, preview, active, days, custom?.from, custom?.to, tick])
  return h
}
