import { NET_BY_KEY, type NetDef } from '../core/networks'
import { cleanSeries } from '../shared/series'
import type { Currency, HistoryPoint, HistoryView } from '../shared/types'
import type { PriceProvider } from '../core/providers/prices'
import { esplora } from '../core/providers/chains'
import { getJson } from '../core/providers/pool'
import type { AccountMeta } from './service'

const DAY = 86_400_000
/** A balance that holds from `t` onward; `base` is what it was before the first step. */
export interface Steps { ticker: string; label: string; base: number; steps: { t: number; bal: number }[]; truncated: boolean }
export interface HistPorts {
  json(url: string): Promise<any>
  esplora<T>(net: string, path: string): Promise<T>
}
const realPorts: HistPorts = { json: u => getJson(u, AbortSignal.timeout(15_000)), esplora }

/**
 * Balance history rebuilt from the chain itself rather than from what Slint happened to record while it was open.
 * Native coins only for now: Ethereum-network coins (indexer balance changes), Bitcoin and Litecoin (transactions walked backwards from the
 * current balance, so the line ends exactly where the real balance is). Tokens, Solana and TON are not included, and the chart says so.
 * Each day's value is balance x that day's market price; impossible one-off jumps are removed with cleanSeries.
 */
export class BalanceHistory {
  private cache = new Map<string, { at: number; v: unknown }>()
  constructor(private accounts: () => AccountMeta[], private prices: PriceProvider, private ports: HistPorts = realPorts, private now = () => Date.now()) {}
  private async memo<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key); if (hit && this.now() - hit.at < ttl) return hit.v as T
    const v = await fn(); this.cache.set(key, { at: this.now(), v }); return v
  }

  private async evm(n: NetDef, address: string): Promise<Steps> {
    const items: { t: number; bal: number; delta: number }[] = []; let next = ''; let truncated = false
    for (let page = 0; page < 8; page++) {
      const j = await this.ports.json(`${n.indexer!.url}/api/v2/addresses/${address}/coin-balance-history${next}`)
      for (const i of j?.items ?? []) { const t = Date.parse(i.block_timestamp); if (Number.isFinite(t) && /^\d+$/.test(String(i.value)) && /^-?\d+$/.test(String(i.delta ?? '0'))) items.push({ t, bal: Number(BigInt(i.value)) / 10 ** n.native.decimals, delta: Number(BigInt(i.delta ?? '0')) / 10 ** n.native.decimals }) }
      const np = j?.next_page_params; if (!np || typeof np !== 'object') break
      if (page === 7) truncated = true
      next = '?' + Object.entries(np).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
    }
    items.sort((a, b) => a.t - b.t); const first = items[0]
    return { ticker: n.native.cc!, label: n.label, base: first ? Math.max(0, first.bal - first.delta) : 0, steps: items.map(i => ({ t: i.t, bal: i.bal })), truncated }
  }
  private async utxo(n: NetDef, address: string): Promise<Steps> {
    const info = await this.ports.esplora<any>(n.key, `/address/${address}`)
    const unit = 10 ** n.native.decimals; const cur = (Number(info?.chain_stats?.funded_txo_sum ?? 0) - Number(info?.chain_stats?.spent_txo_sum ?? 0)) / unit
    const txs: { t: number; delta: number }[] = []; let last = ''; let truncated = false
    for (let page = 0; page < 12; page++) {
      const rows = await this.ports.esplora<any[]>(n.key, `/address/${address}/txs/chain${last ? `/${last}` : ''}`)
      if (!Array.isArray(rows) || !rows.length) break
      for (const tx of rows) {
        const bt = Number(tx?.status?.block_time); if (!tx?.status?.confirmed || !Number.isFinite(bt)) continue
        const inn = (tx.vout ?? []).reduce((s: number, o: any) => s + (o?.scriptpubkey_address === address ? Number(o.value) : 0), 0)
        const out = (tx.vin ?? []).reduce((s: number, o: any) => s + (o?.prevout?.scriptpubkey_address === address ? Number(o.prevout.value) : 0), 0)
        txs.push({ t: bt * 1000, delta: (inn - out) / unit })
      }
      last = String(rows[rows.length - 1]?.txid ?? ''); if (rows.length < 25 || !last) break
      if (page === 11) truncated = true
    }
    // Walk back from today's confirmed balance: the line then ends at the real balance even if old history was cut off.
    txs.sort((a, b) => b.t - a.t); const steps: { t: number; bal: number }[] = []; let bal = cur
    for (const x of txs) { steps.push({ t: x.t, bal }); bal -= x.delta }
    steps.reverse(); return { ticker: n.native.cc!, label: n.label, base: Math.max(0, bal), steps, truncated }
  }

  /** Series for every account we can rebuild, keyed by network+address. Failures are skipped and reported. */
  async collect(): Promise<{ series: Steps[]; skipped: string[] }> {
    const series: Steps[] = [], skipped: string[] = []; const seen = new Set<string>()
    const jobs: Promise<void>[] = []
    for (const a of this.accounts()) {
      if (a.network !== 'mainnet') continue
      const nets = a.family === 'evm' ? Object.values(NET_BY_KEY).filter(n => n.family === 'evm' && n.env === 'mainnet' && n.indexer && n.native.cc)
        : a.family === 'bitcoin' || a.family === 'litecoin' ? [NET_BY_KEY[a.family]].filter(n => n?.native.cc) : []
      for (const n of nets) {
        const k = `${n.key}|${a.address.toLowerCase()}`; if (seen.has(k)) continue; seen.add(k)
        jobs.push(this.memo(`bal|${k}`, 10 * 60_000, () => (a.family === 'evm' ? this.evm(n, a.address) : this.utxo(n, a.address))).then(s => { series.push(s) }, e => { skipped.push(`${n.label}: ${(e as Error).message.split('\n')[0]}`) }))
      }
    }
    await Promise.all(jobs); return { series, skipped }
  }

  async view(currency: Currency, from: number, to: number): Promise<HistoryView | null> {
    const { series, skipped } = await this.collect(); const live = series.filter(s => s.steps.length || s.base > 0); if (!live.length) return null
    const now = this.now(); const end = Math.min(to, now); const days = Math.min(720, Math.max(2, Math.ceil((now - from) / DAY) + 2))
    const px = new Map<string, HistoryPoint[]>()
    for (const t of new Set(live.map(s => s.ticker))) { const r = await this.memo(`px|${t}|${currency}|${days}`, 10 * 60_000, () => this.prices.history(t, currency, days)).catch(() => ({ points: [] as HistoryPoint[] })); if (r.points.length >= 2) px.set(t, r.points) }
    const usable = live.filter(s => px.has(s.ticker)); if (!usable.length) return null
    const price = (t: string, at: number) => { const p = px.get(t)!; let v = p[0].v; for (const x of p) { if (x.t <= at) v = x.v; else break } return v }
    const bal = (s: Steps, at: number) => { let b = s.base; for (const x of s.steps) { if (x.t <= at) b = x.bal; else break } return b }
    const step = end - from <= 3 * DAY ? 3_600_000 : DAY; const pts: HistoryPoint[] = []
    for (let t = Math.ceil(from / step) * step; t <= end; t += step) pts.push({ t, v: usable.reduce((sum, s) => sum + bal(s, t) * price(s.ticker, t), 0) })
    if (pts.length && pts[pts.length - 1].t < end) pts.push({ t: end, v: usable.reduce((sum, s) => sum + bal(s, end) * price(s.ticker, end), 0) })
    const names = [...new Set(usable.map(s => s.ticker))].join(', ')
    const cut = usable.some(s => s.truncated) ? ' Very old activity on some addresses is not included.' : ''
    return { kind: 'chain', points: cleanSeries(pts), note: `Rebuilt from on-chain history at market prices, for ${names}. Tokens, Solana and TON are not included yet.${cut}${skipped.length ? ` Could not read: ${skipped.slice(0, 2).join('; ')}.` : ''}` }
  }
}
