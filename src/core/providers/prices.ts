import type { Currency, HistoryPoint } from '../../shared/types'

export interface Quote { price: number; change24hPct: number | null; at: number; source: string }
export interface PriceProvider {
  id: string
  quotes(tickers: string[], fiat: Currency): Promise<{ quotes: Record<string, Quote>; missing: string[] }>
  history(ticker: string, fiat: Currency, days: number): Promise<{ points: HistoryPoint[]; source: string }>
}

/** Minimal slice of a ccxt exchange we depend on, so tests can inject fakes. */
export interface ExchangeLike {
  id: string
  fetchTicker(symbol: string): Promise<{ last?: number; percentage?: number; timestamp?: number }>
  fetchOHLCV(symbol: string, timeframe: string, since?: number, limit?: number): Promise<number[][]>
}

/**
 * Market data through ccxt public endpoints (no API keys, no account access).
 * Exchanges are tried in order; a geo-blocked or failing exchange falls through to the next.
 * A ticker an exchange does not list is reported as missing, never as zero.
 */
export class CcxtPriceProvider implements PriceProvider {
  id = 'ccxt'
  private cache = new Map<string, { q: Quote; exp: number }>()
  constructor(private exchanges: () => Promise<ExchangeLike[]>, private ttlMs = 60_000, private now = () => Date.now()) {}

  async quotes(tickers: string[], fiat: Currency) {
    const quotes: Record<string, Quote> = {}
    const want = [...new Set(tickers)]
    const need: string[] = []
    for (const t of want) {
      const hit = this.cache.get(`${t}/${fiat}`)
      if (hit && hit.exp > this.now()) quotes[t] = hit.q
      else need.push(t)
    }
    if (need.length) {
      const exs = await this.exchanges()
      await Promise.all(need.map(async t => {
        for (const ex of exs) {
          try {
            const r = await ex.fetchTicker(`${t}/${fiat}`)
            if (typeof r.last === 'number' && r.last > 0 && Number.isFinite(r.last)) {
              const q: Quote = { price: r.last, change24hPct: typeof r.percentage === 'number' ? r.percentage : null, at: r.timestamp ?? this.now(), source: ex.id }
              quotes[t] = q; this.cache.set(`${t}/${fiat}`, { q, exp: this.now() + this.ttlMs }); return
            }
          } catch { /* try next exchange */ }
        }
      }))
    }
    return { quotes, missing: want.filter(t => !quotes[t]) }
  }

  async history(ticker: string, fiat: Currency, days: number) {
    const exs = await this.exchanges()
    const tf = days <= 2 ? '1h' : '1d'
    const since = this.now() - days * 86_400_000
    for (const ex of exs) {
      try {
        const rows = await ex.fetchOHLCV(`${ticker}/${fiat}`, tf, since, 720)
        const points = rows.filter(r => r[4] > 0).map(r => ({ t: r[0], v: r[4] }))
        if (points.length >= 2) return { points, source: ex.id }
      } catch { /* next */ }
    }
    return { points: [], source: 'none' }
  }
}

/** Order matters: first success wins. Binance/Bybit are intentionally absent (geo-blocked in many regions). */
export const DEFAULT_EXCHANGES = ['kraken', 'bitstamp', 'coinbase', 'okx', 'kucoin']

export function ccxtExchanges(ids = DEFAULT_EXCHANGES) {
  let cached: Promise<ExchangeLike[]> | null = null
  return () => (cached ??= (async () => {
    const ccxt: any = await import('ccxt')
    const lib = ccxt.default ?? ccxt
    return ids.filter(id => lib[id]).map(id => new lib[id]({ timeout: 10_000, enableRateLimit: true }) as ExchangeLike)
  })())
}
