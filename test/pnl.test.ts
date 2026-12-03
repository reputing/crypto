import { describe, expect, it } from 'vitest'
import { computePnl, type PnlTx } from '../src/core/pnl'

const D = 86_400_000
const px = (m: Record<string, Record<number, number>>) => (s: string, at: number) => m[s]?.[Math.floor(at / D)] ?? null
describe('profit and loss (FIFO)', () => {
  it('sells the oldest lots first and splits gains by holding period', () => {
    const t: PnlTx[] = [
      { id: 'a', at: 0, symbol: 'ETH', direction: 'in', qty: 1, own: false }, { id: 'b', at: 100 * D, symbol: 'ETH', direction: 'in', qty: 1, own: false },
      { id: 'c', at: 400 * D, symbol: 'ETH', direction: 'out', qty: 1.5, own: false }
    ]
    const r = computePnl(t, px({ ETH: { 0: 1000, 100: 2000, 400: 3000 } }))
    expect(r.disposals.map(d => [d.qty, d.cost, d.proceeds, d.term])).toEqual([[1, 1000, 3000, 'long'], [0.5, 1000, 1500, 'short']])
    expect(r.summary).toMatchObject({ realized: 2500, longTerm: 2000, shortTerm: 500 }); expect(r.holdings).toEqual([{ symbol: 'ETH', qty: 0.5, cost: 1000 }])
  })
  it('ignores moves between your own accounts and lists unpriced rows instead of guessing', () => {
    const t: PnlTx[] = [{ id: 'a', at: 0, symbol: 'BTC', direction: 'in', qty: 1, own: false }, { id: 'm1', at: D, symbol: 'BTC', direction: 'out', qty: 1, own: true }, { id: 'm2', at: D, symbol: 'BTC', direction: 'in', qty: 1, own: true }, { id: 'x', at: 2 * D, symbol: 'JUNK', direction: 'in', qty: 5, own: false }]
    const r = computePnl(t, px({ BTC: { 0: 100, 1: 110 } }))
    expect(r.disposals).toEqual([]); expect(r.holdings).toEqual([{ symbol: 'BTC', qty: 1, cost: 100 }]); expect(r.unpriced.map(u => u.id)).toEqual(['x'])
  })
  it('reports a shortfall when you sold more than the history shows', () => {
    const r = computePnl([{ id: 's', at: D, symbol: 'SOL', direction: 'out', qty: 3, own: false }], px({ SOL: { 1: 20 } }))
    expect(r.shortfalls).toEqual([{ symbol: 'SOL', qty: 3 }]); expect(r.summary.realized).toBe(0)
  })
})
