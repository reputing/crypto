import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- fake chain readers: the portfolio logic is under test, not the network
const state = { fail: new Set<string>(), eth: 10n ** 18n, base: 0n, ton: 5_000_000_000n, jettons: [] as any[] }
vi.mock('../src/core/providers/chains', () => ({
  pools: { health: () => ({}) },
  utxoBalance: async (net: string) => { if (state.fail.has(net)) throw new Error('down'); return 123_456n },
  evmBalances: async (net: string, _a: string, tokens: { address: string }[]) => { if (state.fail.has(net)) throw new Error('down'); const t: Record<string, bigint | null> = {}; for (const x of tokens) t[x.address] = null
    return { native: net === 'ethereum' ? state.eth : net === 'base' ? state.base : 0n, tokens: t } },
  solBalances: async (net: string) => { if (state.fail.has(net)) throw new Error('down'); return { native: 2_000_000_000n, mints: {} } },
  tonBalances: async (net: string) => { if (state.fail.has(net)) throw new Error('down'); return { native: state.ton, jettons: state.jettons } },
  evmClient: () => ({}), solRpc: async () => ({}), esplora: async () => ({}), tonV3: async () => ({}), setCustomRpc: () => {}
}))
import { PortfolioService } from '../src/main/portfolio'
import { NotifyService } from '../src/main/notify'
import { ActivityService } from '../src/main/activity'
import { WalletService } from '../src/main/service'
import type { PriceProvider } from '../src/core/providers/prices'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const prices: PriceProvider = { id: 'fake', quotes: async t => ({ quotes: Object.fromEntries(t.map(x => [x, { price: 100, change24hPct: 1, at: 1, source: 'fake' }])), missing: [] }), history: async () => ({ points: [], source: 'none' }) }
const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-rel-')); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const pf = new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts(), () => svc.customTokens())
  return { dir, svc, pf }
}
beforeEach(() => { state.fail.clear(); state.eth = 10n ** 18n; state.base = 0n; state.ton = 5_000_000_000n; state.jettons = [] })

