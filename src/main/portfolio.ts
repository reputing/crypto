import fs from 'node:fs'
import path from 'node:path'
import { formatUnits } from 'viem'
import type { AssetView, Currency, Env, Family, HistoryView, PortfolioView, ChainStatus } from '../shared/types'
import { EVM_TOKENS, SOL_TOKENS } from '../core/tokens'
import { btcBalance, evmBalances, solBalances } from '../core/providers/chains'
import type { PriceProvider } from '../core/providers/prices'
import type { AccountMeta } from './service'

const NATIVE = {
  bitcoin: { symbol: 'BTC', name: 'Bitcoin', decimals: 8, dp: 8, color: '#f7931a', cc: 'BTC' },
  evm: { symbol: 'ETH', name: 'Ethereum', decimals: 18, dp: 8, color: '#8a92b2', cc: 'ETH' },
  solana: { symbol: 'SOL', name: 'Solana', decimals: 9, dp: 8, color: '#9945ff', cc: 'SOL' }
} as const
const CHAIN_LABEL = (f: Family, env: Env) =>
  f === 'bitcoin' ? (env === 'mainnet' ? 'Bitcoin' : 'Bitcoin Testnet4') : f === 'evm' ? (env === 'mainnet' ? 'Ethereum' : 'Ethereum Sepolia') : env === 'mainnet' ? 'Solana' : 'Solana Devnet'

export class PortfolioService {
  private cache = new Map<string, { at: number; v: PortfolioView }>()
  constructor(private dir: string, private prices: PriceProvider, private getAccounts: () => AccountMeta[], private ttl = 20_000) {}

  async portfolio(env: Env, currency: Currency, force = false): Promise<PortfolioView> {
    const key = `${env}:${currency}`
    const hit = this.cache.get(key)
    if (!force && hit && Date.now() - hit.at < this.ttl) return hit.v
    const accounts = this.getAccounts().filter(a => a.network === env)
    const chains: Record<Family, ChainStatus> = { bitcoin: { status: 'ok' }, evm: { status: 'ok' }, solana: { status: 'ok' } }
    const assets = new Map<string, AssetView>()
    const add = (a: AssetView) => assets.set(a.id, a)
    const upsert = (id: string, make: () => AssetView, accountId: string, base: bigint | null) => {
      const cur = assets.get(id) ?? make()
      if (!cur.accountIds.includes(accountId)) cur.accountIds.push(accountId)
      if (base === null || cur.balanceBase === null) cur.balanceBase = null
      else cur.balanceBase = (BigInt(cur.balanceBase ?? '0') + base).toString()
      add(cur)
    }
    const nativeAsset = (f: Family): AssetView => {
      const n = NATIVE[f]
      return { id: `${f}:${env}:native`, chain: f, chainLabel: CHAIN_LABEL(f, env), symbol: n.symbol, name: n.name, decimals: n.decimals, dp: n.dp, balanceBase: '0',
        priceTicker: env === 'mainnet' ? n.cc : null, price: null, fiat: null, change24hPct: null, allocation: null, native: true, color: n.color, listed: true, accountIds: [] }
    }
    // Natives are always listed, even at zero.
    for (const f of ['bitcoin', 'evm', 'solana'] as Family[]) add(nativeAsset(f))

    const evmTokens = EVM_TOKENS.filter(t => t.network === env)
    const solTokens = SOL_TOKENS.filter(t => t.network === env)
    const mkToken = (f: Family, t: (typeof evmTokens)[number]): AssetView => ({
      id: `${f}:${env}:${t.address}`, chain: f, chainLabel: CHAIN_LABEL(f, env), symbol: t.symbol, name: t.name, decimals: t.decimals, dp: t.dp, balanceBase: '0',
      priceTicker: env === 'mainnet' ? (t.cc ?? null) : null, price: null, fiat: null, change24hPct: null, allocation: null, native: false, contract: t.address, color: t.color, stable: t.stable, listed: true, accountIds: []
    })
    const seen = new Set<string>()
    await Promise.all(accounts.map(async a => {
      const dedupe = `${a.family}:${a.address}`
      if (seen.has(dedupe)) { /* same address under two account entries: count once */ return }
      seen.add(dedupe)
      try {
        if (a.family === 'bitcoin') upsert(`bitcoin:${env}:native`, () => nativeAsset('bitcoin'), a.id, await btcBalance(env, a.address))
        else if (a.family === 'evm') {
          const r = await evmBalances(env, a.address, evmTokens)
          upsert(`evm:${env}:native`, () => nativeAsset('evm'), a.id, r.native)
          for (const t of evmTokens) {
            const b = r.tokens[t.address]
            if (b === null) continue
            if (b > 0n) upsert(`evm:${env}:${t.address}`, () => mkToken('evm', t), a.id, b)
          }
        } else {
          const r = await solBalances(env, a.address)
          upsert(`solana:${env}:native`, () => nativeAsset('solana'), a.id, r.native)
          for (const [mint, v] of Object.entries(r.mints)) {
            if (v.amount === 0n) continue
            const t = solTokens.find(x => x.address === mint)
            if (t) upsert(`solana:${env}:${mint}`, () => mkToken('solana', t), a.id, v.amount)
            else upsert(`solana:${env}:${mint}`, () => ({
              id: `solana:${env}:${mint}`, chain: 'solana', chainLabel: CHAIN_LABEL('solana', env), symbol: `${mint.slice(0, 4)}…${mint.slice(-4)}`, name: 'Unlisted token (not verified)', decimals: v.decimals, dp: Math.min(v.decimals, 4),
              balanceBase: '0', priceTicker: null, price: null, fiat: null, change24hPct: null, allocation: null, native: false, contract: mint, color: '#8a7a92', listed: false, accountIds: []
            }), a.id, v.amount)
          }
        }
      } catch (e) {
        const fam = a.family
        chains[fam] = { status: 'error', error: (e as Error).message.slice(0, 120) }
        // Balances for this chain are unknown: mark natives unavailable instead of zero.
        const n = assets.get(`${fam}:${env}:native`); if (n) n.balanceBase = null
      }
    }))
    // chains with no accounts in this env are simply empty, not errors.

    let priceSource: string | null = null, priceAt: number | null = null
    if (env === 'mainnet') {
      const list = [...assets.values()]
      const tickers = list.filter(a => a.priceTicker && a.balanceBase !== '0').map(a => a.priceTicker!)
      const natives = list.filter(a => a.native).map(a => a.priceTicker!)
      try {
        const q = await this.prices.quotes([...new Set([...tickers, ...natives])], currency)
        for (const a of list) {
          const quote = a.priceTicker ? q.quotes[a.priceTicker] : undefined
          if (!quote) continue
          a.price = quote.price; a.change24hPct = quote.change24hPct
          priceSource = quote.source; priceAt = Math.max(priceAt ?? 0, quote.at)
          if (a.balanceBase !== null) a.fiat = Number(formatUnits(BigInt(a.balanceBase), a.decimals)) * quote.price
        }
      } catch { /* prices unavailable: values stay null */ }
    }
    const list = [...assets.values()]
    const listed = list.filter(a => a.listed)
    const priced = listed.filter(a => a.fiat !== null)
    const total = priced.reduce((s, a) => s + (a.fiat as number), 0)
    // complete only if every asset we know to be held has a value and no chain failed
    const held = listed.filter(a => a.balanceBase === null || a.balanceBase !== '0')
    const complete = env === 'mainnet' && Object.values(chains).every(c => c.status === 'ok') && held.every(a => a.fiat !== null)
    for (const a of priced) a.allocation = total > 0 ? (a.fiat as number) / total * 100 : null
    let change: number | null = null
    const withChg = priced.filter(a => a.change24hPct !== null && (a.fiat as number) > 0)
    if (withChg.length && complete) {
      const now = withChg.reduce((s, a) => s + (a.fiat as number), 0)
      const before = withChg.reduce((s, a) => s + (a.fiat as number) / (1 + (a.change24hPct as number) / 100), 0)
      change = before > 0 ? (now / before - 1) * 100 : null
    }
    // ordering: priced by value desc, then held unpriced, then zero natives
    listed.sort((x, y) => (y.fiat ?? -1) - (x.fiat ?? -1) || Number(BigInt(y.balanceBase ?? '0') > BigInt(x.balanceBase ?? '0')) - Number(BigInt(x.balanceBase ?? '0') > BigInt(y.balanceBase ?? '0')))
    const view: PortfolioView = {
      env, currency, assets: [...listed, ...list.filter(a => !a.listed)], totalFiat: env === 'mainnet' && priced.length ? total : null, complete,
      change24hPct: change, fetchedAt: Date.now(), priceSource, priceAt, chains
    }
    this.cache.set(key, { at: Date.now(), v: view })
    if (complete && view.totalFiat !== null) this.snapshot(currency, view.totalFiat)
    return view
  }

