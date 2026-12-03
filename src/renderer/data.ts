import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActivityView, Currency, Env, HistoryView, PortfolioView } from '../shared/types'
import { fixtureHistory, fixturePortfolio, FIXTURE_ACTIVITY } from './fixture'

export type Load<T> = { data: T | null; error: string | null; loading: boolean }
const DAY = 86_400_000
const isLocked = (m: string) => m === 'LOCKED'

/**
 * Portfolio + activity for the selected network environment.
 * Reliability rules: (1) show the last known balances immediately from disk, (2) never replace data with an error or an
 * empty screen, (3) keep retrying and recover by itself when the connection returns.
 */
export function useWalletData(env: Env, currency: Currency, preview: boolean, active: boolean) {
  const [pf, setPf] = useState<Load<PortfolioView>>({ data: null, error: null, loading: true })
  const [act, setAct] = useState<Load<ActivityView>>({ data: null, error: null, loading: true })
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const seq = useRef(0)
  const refresh = useCallback(async (force = false, net?: string) => {
    const s = ++seq.current
    if (preview) { setPf({ data: fixturePortfolio(env), error: null, loading: false }); setAct({ data: env === 'mainnet' ? FIXTURE_ACTIVITY : { items: [], notes: [] }, error: null, loading: false }); return }
    setPf(x => ({ ...x, loading: true })); setAct(x => ({ ...x, loading: true }))
    const p = window.slint.portfolio(env, currency, force, net).then(v => { if (s === seq.current) setPf({ data: v, error: null, loading: false }) })
      .catch(e => { if (s === seq.current && !isLocked((e as Error).message)) setPf(x => ({ data: x.data, error: (e as Error).message, loading: false })) })
    const a = window.slint.activity(env).then(v => { if (s === seq.current) setAct({ data: v, error: null, loading: false }) })
      .catch(e => { if (s === seq.current) setAct(x => ({ data: x.data, error: (e as Error).message, loading: false })) })
    await Promise.all([p, a])
  }, [env, currency, preview])

  // instant start: last known balances from disk first, then the live read
  useEffect(() => {
    if (!active) return
    if (preview) { void refresh(); return }
    let dead = false
    setPf(x => ({ data: x.data?.env === env ? x.data : null, error: null, loading: true }))
    window.slint.portfolioCached(env, currency).then(v => { if (!dead && v.assets.length) setPf(x => (x.data && !x.data.fromCache && x.data.env === env ? x : { data: v, error: null, loading: true })) }).catch(() => {})
    void refresh()
    return () => { dead = true }
  }, [env, currency, active, preview, refresh])

  // keep fresh; faster retry while data is stale or errored
  const stale = !!pf.data && (pf.data.offline || Object.values(pf.data.nets).some(n => n.status !== 'ok')) || !!pf.error
  useEffect(() => {
    if (!active || preview) return
    const id = setInterval(() => { if (!document.hidden) void refresh() }, stale ? 15_000 : 40_000)
    const rec = setInterval(() => { void window.slint.reconcile().catch(() => {}) }, 45_000)
    return () => { clearInterval(id); clearInterval(rec) }
  }, [active, preview, refresh, stale])
  useEffect(() => {
    const on = () => { setOnline(true); void refresh(true) }, off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    const vis = () => { if (!document.hidden) void refresh() }; document.addEventListener('visibilitychange', vis)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis) }
  }, [refresh])
  return { pf, act, refresh, online, stale }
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
