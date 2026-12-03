import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Currency, Env } from '../shared/types'
import { detectLang, translate, type Lang } from './i18n'

export type RangeKey = '1D' | '7D' | '30D' | '90D' | '1Y'
export interface Prefs {
  theme: 'blackberry' | 'cotton'
  accent: string            // '' = theme default
  blur: number              // px
  glass: number             // opacity multiplier
  radius: 'sharp' | 'modest' | 'round'
  density: 'comfortable' | 'compact'
  fontScale: number
  motion: 'full' | 'reduced'
  clasp: boolean; charm: boolean; folds: number
  sidebar: 'hidden' | 'rail' | 'expanded'
  navOrder: string[]; navHidden: string[]
  layout: 'compact' | 'comfortable' | 'wide' | 'full'
  hideBalance: boolean
  hiddenAssets: string[]
  currency: Currency
  env: Env
  chartStyle: 'smooth' | 'straight' | 'steps'
  chartFill: boolean
  range: RangeKey
  txDetails: boolean                 // show the full receipt (TXID, explorer, destination tag, confirmations) after sending
  bgDim: number; bgBlur: number     // custom background picture
  lang: Lang                         // interface language; English text is the fallback for anything untranslated
}
export const NAV_ITEMS = [
  { id: 'portfolio', label: 'Portfolio' }, { id: 'assets', label: 'Assets' }, { id: 'coins', label: 'All coins' }, { id: 'collectibles', label: 'Collectibles' }, { id: 'shop', label: 'Shop' }, { id: 'swap', label: 'Swap' }, { id: 'bridge', label: 'Cross-chain' }, { id: 'earn', label: 'Staking' }, { id: 'buy', label: 'Buy and sell' }, { id: 'pnl', label: 'Gains and taxes' }, { id: 'subwallets', label: 'Sub-wallets' }, { id: 'watch', label: 'Watchlist' }, { id: 'activity', label: 'Activity' }, { id: 'connections', label: 'Connections' },
  { id: 'accounts', label: 'Accounts' }, { id: 'people', label: 'People' }, { id: 'contacts', label: 'Address book' }, { id: 'customize', label: 'Customize' }, { id: 'settings', label: 'Security' }
] as const
export const DEFAULTS: Prefs = {
  theme: 'blackberry', accent: '', blur: 14, glass: 1, radius: 'modest', density: 'comfortable', fontScale: 1, motion: 'full',
  clasp: true, charm: true, folds: 1, sidebar: 'hidden', navOrder: NAV_ITEMS.map(n => n.id), navHidden: [], layout: 'comfortable', hideBalance: false, hiddenAssets: [],
  currency: 'USD', env: 'mainnet', chartStyle: 'smooth', chartFill: true, range: '30D', bgDim: 35, bgBlur: 0, txDetails: true, lang: detectLang()
}
const KEY = 'slint.prefs.v1'
const load = (): Prefs => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULTS } }

export const ACCENTS = ['', '#ff8fc8', '#c59bff', '#8fd3ff', '#ffb38f', '#8fe3c0']

const Ctx = createContext<{ p: Prefs; set: (patch: Partial<Prefs>) => void; reset: () => void }>(null as any)
export const usePrefs = () => useContext(Ctx)
/** Translator for the current language. Safe outside the provider (falls back to English). */
export const useT = () => { const c = useContext(Ctx); const lang: Lang = c?.p.lang ?? 'en'; return (s: string) => translate(lang, s) }

export function PrefsProvider({ children, fixed }: { children: ReactNode; fixed?: Partial<Prefs> }) {
  const [p, setP] = useState<Prefs>(() => ({ ...load(), ...fixed }))
  useEffect(() => {
    const r = document.documentElement
    r.dataset.theme = p.theme; r.dataset.density = p.density; r.dataset.radius = p.radius; r.dataset.motion = p.motion
    r.style.setProperty('--blur', `${p.blur}px`); r.style.setProperty('--glass-k', String(p.glass))
    r.style.setProperty('--font-scale', String(p.fontScale)); r.style.setProperty('--folds', String(p.folds))
    const L = { compact: [1120, 780], comfortable: [1280, 830], wide: [1560, 960], full: [100000, 100000] }[p.layout] ?? [1280, 830]
    r.style.setProperty('--stage-w', `${L[0]}px`); r.style.setProperty('--stage-h', `${L[1]}px`)
    r.style.setProperty('--bg-dim', String(p.bgDim / 100)); r.style.setProperty('--bg-blur', `${p.bgBlur}px`)
    if (p.accent) r.style.setProperty('--accent-user', p.accent); else r.style.removeProperty('--accent-user')
    try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* storage unavailable */ }
  }, [p])
  const v = useMemo(() => ({ p, set: (patch: Partial<Prefs>) => setP(x => ({ ...x, ...patch })), reset: () => setP({ ...DEFAULTS, ...fixed }) }), [p, fixed])
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>
}
