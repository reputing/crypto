/**
 * Profit and loss with FIFO cost basis. Pure and deterministic: give it your transactions and a price lookup, get lots and
 * disposals back. This is a record-keeping aid, NOT tax advice: rules differ by country and by transaction type.
 *
 * What it does: every receive adds a lot at that day's market price; every send to someone else (or a swap leg) sells the oldest
 * lots first at that day's market price. Moves between your own accounts change nothing. Network fees are ignored.
 * What it cannot know: income vs gift vs purchase, airdrop rules, or prices it could not find (those are listed, not guessed).
 */
export interface PnlTx { id: string; at: number; symbol: string; direction: 'in' | 'out'; qty: number; own: boolean }
export interface Lot { symbol: string; at: number; qty: number; unit: number }
export interface Disposal { symbol: string; acquiredAt: number; disposedAt: number; qty: number; proceeds: number; cost: number; gain: number; term: 'short' | 'long' }
export interface PnlReport {
  disposals: Disposal[]; open: Lot[]; unpriced: { id: string; symbol: string; at: number; why: string }[]; shortfalls: { symbol: string; qty: number }[]
  summary: { realized: number; shortTerm: number; longTerm: number; proceeds: number; cost: number }
  holdings: { symbol: string; qty: number; cost: number }[]
}
const YEAR = 365 * 86_400_000

/** `priceAt` returns the unit price in the report currency for that asset on that day, or null when unknown. */
export function computePnl(txs: PnlTx[], priceAt: (symbol: string, at: number) => number | null): PnlReport {
  const lots = new Map<string, Lot[]>(); const disposals: Disposal[] = []; const unpriced: PnlReport['unpriced'] = []; const short = new Map<string, number>()
  for (const t of [...txs].sort((a, b) => a.at - b.at || (a.direction === 'in' ? -1 : 1))) {
    if (t.own || !(t.qty > 0) || !Number.isFinite(t.qty)) continue
    const price = priceAt(t.symbol, t.at)
    if (price === null || !(price >= 0)) { unpriced.push({ id: t.id, symbol: t.symbol, at: t.at, why: 'no market price for that day' }); continue }
    const book = lots.get(t.symbol) ?? []; lots.set(t.symbol, book)
    if (t.direction === 'in') { book.push({ symbol: t.symbol, at: t.at, qty: t.qty, unit: price }); continue }
    let left = t.qty
    while (left > 1e-12 && book.length) {
      const lot = book[0]; const take = Math.min(lot.qty, left)
      const proceeds = take * price, cost = take * lot.unit
      disposals.push({ symbol: t.symbol, acquiredAt: lot.at, disposedAt: t.at, qty: take, proceeds, cost, gain: proceeds - cost, term: t.at - lot.at > YEAR ? 'long' : 'short' })
      lot.qty -= take; left -= take; if (lot.qty <= 1e-12) book.shift()
    }
    // Sold more than the history shows we received (older history is missing): never invent a cost basis.
    if (left > 1e-12) short.set(t.symbol, (short.get(t.symbol) ?? 0) + left)
  }
  const open = [...lots.values()].flat()
  const sum = (f: (d: Disposal) => number, p: (d: Disposal) => boolean = () => true) => disposals.filter(p).reduce((s, d) => s + f(d), 0)
  const holdings = [...lots.entries()].map(([symbol, l]) => ({ symbol, qty: l.reduce((s, x) => s + x.qty, 0), cost: l.reduce((s, x) => s + x.qty * x.unit, 0) })).filter(h => h.qty > 1e-12)
  return {
    disposals, open, unpriced, shortfalls: [...short.entries()].map(([symbol, qty]) => ({ symbol, qty })),
    summary: { realized: sum(d => d.gain), shortTerm: sum(d => d.gain, d => d.term === 'short'), longTerm: sum(d => d.gain, d => d.term === 'long'), proceeds: sum(d => d.proceeds), cost: sum(d => d.cost) }, holdings
  }
}
