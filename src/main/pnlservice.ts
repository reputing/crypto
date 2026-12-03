import type { Currency } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { computePnl, type PnlReport, type PnlTx } from '../core/pnl'
import type { PriceProvider } from '../core/providers/prices'
import type { WalletService } from './service'
import type { ActivityService } from './activity'

const D = 86_400_000
const MAX_DAYS = 1500
export interface PnlView extends PnlReport { currency: Currency; priced: number; note: string[]; current: Record<string, number>; from: number | null }

/** Builds the report from Activity (up to the last 500 transactions per network) and daily market closes. */
export class PnlService {
  constructor(private svc: WalletService, private activity: ActivityService, private prices: PriceProvider, private now = () => Date.now()) {}

  async report(currency: Currency): Promise<PnlView> {
    const accts = this.svc.accounts(); const own = new Set(accts.map(a => a.address.toLowerCase()))
    const v = await this.activity.list('mainnet', 500)
    const items = v.items.filter(i => i.status === 'confirmed' && i.at)
    const txs: PnlTx[] = items.map(i => ({ id: i.id, at: i.at, symbol: i.symbol.toUpperCase(), direction: i.direction, qty: Number(fmtUnits(i.amountBase, i.decimals, i.decimals, false)), own: !!i.counterparty && own.has(i.counterparty.toLowerCase()) }))
    const symbols = [...new Set(txs.map(t => t.symbol))]; const oldest = txs.length ? Math.min(...txs.map(t => t.at)) : this.now()
    const days = Math.min(MAX_DAYS, Math.ceil((this.now() - oldest) / D) + 2)
    const series = new Map<string, Map<number, number>>()
    await Promise.all(symbols.map(async s => { try { const h = await this.prices.history(s, currency, days); series.set(s, new Map(h.points.map(p => [Math.floor(p.t / D), p.v]))) } catch { /* unpriced */ } }))
    const priceAt = (s: string, at: number) => { const m = series.get(s); if (!m) return null; for (let d = 0; d < 4; d++) { const p = m.get(Math.floor(at / D) - d); if (p !== undefined) return p } return null }
    const rep = computePnl(txs, priceAt)
    const q = await this.prices.quotes(rep.holdings.map(h => h.symbol), currency).catch(() => ({ quotes: {} as Record<string, { price: number }>, missing: [] as string[] }))
    const note = ['Cost basis is FIFO and uses the day’s market close, not the exact trade price.', 'Moves between your own accounts are ignored, and network fees are not included.', 'This is a record-keeping aid, not tax advice. Rules differ by country and by transaction type.']
    if (items.length >= 500) note.push('Only the latest 500 transactions per network were read, so older history may be missing.')
    return { ...rep, currency, priced: txs.length - rep.unpriced.length, note, current: Object.fromEntries(Object.entries(q.quotes).map(([k, x]) => [k, x.price])), from: txs.length ? oldest : null }
  }

  /** One row per disposal, in the shape most tax tools and accountants ask for. */
  async csv(currency: Currency): Promise<string> {
    const r = await this.report(currency); const iso = (t: number) => new Date(t).toISOString().slice(0, 10); const n = (x: number) => x.toFixed(2); const rows: (string | number)[][] = [['Asset', 'Quantity', 'Date acquired', 'Date sold', `Proceeds (${currency})`, `Cost basis (${currency})`, `Gain or loss (${currency})`, 'Term']]
    for (const d of r.disposals) rows.push([d.symbol, d.qty.toFixed(8), iso(d.acquiredAt), iso(d.disposedAt), n(d.proceeds), n(d.cost), n(d.gain), d.term === 'long' ? 'long-term' : 'short-term'])
    return rows.map(row => row.join(',')).join('\r\n') + '\r\n'
  }
}
