import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Currency } from '../shared/types'
import type { PriceProvider, Quote } from '../core/providers/prices'

export interface PriceAlert { id: string; ticker: string; dir: 'above' | 'below'; price: number; createdAt: number; firedAt?: number; firedPrice?: number }
export interface WatchState { watchlist: string[]; alerts: PriceAlert[] }
const TICKER = /^[A-Z0-9]{1,12}$/

/**
 * Watchlist and price alerts. Nothing here touches the wallet, so alerts keep working while it is locked.
 * An alert fires once when the price is at or past the level, then stays in the list as "fired" until removed
 * (re-arming automatically would spam you every minute while a price sits above the line).
 */
export class WatchService {
  private s: WatchState = { watchlist: ['BTC', 'ETH', 'SOL', 'TON'], alerts: [] }
  private timer: NodeJS.Timeout | null = null
  onFire: (a: PriceAlert, price: number) => void = () => {}
  constructor(private dir: string, private prices: PriceProvider, private now = () => Date.now()) {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (Array.isArray(j.watchlist)) this.s.watchlist = j.watchlist.filter((t: unknown) => typeof t === 'string' && TICKER.test(t)); if (Array.isArray(j.alerts)) this.s.alerts = j.alerts } catch { /* first run */ }
  }
  private get file() { return path.join(this.dir, 'watch.json') }
  private save() { fs.mkdirSync(this.dir, { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.s), { mode: 0o600 }); fs.renameSync(t, this.file) }
  get(): WatchState { return JSON.parse(JSON.stringify(this.s)) }
  private norm(t: string) { const u = String(t).trim().toUpperCase(); if (!TICKER.test(u)) throw new Error('That is not a valid ticker'); return u }
  addWatch(t: string) { const u = this.norm(t); if (!this.s.watchlist.includes(u)) { if (this.s.watchlist.length >= 60) throw new Error('The watchlist is full (60)'); this.s.watchlist.push(u); this.save() } return this.get() }
  removeWatch(t: string) { this.s.watchlist = this.s.watchlist.filter(x => x !== t); this.save(); return this.get() }
  addAlert(ticker: string, dir: 'above' | 'below', price: number) {
    const u = this.norm(ticker); if (!(price > 0 && isFinite(price))) throw new Error('Enter a price above zero')
    if (this.s.alerts.length >= 100) throw new Error('Too many alerts (100)')
    this.s.alerts.push({ id: randomUUID(), ticker: u, dir, price, createdAt: this.now() }); this.save(); return this.get()
  }
  removeAlert(id: string) { this.s.alerts = this.s.alerts.filter(a => a.id !== id); this.save(); return this.get() }
  async quotes(tickers: string[], cur: Currency): Promise<{ quotes: Record<string, Quote>; missing: string[] }> { return this.prices.quotes(tickers.map(t => this.norm(t)), cur) }

  /** Checks every armed alert against a fresh USD quote. A missing quote never fires anything. Returns what fired. */
  async check(): Promise<PriceAlert[]> {
    const armed = this.s.alerts.filter(a => a.firedAt === undefined); if (!armed.length) return []
    let q: Record<string, Quote>; try { q = (await this.prices.quotes([...new Set(armed.map(a => a.ticker))], 'USD')).quotes } catch { return [] }
    const fired: PriceAlert[] = []
    for (const a of armed) {
      const p = q[a.ticker]?.price; if (p === undefined) continue
      if (a.dir === 'above' ? p >= a.price : p <= a.price) { a.firedAt = this.now(); a.firedPrice = p; fired.push({ ...a }); this.onFire(a, p) }
    }
    if (fired.length) this.save(); return fired
  }
  start(everyMs = 60_000) { this.stop(); this.timer = setInterval(() => void this.check(), everyMs) }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }
}
