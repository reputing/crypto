import { describe, expect, it } from 'vitest'
import { BalanceHistory, type HistPorts } from '../src/main/balancehistory'
import type { PriceProvider } from '../src/core/providers/prices'

const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 3, 12), D = (n: number) => NOW - n * DAY
const ETH = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const acct = (family: string, address: string) => ({ id: family, name: family, family, network: 'mainnet', kind: 'hd', index: 0, address }) as never
const prices = (px: Record<string, number | ((t: number) => number)>): PriceProvider => ({ id: 't', quotes: async () => ({ quotes: {}, missing: [] }),
  history: async (t: string) => { const f = px[t]; if (f === undefined) return { points: [], source: 'none' }; return { source: 'x', points: Array.from({ length: 40 }, (_, i) => { const at = NOW - (39 - i) * DAY; return { t: at, v: typeof f === 'function' ? f(at) : f } }) } } })
const iso = (t: number) => new Date(t).toISOString()
const ports = (over: Partial<HistPorts> = {}): HistPorts => ({
  json: async (u: string) => (u.includes('eth.blockscout.com') ? { items: [{ block_timestamp: iso(D(5)), value: '3000000000000000000', delta: '2000000000000000000' }, { block_timestamp: iso(D(10)), value: '1000000000000000000', delta: '1000000000000000000' }], next_page_params: null } : { items: [] }),
  esplora: (async (_n: string, p: string) => {
    if (p === `/address/${BTC}`) return { chain_stats: { funded_txo_sum: 100_000_000, spent_txo_sum: 40_000_000 } }
    return [{ txid: 'b', status: { confirmed: true, block_time: Math.floor(D(3) / 1000) }, vin: [{ prevout: { scriptpubkey_address: BTC, value: 100_000_000 } }], vout: [{ scriptpubkey_address: 'other', value: 40_000_000 }, { scriptpubkey_address: BTC, value: 60_000_000 }] },
      { txid: 'a', status: { confirmed: true, block_time: Math.floor(D(8) / 1000) }, vin: [{ prevout: { scriptpubkey_address: 'x', value: 100_000_000 } }], vout: [{ scriptpubkey_address: BTC, value: 100_000_000 }] }]
  }) as never, ...over })
const at = (v: { points: { t: number; v: number }[] }, t: number) => v.points.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b)).v

describe('on-chain balance history', () => {
  it('values Ethereum-network coins from indexer balance changes', async () => {
    const h = new BalanceHistory(() => [acct('evm', ETH)], prices({ ETH: 2000 }), ports(), () => NOW); const v = (await h.view('USD', D(20), NOW))!
    expect(v.kind).toBe('chain'); expect(at(v, D(15))).toBeCloseTo(0, 5); expect(at(v, D(7))).toBeCloseTo(2000, 3); expect(at(v, D(1))).toBeCloseTo(6000, 3); expect(v.note).toMatch(/ETH.*Tokens, Solana and TON are not included/)
  })
  it('walks Bitcoin transactions back from the current balance', async () => {
    const h = new BalanceHistory(() => [acct('bitcoin', BTC)], prices({ BTC: 100_000 }), ports(), () => NOW); const v = (await h.view('USD', D(20), NOW))!
    expect(at(v, D(12))).toBeCloseTo(0, 3); expect(at(v, D(5))).toBeCloseTo(100_000, 0); expect(at(v, D(1))).toBeCloseTo(60_000, 0) // 1 BTC, then 0.6 after the spend
  })
  it('removes an impossible one-off price spike instead of drawing a $60M wall', async () => {
    const spike = (t: number) => (t === NOW - 20 * DAY ? 3_000_000_000 : 2000)
    const h = new BalanceHistory(() => [acct('evm', ETH)], prices({ ETH: spike }), ports(), () => NOW); const v = (await h.view('USD', D(30), NOW))!
    expect(Math.max(...v.points.map(p => p.v))).toBeLessThan(10_000)
  })
  it('skips what it cannot read, says so, and returns null when nothing is usable', async () => {
    const h = new BalanceHistory(() => [acct('evm', ETH), acct('bitcoin', BTC)], prices({ ETH: 2000, BTC: 100_000 }), ports({ esplora: (async () => { throw new Error('indexer down') }) as never }), () => NOW)
    const v = (await h.view('USD', D(20), NOW))!; expect(v.note).toMatch(/Could not read: Bitcoin: indexer down/); expect(at(v, D(1))).toBeCloseTo(6000, 3)
    expect(await new BalanceHistory(() => [], prices({}), ports(), () => NOW).view('USD', D(20), NOW)).toBeNull()
    expect(await new BalanceHistory(() => [acct('evm', ETH)], prices({}), ports(), () => NOW).view('USD', D(20), NOW)).toBeNull() // no price history: nothing honest to draw
    expect(await new BalanceHistory(() => [{ ...(acct('evm', ETH) as object), network: 'testnet' } as never], prices({ ETH: 2000 }), ports(), () => NOW).view('USD', D(20), NOW)).toBeNull()
  })
})