describe('balances never blank or turn into zero', () => {
  it('a failing network keeps its LAST KNOWN balance, flagged stale; other networks stay fresh', async () => {
    const { pf } = mk(); const v1 = await pf.portfolio('mainnet', 'USD')
    expect(v1.nets.ethereum.status).toBe('ok'); expect(v1.complete).toBe(true)
    state.fail.add('ethereum'); state.eth = 0n // even if the chain "changed", we cannot know while it is down
    const v2 = await pf.portfolio('mainnet', 'USD')
    const eth = v2.assets.find(a => a.id === 'ethereum:mainnet:native')!
    expect(eth.balanceBase).toBe((10n ** 18n).toString()); expect(eth.stale).toBe(true); expect(v2.nets.ethereum.status).toBe('stale'); expect(v2.nets.ethereum.error).toBe('down')
    expect(v2.nets.bitcoin.status).toBe('ok'); expect(v2.assets.find(a => a.id === 'bitcoin:mainnet:native')!.stale).toBeFalsy()
    expect(v2.complete).toBe(false) // never claim a complete total while something is stale
  })
  it('a network that has never loaded is "unavailable" (null), not 0', async () => {
    const { pf } = mk(); state.fail.add('ton'); const v = await pf.portfolio('mainnet', 'USD')
    expect(v.assets.find(a => a.id === 'ton:mainnet:native')!.balanceBase).toBeNull(); expect(v.nets.ton.status).toBe('error'); expect(v.complete).toBe(false)
  })
  it('after a restart with no network at all, the last balances come back instantly from disk', async () => {
    const { dir, svc, pf } = mk(); await pf.portfolio('mainnet', 'USD')
    state.fail = new Set(['bitcoin', 'ethereum', 'solana', 'ton', 'base', 'optimism', 'arbitrum', 'polygon', 'bsc', 'avalanche', 'litecoin'])
    const pf2 = new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts()); const v = pf2.cached('mainnet', 'USD')
    expect(v.fromCache).toBe(true); expect(v.assets.find(a => a.id === 'ethereum:mainnet:native')!.balanceBase).toBe((10n ** 18n).toString()); expect(v.assets.every(a => a.stale)).toBe(true)
    const live = await pf2.portfolio('mainnet', 'USD'); expect(live.offline).toBe(true); expect(live.assets.find(a => a.id === 'ethereum:mainnet:native')!.balanceBase).toBe((10n ** 18n).toString())
  })
  it('recovers by itself: when the network returns, data is fresh again', async () => {
    const { pf } = mk(); state.fail.add('base'); await pf.portfolio('mainnet', 'USD'); state.fail.clear(); state.base = 7n * 10n ** 17n
    const v = await pf.portfolio('mainnet', 'USD'); expect(v.nets.base.status).toBe('ok'); expect(v.assets.find(a => a.id === 'base:mainnet:native')!.balanceBase).toBe((7n * 10n ** 17n).toString()); expect(v.complete).toBe(true)
  })
  it('unknown TON jettons (like the stuck wETH) are discovered, shown as unverified, unpriced and excluded from the total', async () => {
    const { pf } = mk(); state.jettons = [{ master: '0:5390', masterFriendly: 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT', walletAddress: 'EQD8', balance: 12230137391609532n, symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, scam: false }]
    const v = await pf.portfolio('mainnet', 'USD'); const w = v.assets.find(a => a.symbol === 'WETH')!
    expect(w).toMatchObject({ listed: false, source: 'discovered', fiat: null, price: null, network: 'ton', balanceBase: '12230137391609532', decimals: 18 })
    const verifiedFiat = v.assets.filter(a => a.listed && a.fiat !== null).reduce((s, a) => s + a.fiat!, 0); expect(v.totalFiat).toBeCloseTo(verifiedFiat)
  })
  it('testnets are never priced', async () => { const { pf } = mk(); const v = await pf.portfolio('testnet', 'USD'); expect(v.totalFiat).toBeNull(); expect(v.assets.every(a => a.fiat === null)).toBe(true); expect(v.assets.some(a => a.id === 'sepolia:testnet:native')).toBe(true) })
})

describe('incoming funds are noticed on every network', () => {
  it('a balance increase raises a notification; the first reading is only a baseline; decreases and stale reads are ignored', async () => {
    const { dir, svc, pf } = mk(); const act = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => ({}) as never)
    const n = new NotifyService(path.join(dir, 's'), pf, act); const events: any[] = []; n.onIncoming = e => events.push(e)
    await n.tick(['mainnet']); expect(events).toEqual([]) // baseline
    state.eth += 25n * 10n ** 16n; await n.tick(['mainnet'])
    expect(events.length).toBe(1); expect(events[0]).toMatchObject({ symbol: 'ETH', title: 'Received 0.25 ETH', networkLabel: 'Ethereum', unverified: false })
    state.eth -= 10n ** 17n; await n.tick(['mainnet']); expect(events.length).toBe(1) // spending is not "received"
    state.fail.add('ethereum'); state.eth += 10n ** 18n; await n.tick(['mainnet']); expect(events.length).toBe(1) // stale read cannot trigger anything
  })
  it('an unknown token arriving (the wETH-on-TON case) notifies as unverified; L2 deposits are recorded for Activity', async () => {
    const { dir, svc, pf } = mk(); const act = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => ({}) as never)
    const n = new NotifyService(path.join(dir, 's'), pf, act); const events: any[] = []; n.onIncoming = e => events.push(e)
    await n.tick(['mainnet'])
    state.jettons = [{ master: '0:5390', masterFriendly: 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT', walletAddress: 'x', balance: 12230137391609532n, symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, scam: false }]; state.base = 10n ** 16n
    await n.tick(['mainnet'])
    const w = events.find(e => e.symbol === 'WETH')!; expect(w.unverified).toBe(true); expect(w.body).toMatch(/unverified/); expect(w.amount).toMatch(/^0\.01223013/)
    expect(act.readDetected().some(d => d.network === 'base' && d.symbol === 'ETH')).toBe(true) // Base has no indexer: the deposit still appears in Activity
  })
})
