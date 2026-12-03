import type { ActivityView, AssetView, Env, HistoryPoint, PortfolioView } from '../shared/types'
import { SERIES_30D } from './fixtureSeries'

/** Deterministic PREVIEW data reproducing the design reference. Never mixed with real wallet state. */
const END = Date.UTC(2026, 0, 31, 0, 0, 0)
const DAY = 86_400_000
const base = { priceTicker: null, change24hPct: null, native: true, listed: true, accountIds: [] as string[], source: 'native' as const }

function previewAssets(): AssetView[] {
  return [
    { ...base, id: 'bitcoin:mainnet:native', chain: 'bitcoin', network: 'bitcoin', group: 'BTC', chainLabel: 'Bitcoin', symbol: 'BTC', name: 'Bitcoin', decimals: 8, dp: 8, balanceBase: '10850000', price: 66728.1, fiat: 7240, allocation: 57.1, color: '#f7931a' },
    { ...base, id: 'ethereum:mainnet:native', chain: 'evm', network: 'ethereum', group: 'ETH', chainLabel: 'Ethereum', symbol: 'ETH', name: 'Ethereum', decimals: 18, dp: 8, balanceBase: '1256400000000000000', price: 3357.5, fiat: 4218.32, allocation: 33.3, color: '#8a92b2' },
    { ...base, id: 'solana:mainnet:native', chain: 'solana', network: 'solana', group: 'SOL', chainLabel: 'Solana', symbol: 'SOL', name: 'Solana', decimals: 9, dp: 8, balanceBase: '7560000000', price: 162.17, fiat: 1226, allocation: 9.7, color: '#9945ff' }
  ]
}
export function fixturePortfolio(env: Env): PortfolioView {
  if (env === 'testnet') {
    const z = previewAssets().map(a => ({ ...a, id: a.id.replace('mainnet', 'testnet').replace('ethereum:', 'sepolia:'), balanceBase: '0', fiat: null, price: null, allocation: null, chainLabel: a.chainLabel + ' (test)' }))
    return { env, currency: 'USD', assets: z, totalFiat: null, complete: true, change24hPct: null, fetchedAt: END, priceSource: null, priceAt: null, nets: {}, preview: true }
  }
  return { env, currency: 'USD', assets: previewAssets(), totalFiat: 12684.32, complete: true, change24hPct: 2.4, fetchedAt: END, priceSource: 'preview', priceAt: END, nets: {}, preview: true }
}

function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
/** Synthetic walk ending at the reference balance, for ranges the reference does not show. Preview only. */
function walk(days: number, n: number, seed: number): HistoryPoint[] {
  const r = mulberry(seed); const out: HistoryPoint[] = []; let v = 12684.32 / (1 + 0.012 * Math.log2(days + 1)); const target = 12684.32
  for (let i = 0; i < n; i++) { v *= 1 + (r() - 0.46) * (0.012 + days / 9000); out.push({ t: END - days * DAY + (i / (n - 1)) * days * DAY, v }) }
  const k = target / out[n - 1].v; return out.map(p => ({ t: p.t, v: p.v * (1 + (k - 1) * ((p.t - out[0].t) / (days * DAY))) })).map((p, i, a) => (i === a.length - 1 ? { ...p, v: target } : p))
}
export function fixtureHistory(rangeDays: number): HistoryPoint[] {
  if (rangeDays === 30) return SERIES_30D.map((v, i) => ({ t: END - 30 * DAY + (i / (SERIES_30D.length - 1)) * 30 * DAY, v }))
  return walk(rangeDays, rangeDays <= 1 ? 48 : rangeDays <= 7 ? 84 : 120, rangeDays * 7919)
}

export const FIXTURE_ACTIVITY: ActivityView = {
  notes: [], items: [
    { id: 'p1', accountId: 'p', chain: 'evm', env: 'mainnet', direction: 'in', symbol: 'ETH', amountBase: '250000000000000000', decimals: 18, dp: 4, fiat: 839.8, at: Date.UTC(2026, 0, 31, 10, 24), status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain' },
    { id: 'p2', accountId: 'p', chain: 'bitcoin', env: 'mainnet', direction: 'out', symbol: 'BTC', amountBase: '2000000', decimals: 8, dp: 4, fiat: 1336, at: Date.UTC(2026, 0, 30, 18, 47), status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain' },
    { id: 'p3', accountId: 'p', chain: 'solana', env: 'mainnet', direction: 'in', symbol: 'SOL', amountBase: '5000000000', decimals: 9, dp: 4, fiat: 810, at: Date.UTC(2026, 0, 28, 13, 18), status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain' },
    { id: 'p4', accountId: 'p', chain: 'evm', env: 'mainnet', direction: 'out', symbol: 'ETH', amountBase: '100000000000000000', decimals: 18, dp: 4, fiat: 337.2, at: Date.UTC(2026, 0, 26, 9, 3), status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain' },
    { id: 'p5', accountId: 'p', chain: 'bitcoin', env: 'mainnet', direction: 'in', symbol: 'BTC', amountBase: '5000000', decimals: 8, dp: 4, fiat: 3260, at: Date.UTC(2026, 0, 24, 16, 56), status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain' }
  ]
}
