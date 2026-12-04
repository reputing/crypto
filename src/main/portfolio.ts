import fs from 'node:fs'
import path from 'node:path'
import { formatUnits } from 'viem'
import type { AssetView, Currency, Env, HistoryView, NetStatus, PortfolioView } from '../shared/types'
import { NETS, NET_BY_KEY, type NetDef } from '../core/networks'
import { findToken, unverifiedFor, verifiedFor } from '../core/tokens'
import { evmBalances, solBalances, tonBalances, utxoBalance, pools } from '../core/providers/chains'
import type { PriceProvider, Quote } from '../core/providers/prices'
import type { AccountMeta, CustomToken } from './service'
import { cleanSeries } from '../shared/series'

interface Held { id: string; address: string; symbol: string; name: string; decimals: number; dp: number; color: string; stable?: boolean; cc?: string; group?: string; source: AssetView['source']; listed: boolean; balance: string }
interface NetEntry { asOf: number; native: string; held: Held[]; unvAsOf?: number; warn?: string }
const UNVERIFIED_EVERY_MS = 10 * 60_000

export class PortfolioService {
  private entries = new Map<string, NetEntry>()        // key: `${net}|${address}` (survives restarts: last-known-good)
  private errors = new Map<string, string>()           // last error per key (cleared on success)
  private quotes = new Map<string, Quote>()
  private inflight = new Map<string, Promise<void>>()
  constructor(private dir: string, private prices: PriceProvider, private getAccounts: () => AccountMeta[], private getCustom: () => CustomToken[] = () => [], private now = () => Date.now()) { this.load() }