  // ---- local value snapshots (the only "portfolio history" Slint can truthfully draw)
  private get histFile() { return path.join(this.dir, 'portfolio-history.json') }
  private readHist(): Record<string, { t: number; v: number }[]> {
    try { return JSON.parse(fs.readFileSync(this.histFile, 'utf8')) } catch { return {} }
  }
  private snapshot(cur: Currency, v: number) {
    const h = this.readHist(); const arr = (h[cur] ??= [])
    const last = arr[arr.length - 1]
    if (last && Date.now() - last.t < 5 * 60_000) return
    arr.push({ t: Date.now(), v }); if (arr.length > 6000) arr.splice(0, arr.length - 6000)
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.histFile, JSON.stringify(h), { mode: 0o600 })
  }
  history(env: Env, currency: Currency, from: number, to: number): HistoryView {
    if (env !== 'mainnet') return { kind: 'snapshots', points: [], note: 'Test networks have no market value, so there is no value history.' }
    const pts = (this.readHist()[currency] ?? []).filter(p => p.t >= from && p.t <= to)
    return { kind: 'snapshots', points: pts, note: pts.length < 2 ? 'Slint records a value snapshot each time balances refresh while the app is open. Keep it running and this chart fills in.' : 'Snapshots recorded by Slint on this device.' }
  }
  async marketHistory(ticker: string, currency: Currency, days: number): Promise<HistoryView> {
    const r = await this.prices.history(ticker, currency, days)
    return { kind: 'market', points: r.points, note: r.points.length ? `Market price via ${r.source}. This is the asset price, not your holdings.` : 'Market history unavailable right now.' }
  }
}
