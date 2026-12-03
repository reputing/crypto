import { describe, expect, it } from 'vitest'
import { CcxtPriceProvider, type ExchangeLike } from '../src/core/providers/prices'

const ex = (id: string, fn: (s: string) => any): ExchangeLike => ({ id, fetchTicker: async s => fn(s), fetchOHLCV: async () => [[1, 0, 0, 0, 10, 0], [2, 0, 0, 0, 12, 0]] })
describe('ccxt price provider', () => {
  it('falls through failing exchanges and reports unlisted tickers as missing, never zero', async () => {
    const blocked = ex('binance', () => { throw new Error('451') })
    const ok = ex('kraken', s => (s.startsWith('BTC/') ? { last: 60000, percentage: 1.5, timestamp: 5 } : (() => { throw new Error('no market') })()))
    const p = new CcxtPriceProvider(async () => [blocked, ok])
    const r = await p.quotes(['BTC', 'NOPE'], 'USD')
    expect(r.quotes.BTC).toMatchObject({ price: 60000, source: 'kraken', change24hPct: 1.5 })
    expect(r.missing).toEqual(['NOPE']); expect(r.quotes.NOPE).toBeUndefined()
  })
  it('rejects non-positive and non-finite prices and caches results', async () => {
    let calls = 0
    const e = ex('x', () => { calls++; return { last: 0 } })
    const p = new CcxtPriceProvider(async () => [e, ex('y', () => ({ last: NaN }))])
    expect((await p.quotes(['ETH'], 'USD')).missing).toEqual(['ETH'])
    let n = 0; const good = ex('g', () => { n++; return { last: 2 } })
    const p2 = new CcxtPriceProvider(async () => [good]); await p2.quotes(['ETH'], 'USD'); await p2.quotes(['ETH'], 'USD'); expect(n).toBe(1); void calls
  })
  it('history returns real candles or an empty list', async () => {
    const p = new CcxtPriceProvider(async () => [ex('k', () => ({}))])
    expect((await p.history('BTC', 'USD', 30)).points.length).toBe(2)
    const none = new CcxtPriceProvider(async () => [{ id: 'z', fetchTicker: async () => ({}), fetchOHLCV: async () => { throw new Error('x') } }])
    expect((await none.history('BTC', 'USD', 30)).points).toEqual([])
  })
})