  // ---------- persistence of last known good
  private get cacheFile() { return path.join(this.dir, 'balance-cache.json') }
  private load() {
    try { const j = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); for (const [k, v] of Object.entries(j.entries ?? {})) this.entries.set(k, v as NetEntry); for (const [k, v] of Object.entries(j.quotes ?? {})) this.quotes.set(k, v as Quote) } catch { /* first run or damaged cache: start empty */ }
  }
  private persist() {
    try { fs.mkdirSync(this.dir, { recursive: true }); const t = this.cacheFile + '.tmp'; fs.writeFileSync(t, JSON.stringify({ entries: Object.fromEntries(this.entries), quotes: Object.fromEntries(this.quotes) }), { mode: 0o600 }); fs.renameSync(t, this.cacheFile) } catch { /* disk full etc: keep memory copy */ }
  }

  // ---------- reads
  private async readNet(net: NetDef, address: string, prev?: NetEntry): Promise<NetEntry> {
    const held: Held[] = []; let native = 0n
    if (net.utxo) native = await utxoBalance(net.key, address)
    else if (net.family === 'evm') {
      const custom = this.getCustom().filter(t => t.net === net.key)
      const ver = verifiedFor(net.key)
      const unvDue = !prev?.unvAsOf || this.now() - prev.unvAsOf > UNVERIFIED_EVERY_MS
      const unv = unvDue ? unverifiedFor(net.key) : []
      const all = [...ver, ...custom.map(c => ({ ...c, verified: false, dp: Math.min(c.decimals, 4), color: '#8a7a92' })), ...unv]
      const r = await evmBalances(net.key, address, all)
      native = r.native
      const seen = new Set<string>()
      for (const t of all) {
        const b = r.tokens[t.address]; if (b === null || b === undefined || b === 0n) continue
        const k = t.address.toLowerCase(); if (seen.has(k)) continue; seen.add(k)
        const reg = ver.find(v => v.address.toLowerCase() === k); const isCustom = !reg && custom.some(c => c.address.toLowerCase() === k)
        held.push({ id: `${net.key}:${net.env}:${t.address}`, address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, dp: t.dp, color: t.color ?? '#8a7a92', stable: (t as { stable?: boolean }).stable, cc: reg?.cc, group: reg?.group,
          source: reg ? 'registry' : isCustom ? 'custom' : 'tokenlist', listed: !!reg, balance: b.toString() })
      }
      if (!unvDue && prev) for (const h of prev.held) if (h.source === 'tokenlist' && !seen.has(h.address.toLowerCase())) held.push(h)
      return { asOf: this.now(), native: native.toString(), held, unvAsOf: unvDue ? this.now() : prev?.unvAsOf }
    } else if (net.family === 'solana') {
      const r = await solBalances(net.key, address); native = r.native
      if (r.tokensOk === false) { // SOL is live; the token balances could not be read, so keep the last known ones and say so
        return { asOf: this.now(), native: native.toString(), held: (prev?.held ?? []).map(h => h), warn: 'Token balances on Solana could not be read right now (public nodes limit this). SOL is live; tokens show their last known values.' }
      }
      for (const [mint, v] of Object.entries(r.mints)) {
        if (v.amount === 0n) continue
        const t = findToken(net.key, mint)
        held.push({ id: `${net.key}:${net.env}:${mint}`, address: mint, symbol: t?.symbol ?? `${mint.slice(0, 4)}…${mint.slice(-4)}`, name: t?.name ?? 'Unknown token', decimals: v.decimals, dp: t?.dp ?? Math.min(v.decimals, 4), color: t?.color ?? '#8a7a92', stable: t?.stable, cc: t?.verified ? t.cc : undefined, group: t?.verified ? t.group : undefined,
          source: t?.verified ? 'registry' : t ? 'tokenlist' : 'discovered', listed: !!t?.verified, balance: v.amount.toString() })
      }
    } else if (net.family === 'ton') {
      const r = await tonBalances(net.key, address); native = r.native
      for (const j of r.jettons) {
        if (j.balance === 0n) continue
        const reg = verifiedFor(net.key).find(v => v.address === j.masterFriendly)
        held.push({ id: `${net.key}:${net.env}:${j.masterFriendly}`, address: j.masterFriendly, symbol: reg?.symbol ?? j.symbol, name: reg?.name ?? (j.scam ? `Possible scam: ${j.name}` : j.name), decimals: reg?.decimals ?? j.decimals, dp: reg?.dp ?? Math.min(j.decimals, 4), color: reg?.color ?? '#8a7a92', stable: reg?.stable, cc: reg?.cc, group: reg?.group,
          source: reg ? 'registry' : 'discovered', listed: !!reg, balance: j.balance.toString() })
      }
    }
    return { asOf: this.now(), native: native.toString(), held }
  }

  /** Refresh the given networks (default: all with an account in `env`). Each network is independent: one failing never blanks another. */
  async refresh(env: Env, onlyNet?: string): Promise<void> {
    const accounts = this.getAccounts().filter(a => a.network === env)
    const jobs: Promise<void>[] = []
    for (const net of NETS.filter(n => n.env === env && (!onlyNet || n.key === onlyNet))) {
      const addrs = [...new Set(accounts.filter(a => a.family === net.family).map(a => a.address))]
      for (const address of addrs) {
        const key = `${net.key}|${address}`
        const running = this.inflight.get(key); if (running) { jobs.push(running); continue }
        const p = (async () => {
          try { const e = await this.readNet(net, address, this.entries.get(key)); this.entries.set(key, e); if (e.warn) this.errors.set(key, e.warn); else this.errors.delete(key) }
          catch (e) { this.errors.set(key, (e as Error).message.slice(0, 140)) }
        })().finally(() => this.inflight.delete(key))
        this.inflight.set(key, p); jobs.push(p)
      }
    }
    await Promise.all(jobs); this.persist()
  }

  private async refreshPrices(env: Env, currency: Currency, assets: AssetView[]) {
    if (env !== 'mainnet') return
    const tickers = [...new Set(assets.filter(a => a.priceTicker && (a.native || a.balanceBase !== '0')).map(a => a.priceTicker!))]
    try { const q = await this.prices.quotes(tickers, currency); for (const [t, v] of Object.entries(q.quotes)) this.quotes.set(`${t}/${currency}`, v) } catch { /* keep older quotes */ }
  }

  /** Build the view from whatever is known. Stale data stays visible and is flagged; unknown stays unknown (never 0). */
  assemble(env: Env, currency: Currency, fromCache = false): PortfolioView {
    const accounts = this.getAccounts().filter(a => a.network === env)
    const map = new Map<string, AssetView>(); const nets: Record<string, NetStatus> = {}
    let anyOk = false, anyData = false
    for (const net of NETS.filter(n => n.env === env)) {
      const mine = accounts.filter(a => a.family === net.family); if (!mine.length) continue
      let netAsOf = Infinity, netErr: string | undefined, haveAll = true, freshAll = true
      const nativeId = `${net.key}:${env}:native`
      const nat: AssetView = { id: nativeId, chain: net.family, network: net.key, chainLabel: net.label, symbol: net.native.symbol, name: net.native.name, decimals: net.native.decimals, dp: net.native.dp, balanceBase: '0',
        priceTicker: env === 'mainnet' ? net.native.cc : null, price: null, fiat: null, change24hPct: null, allocation: null, native: true, color: net.native.color, listed: true, source: 'native', group: net.native.symbol, accountIds: [] }
      map.set(nativeId, nat)
      const seen = new Set<string>()
      for (const a of mine) {
        const key = `${net.key}|${a.address}`; const e = this.entries.get(key); const err = this.errors.get(key)
        if (!e) { haveAll = false; netErr = err ?? 'not loaded yet'; nat.accountIds.push(a.id); continue }
        anyData = true; netAsOf = Math.min(netAsOf, e.asOf); if (err) { freshAll = false; netErr = err }
        if (seen.has(a.address)) continue; seen.add(a.address)
        nat.accountIds.push(a.id); nat.balanceBase = nat.balanceBase === null ? null : (BigInt(nat.balanceBase) + BigInt(e.native)).toString()
        for (const h of e.held) {
          const cur = map.get(h.id)
          if (cur) { cur.balanceBase = (BigInt(cur.balanceBase!) + BigInt(h.balance)).toString(); cur.accountIds.push(a.id); continue }
          map.set(h.id, { id: h.id, chain: net.family, network: net.key, chainLabel: net.label, symbol: h.symbol, name: h.name, decimals: h.decimals, dp: h.dp, balanceBase: h.balance, priceTicker: env === 'mainnet' && h.listed ? h.cc ?? null : null,
            price: null, fiat: null, change24hPct: null, allocation: null, native: false, contract: h.address, color: h.color, stable: h.stable, listed: h.listed, source: h.source, group: h.group, accountIds: [a.id] })
        }
      }
      if (!haveAll && ![...mine].some(a => this.entries.has(`${net.key}|${a.address}`))) { nat.balanceBase = null }
      const asOf = isFinite(netAsOf) ? netAsOf : undefined
      const status: NetStatus['status'] = !haveAll || (!freshAll && !anyDataFor(this.entries, net, mine)) ? 'error' : freshAll ? 'ok' : 'stale'
      nets[net.key] = { status: haveAll ? status : 'error', error: netErr, asOf, label: net.label }
      if (nets[net.key].status === 'ok') anyOk = true
      if (nets[net.key].status !== 'ok') for (const a of map.values()) if (a.network === net.key) { a.stale = true; a.asOf = asOf }
    }
    const list = [...map.values()]
    for (const a of list) {
      const q = a.priceTicker ? this.quotes.get(`${a.priceTicker}/${currency}`) : undefined
      if (!q) continue
      a.price = q.price; a.change24hPct = q.change24hPct; if (a.balanceBase !== null) a.fiat = Number(formatUnits(BigInt(a.balanceBase), a.decimals)) * q.price
    }
    const verified = list.filter(a => a.listed); const priced = verified.filter(a => a.fiat !== null); const total = priced.reduce((s, a) => s + (a.fiat as number), 0)
    const held = verified.filter(a => a.balanceBase === null || a.balanceBase !== '0')
    const allNetsOk = Object.values(nets).every(n => n.status === 'ok')
    const complete = env === 'mainnet' && allNetsOk && held.every(a => a.fiat !== null)
    for (const a of priced) a.allocation = total > 0 ? (a.fiat as number) / total * 100 : null
    let change: number | null = null; const withChg = priced.filter(a => a.change24hPct !== null && (a.fiat as number) > 0)
    if (withChg.length && complete) { const n = withChg.reduce((s, a) => s + (a.fiat as number), 0), b = withChg.reduce((s, a) => s + (a.fiat as number) / (1 + (a.change24hPct as number) / 100), 0); change = b > 0 ? (n / b - 1) * 100 : null }
    list.sort((x, y) => Number(y.listed) - Number(x.listed) || (y.fiat ?? -1) - (x.fiat ?? -1) || Number(BigInt(y.balanceBase ?? '0') > BigInt(x.balanceBase ?? '0')) - Number(BigInt(x.balanceBase ?? '0') > BigInt(y.balanceBase ?? '0')))
    const qs = [...this.quotes.values()]
    return { env, currency, assets: list, totalFiat: env === 'mainnet' && priced.length ? total : null, complete, change24hPct: change, fetchedAt: anyData ? Math.max(0, ...[...this.entries.values()].map(e => e.asOf)) : null,
      priceSource: qs[0]?.source ?? null, priceAt: qs.length ? Math.max(...qs.map(q => q.at)) : null, nets, offline: Object.keys(nets).length > 0 && !anyOk && !anyData ? true : Object.values(nets).every(n => n.status !== 'ok') && Object.keys(nets).length > 0, fromCache }
  }

  /**
   * USD value of an amount, for the spending limit. Asks the price provider for a fresh quote (falls back to the last one
   * seen). null = cannot be priced: unverified tokens are never priced, and the limit treats null as "above the limit".
   */
  async usdValue(net: string, contract: string | undefined, amountBase: string, decimals: number): Promise<number | null> {
    const n = NETS.find(x => x.key === net); if (!n || n.env !== 'mainnet') return 0
    const cc = contract ? findToken(net, contract)?.verified ? findToken(net, contract)?.cc : undefined : n.native.cc
    if (!cc) return null
    let q = this.quotes.get(`${cc}/USD`)
    try { const r = await this.prices.quotes([cc], 'USD'); const f = r.quotes[cc]; if (f) { q = f; this.quotes.set(`${cc}/USD`, f) } } catch { /* use the last quote */ }
    if (!q || this.now() - q.at > 60 * 60_000) return null
    return Number(formatUnits(BigInt(amountBase), decimals)) * q.price
  }

  /** Last read balance of one address: native when `contract` is omitted. null = never read. */
  balanceOf(netKey: string, address: string, contract?: string): bigint | null {
    const e = this.entries.get(`${netKey}|${address}`); if (!e) return null
    if (!contract) return BigInt(e.native)
    const h = e.held.find(x => x.address.toLowerCase() === contract.toLowerCase()); return h ? BigInt(h.balance) : 0n
  }
  /** Last-read balance of one asset (`net:env:native|contract`) in each of your signing accounts on its network. */
  balancesFor(assetId: string): { accountId: string; balanceBase: string | null }[] {
    const [net, env, ...rest] = assetId.split(':'); const id = rest.join(':'); const n = NET_BY_KEY[net]; if (!n || n.env !== env) return []
    return this.getAccounts().filter(a => a.family === n.family && a.network === n.env && a.kind !== 'watch').map(a => {
      const b = this.balanceOf(net, a.address, id === 'native' ? undefined : id); return { accountId: a.id, balanceBase: b === null ? null : b.toString() }
    })
  }
  /** Registry-verified tokens last read at one address (never discovered or unverified ones), with balances. */
  heldTokens(netKey: string, address: string): { address: string; balance: string; decimals: number; listed: boolean }[] {
    return (this.entries.get(`${netKey}|${address}`)?.held ?? []).filter(h => h.listed && h.source === 'registry').map(h => ({ address: h.address, balance: h.balance, decimals: h.decimals, listed: h.listed }))
  }
  /** Re-read one network now (used before showing or running a sub-wallet plan, so amounts are not stale). */
  async refreshNet(env: Env, netKey: string) { await this.refresh(env, netKey); this.persist() }

  /** Instant view from disk (no network). Used at startup so balances show immediately, flagged as last known. */
  cached(env: Env, currency: Currency): PortfolioView { const v = this.assemble(env, currency, true); for (const a of v.assets) { a.stale = true } for (const n of Object.values(v.nets)) if (n.status === 'ok') n.status = 'stale'; v.complete = false; return v }

  async portfolio(env: Env, currency: Currency, force = false, onlyNet?: string): Promise<PortfolioView> {
    if (force) for (const h of Object.values(pools.health())) void h
    await this.refresh(env, onlyNet)
    const v0 = this.assemble(env, currency)
    await this.refreshPrices(env, currency, v0.assets)
    const v = this.assemble(env, currency)
    if (v.complete && v.totalFiat !== null) this.snapshot(currency, v.totalFiat)
    this.persist(); return v
  }

  // ---- local value snapshots (the only "portfolio history" Slint can truthfully draw)
  private get histFile() { return path.join(this.dir, 'portfolio-history.json') }
  private readHist(): Record<string, { t: number; v: number }[]> { try { return JSON.parse(fs.readFileSync(this.histFile, 'utf8')) } catch { return {} } }
  private snapshot(cur: Currency, v: number) {
    const h = this.readHist(); const arr = (h[cur] ??= []); const last = arr[arr.length - 1]
    if (last && this.now() - last.t < 5 * 60_000) return
    arr.push({ t: this.now(), v }); if (arr.length > 6000) arr.splice(0, arr.length - 6000)
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.histFile, JSON.stringify(h), { mode: 0o600 })
  }
  history(env: Env, currency: Currency, from: number, to: number): HistoryView {
    if (env !== 'mainnet') return { kind: 'snapshots', points: [], note: 'Test networks have no market value, so there is no value history.' }
    const pts = cleanSeries((this.readHist()[currency] ?? []).filter(p => p.t >= from && p.t <= to))
    return { kind: 'snapshots', points: pts, note: pts.length < 2 ? 'Slint records a value snapshot each time balances refresh while the app is open. Keep it running and this chart fills in.' : 'Snapshots recorded by Slint on this device.' }
  }
  async marketHistory(ticker: string, currency: Currency, days: number): Promise<HistoryView> {
    const r = await this.prices.history(ticker, currency, days)
    return { kind: 'market', points: r.points, note: r.points.length ? `Market price via ${r.source}. This is the asset price, not your holdings.` : 'Market history unavailable right now.' }
  }
  /** Addresses held per account, for notifications and exports. */
  heldFor(env: Env) { return this.assemble(env, 'USD').assets }
}
function anyDataFor(entries: Map<string, NetEntry>, net: NetDef, accts: AccountMeta[]) { return accts.some(a => entries.has(`${net.key}|${a.address}`)) }
