import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FeeConverter, type ConvertCfg, type FolioPort, type SwapPort } from '../src/main/feeconvert'

const FEE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F', SCAM = '0x1111111111111111111111111111111111111111'
const cfg: ConvertCfg = { enabled: true, minUsd: 25, keepNativeUsd: 15, payout: { evm: 'USDC', solana: 'USDC', ton: 'USDT' } }
const toks = [{ address: 'N', symbol: 'ETH', name: 'Ether', decimals: 18, native: true, verified: true }, { address: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, native: false, verified: true }, { address: DAI, symbol: 'DAI', name: 'Dai', decimals: 18, native: false, verified: true }]
const mk = (over: { cfg?: Partial<ConvertCfg>; bal?: Record<string, bigint>; held?: { address: string; balance: string; decimals: number }[]; usd?: (c?: string) => number | null; warn?: string[]; fee?: boolean; ok?: boolean; accounts?: any[] } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-conv-')); const quotes: any[] = []; let confirmed = 0
  const swap: SwapPort = {
    networks: () => [{ key: 'ethereum' }], tokens: () => toks,
    quote: async p => { quotes.push(p); return { id: 'q' + quotes.length, buy: { symbol: p.to.endsWith(USDC) ? 'USDC' : 'X', decimals: 6, expectedBase: '1000000', verified: true }, warnings: over.warn ?? [], fee: over.fee ? { bps: 500, amountBase: '1', to: FEE } : null } as never },
    confirm: id => { confirmed++; return { id } }, status: id => ({ id, steps: [], finished: true, ok: over.ok ?? true })
  }
  const folio: FolioPort = { balanceOf: (_n, _a, c) => (c ? null : (over.bal?.native ?? 0n)), heldTokens: () => over.held ?? [], usdValue: async (_n, c, amt, dec) => (over.usd ? over.usd(c) : Number(amt) / 10 ** dec) }
  const svc = { accounts: () => over.accounts ?? [{ id: 'fee', family: 'evm', network: 'mainnet', kind: 'hd', address: FEE }] }
  const conv = new FeeConverter(dir, svc, swap, folio, () => ({ ...cfg, ...over.cfg }), () => ({ evm: FEE }), () => 1_000_000, 0)
  return { conv, quotes, confirmed: () => confirmed, dir }
}

describe('fee conversion', () => {
  it('does nothing when switched off, locked, or when the fee address is not in this wallet', async () => {
    expect(await mk({ cfg: { enabled: false }, held: [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }] }).conv.tick()).toBe(false)
    const m = mk({ accounts: [{ id: 'x', family: 'evm', network: 'mainnet', kind: 'hd', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }], held: [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }] }); expect(await m.conv.tick()).toBe(false); expect(m.quotes).toHaveLength(0)
    const watch = mk({ accounts: [{ id: 'w', family: 'evm', network: 'mainnet', kind: 'watch', address: FEE }], held: [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }] }); expect(await watch.conv.tick()).toBe(false)
  })
  it('swaps a verified token above the minimum into the payout asset and records it', async () => {
    const m = mk({ held: [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }], usd: (c) => (c ? 100 : null) })
    expect(await m.conv.tick()).toBe(true); expect(m.quotes[0]).toMatchObject({ accountId: 'fee', from: `ethereum:mainnet:${DAI}`, to: `ethereum:mainnet:${USDC}`, amount: '100' }); expect(m.confirmed()).toBe(1)
    expect(m.conv.history()[0]).toMatchObject({ status: 'done', sold: 'DAI' })
  })
  it('leaves the payout asset, small amounts, unverified tokens and unpriced tokens alone', async () => {
    const small = mk({ held: [{ address: DAI, balance: (10n * 10n ** 18n).toString(), decimals: 18 }], usd: () => 10 }); expect(await small.conv.tick()).toBe(false)
    const m = mk({ held: [{ address: USDC, balance: '500000000', decimals: 6 }, { address: SCAM, balance: (10n ** 24n).toString(), decimals: 18 }], usd: () => 500 }); expect(await m.conv.tick()).toBe(false); expect(m.quotes).toHaveLength(0)
    const unpriced = mk({ held: [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }], usd: () => null }); expect(await unpriced.conv.tick()).toBe(false)
  })
  it('keeps a native reserve for future gas', async () => {
    const m = mk({ bal: { native: 10n ** 18n }, usd: c => (c ? 0 : 3000) }) // 1 ETH = $3000, keep $15
    expect(await m.conv.tick()).toBe(true); const sold = Number(m.quotes[0].amount); expect(sold).toBeLessThan(1); expect(sold).toBeGreaterThan(0.99); expect(sold).toBeCloseTo(1 - 15 / 3000, 3)
    const tiny = mk({ bal: { native: 5n * 10n ** 15n }, usd: () => 20 }); expect(await tiny.conv.tick()).toBe(false) // $20 total, only $5 above the reserve
  })
  it('skips on any warning or attached fee, then backs off instead of retrying', async () => {
    const held = [{ address: DAI, balance: (100n * 10n ** 18n).toString(), decimals: 18 }]
    const w = mk({ held, usd: () => 100, warn: ['This quote returns about 6.0% less value than you sell'] }); await w.conv.tick(); expect(w.confirmed()).toBe(0); expect(w.conv.history()[0]).toMatchObject({ status: 'skipped' })
    await w.conv.tick(); expect(w.quotes).toHaveLength(1) // cooldown
    const f = mk({ held, usd: () => 100, fee: true }); await f.conv.tick(); expect(f.confirmed()).toBe(0)
    const bad = mk({ held, usd: () => 100, ok: false }); await bad.conv.tick(); expect(bad.conv.history()[0]).toMatchObject({ status: 'failed' })
  })
})
