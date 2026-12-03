// REAL network tests (public RPCs, public exchange endpoints). No keys, no funds, no signing of real value.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CcxtPriceProvider, ccxtExchanges } from '../../src/core/providers/prices'
import { btcBalance, evmBalances, solBalances } from '../../src/core/providers/chains'
import { EVM_TOKENS } from '../../src/core/tokens'
import { PortfolioService } from '../../src/main/portfolio'
import { ActivityService } from '../../src/main/activity'
import { WalletService } from '../../src/main/service'
import { makeClient, EVM_CHAINS, prepareEvm } from '../../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const prices = new CcxtPriceProvider(ccxtExchanges())

describe('live: market data via ccxt', () => {
  it('quotes BTC, ETH, SOL, USDC with a source and never zero', async () => {
    const r = await prices.quotes(['BTC', 'ETH', 'SOL', 'USDC'], 'USD')
    for (const t of ['BTC', 'ETH', 'SOL', 'USDC']) { expect(r.quotes[t].price).toBeGreaterThan(0); expect(r.quotes[t].source).toBeTruthy() }
    expect(r.quotes.USDC.price).toBeGreaterThan(0.95); expect(r.quotes.USDC.price).toBeLessThan(1.05)
  })
  it('returns real daily candles for 30 days', async () => {
    const h = await prices.history('BTC', 'USD', 30)
    expect(h.points.length).toBeGreaterThanOrEqual(25); expect(h.points.at(-1)!.t).toBeGreaterThan(h.points[0].t)
  })
})
describe('live: balances', () => {
  it('EVM mainnet: native + registry tokens through multicall', async () => {
    const r = await evmBalances('mainnet', VITALIK, EVM_TOKENS.filter(t => t.network === 'mainnet'))
    expect(r.native).toBeGreaterThan(0n)
    expect(Object.keys(r.tokens).length).toBe(EVM_TOKENS.filter(t => t.network === 'mainnet').length)
    expect(Object.values(r.tokens).some(v => v !== null)).toBe(true)
  })
  it('EVM Sepolia and Solana devnet and Bitcoin testnet4 answer', async () => {
    expect(typeof (await evmBalances('testnet', VITALIK, EVM_TOKENS.filter(t => t.network === 'testnet'))).native).toBe('bigint')
    expect((await solBalances('testnet', 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk')).native).toBeGreaterThanOrEqual(0n)
    expect(await btcBalance('testnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl')).toBeGreaterThanOrEqual(0n)
  })
  it('Bitcoin mainnet address balance is funded minus spent', async () => {
    expect(await btcBalance('mainnet', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeGreaterThanOrEqual(0n)
  })
})
describe('live: portfolio + activity through the real services', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-live-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  it('mainnet portfolio is priced, flagged complete or honestly incomplete', async () => {
    const p = new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts())
    const v = await p.portfolio('mainnet', 'USD', true)
    expect(v.assets.filter(a => a.native).length).toBe(3)
    for (const a of v.assets.filter(a => a.native)) { expect(a.price).toBeGreaterThan(0); expect(a.balanceBase).not.toBeNull() }
    expect(Object.values(v.chains).every(c => c.status === 'ok')).toBe(true)
    expect(v.complete).toBe(true); expect(v.totalFiat).not.toBeNull()
  })
  it('testnet portfolio has no fiat values by design', async () => {
    const v = await new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts()).portfolio('testnet', 'USD', true)
    expect(v.totalFiat).toBeNull(); expect(v.assets.every(a => a.fiat === null)).toBe(true)
  })
  it('Bitcoin activity parses real transactions (direction + amounts)', async () => {
    const act = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => makeClient(EVM_CHAINS.mainnet))
    const v = await act.list('mainnet')
    const btc = v.items.filter(i => i.chain === 'bitcoin')
    expect(btc.length).toBeGreaterThan(0)
    expect(btc.every(i => BigInt(i.amountBase) > 0n && /^[0-9a-f]{64}$/.test(i.hash))).toBe(true)
  })
  it('EVM prepare against live Sepolia reports honest insufficient funds for an unfunded account', async () => {
    const a = svc.accounts().find(x => x.family === 'evm' && x.network === 'testnet')!
    await expect(prepareEvm(makeClient(EVM_CHAINS.testnet), EVM_CHAINS.testnet, a.address, '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', { kind: 'native' }, 10n ** 15n)).rejects.toThrow(/Insufficient|fee/)
  })
})
