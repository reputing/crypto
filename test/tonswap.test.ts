import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Address, beginCell, Cell, loadMessage, loadMessageRelaxed } from '@ton/core'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { TonSwapService, activeTonFee } from '../src/main/tonswap'
import type { Ports } from '../src/main/send-adapters'
import { SWAP_OP_V2, TON_NATIVE, verifySwapMessage, type SwapMsg } from '../src/core/providers/stonfi'
import { deriveAccount, seedFrom } from '../src/core/wallet'
import fixture from './fixtures/stonfi-j2t.json'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const seed = seedFrom(M)
const WETH = 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT'
const ROUTER = deriveAccount(seed, 'ton', 'mainnet', 5).address, PTON_WALLET = deriveAccount(seed, 'ton', 'mainnet', 6).address
const JW = deriveAccount(seed, 'ton', 'mainnet', 2).address, FEE_TO = deriveAccount(seed, 'ton', 'mainnet', 3).address

/** Mirrors the layout of a real STON.fi v2 swap message (verified live against the SDK output by the live test). */
function swapMsg(o: { to: string; units: bigint; router: string; user: string; minAsk: bigint; receiver?: string; refund?: string; value?: bigint }): SwapMsg {
  const U = Address.parse(o.user)
  const cross = beginCell().storeCoins(o.minAsk).storeAddress(Address.parse(o.receiver ?? o.user)).endCell()
  const payload = beginCell().storeUint(SWAP_OP_V2, 32).storeAddress(Address.parse(PTON_WALLET)).storeAddress(Address.parse(o.refund ?? o.user)).storeAddress(U).storeUint(1_900_000_000, 64).storeRef(cross).endCell()
  const body = beginCell().storeUint(0xf8a7ea5, 32).storeUint(7, 64).storeCoins(o.units).storeAddress(Address.parse(o.router)).storeAddress(U).storeBit(0).storeCoins(240_000_000n).storeBit(1).storeRef(payload).endCell()
  return { to: o.to, value: o.value ?? 300_000_000n, body }
}

function mk(opts: { fee?: boolean; refund?: boolean; tamper?: 'amount' | 'receiver'; native?: bigint; noLiq?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-tonswap-')); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const acct = svc.accounts().find(a => a.family === 'ton' && a.network === 'mainnet')!
  const st = { seqno: 3, sent: [] as string[], native: opts.native ?? 2_000_000_000n, jetton: 5_000_000_000_000_000_000n }
  const ports: Ports = {
    esplora: async () => { throw new Error('n/a') }, esploraPost: async () => '', sol: async () => ({}),
    tonInfo: async () => ({ seqno: st.seqno, state: 'active' }),
    tonBalances: async () => ({ native: st.native, jettons: [{ master: WETH, masterFriendly: WETH, walletAddress: JW, balance: st.jetton, decimals: 18, symbol: 'WETH', name: 'Wrapped Ether', scam: false }] }) as any,
    tonSendBoc: async (_n, boc) => { st.sent.push(boc); st.seqno++; return {} }, tonMessage: async () => 'confirmed'
  }
  const sim = { routerAddress: ROUTER, router: { address: ROUTER, majorVersion: 2, minorVersion: 2, ptonMasterAddress: WETH, ptonWalletAddress: PTON_WALLET, ptonVersion: '2.1', routerType: 'ConstantProduct', poolCreationEnabled: true }, priceImpact: '0.002', swapRate: '1738', feePercent: '0.003', gasBudget: 300_000_000n }
  const sp = {
    assetInfo: async (a: string) => ({ address: a, symbol: a === WETH ? 'WETH' : 'TON', name: 'x', decimals: a === WETH ? 18 : 9, blacklisted: false, noLiquidity: !!opts.noLiq && a === WETH, lowLiquidity: false, popular: true }),
    simulate: async (p: any) => ({ ...sim, offerAddress: p.offer, askAddress: p.ask, offerUnits: p.units.toString(), askUnits: (p.units * 1738n / 10n ** 9n).toString(), minAskUnits: '0' }),
    build: async (p: any): Promise<SwapMsg> => swapMsg({ to: JW, units: opts.tamper === 'amount' ? p.units + 1n : p.units, router: ROUTER, user: p.user, minAsk: p.minAsk, receiver: opts.tamper === 'receiver' ? FEE_TO : undefined }),
    status: async () => (opts.refund ? 'refunded' : 'ok')
  }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => ({}) as any, () => [], () => 1)
  const swap = new TonSwapService(svc, activity, ports, () => ({ bps: 500, address: opts.fee === false ? '' : FEE_TO }), sp as any, () => Date.now(), 1)
  const finish = async (id: string) => { for (let i = 0; i < 400 && !swap.status(id).finished; i++) await new Promise(r => setTimeout(r, 5)); return swap.status(id) }
  return { svc, swap, st, acct, activity, finish }
}
const FROM = `ton:mainnet:${WETH}`, TO = 'ton:mainnet:native'
const innerOf = (boc: string) => { const m = loadMessage(Cell.fromBase64(boc).beginParse()); const b = m.body.beginParse(); b.skip(512 + 32 + 32 + 32 + 8 + 8); return loadMessageRelaxed(b.loadRef().beginParse()) }

describe('verification of a real STON.fi message (captured live)', () => {
  const f = fixture as any; const msg: SwapMsg = { to: f.to, value: BigInt(f.value), body: Cell.fromBase64(f.body) }
  const exp = { mode: 'j2t' as const, user: f.user, router: f.router, routerPtonWallet: f.ptonWallet, offerUnits: BigInt(f.units), minAsk: BigInt(f.minAsk), userOfferWallet: f.to, maxValue: 1_000_000_000n }
  it('accepts the genuine SDK output', () => { expect(verifySwapMessage(msg, exp)).toEqual([]) })
  it('rejects changed amount, router, receiver/refund, lower minimum, foreign wallet and excess TON', () => {
    expect(verifySwapMessage(msg, { ...exp, offerUnits: exp.offerUnits + 1n }).join()).toMatch(/amount/)
    expect(verifySwapMessage(msg, { ...exp, router: JW }).join()).toMatch(/router/)
    expect(verifySwapMessage(msg, { ...exp, user: FEE_TO }).join()).toMatch(/different address|not yours/)
    expect(verifySwapMessage(msg, { ...exp, minAsk: exp.minAsk * 2n }).join()).toMatch(/minimum/)
    expect(verifySwapMessage(msg, { ...exp, userOfferWallet: FEE_TO }).join()).toMatch(/your own jetton wallet/)
    expect(verifySwapMessage({ ...msg, value: 5_000_000_000n }, exp).join()).toMatch(/more TON/)
  })
})

describe('TON swap service', () => {
  it('jetton -> TON: 95% is swapped, then 5% goes to the fee address as a jetton transfer, only after the swap settled', async () => {
    const m = mk(); const r = await m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '1' })
    expect(r.swapAmountBase).toBe((95n * 10n ** 16n).toString()); expect(r.fee).toMatchObject({ bps: 500, amountBase: (5n * 10n ** 16n).toString() }); expect(r.steps.map(s => s.key)).toEqual(['swap', 'fee'])
    m.swap.confirm(r.id); const s = await m.finish(r.id); expect(s.ok).toBe(true); expect(s.steps.every(x => x.state === 'done')).toBe(true); expect(m.st.sent.length).toBe(2)
    const first = innerOf(m.st.sent[0]); expect((first.info as any).dest.equals(Address.parse(JW))).toBe(true); expect(first.info.type).toBe('internal')
    const second = innerOf(m.st.sent[1]); expect((second.info as any).dest.equals(Address.parse(JW))).toBe(true) // fee jetton transfer is also sent via our jetton wallet
    const body = second.body.beginParse(); body.skip(32 + 64); expect(body.loadCoins()).toBe(5n * 10n ** 16n); expect(body.loadAddress().equals(Address.parse(FEE_TO))).toBe(true)
  })
  it('a refunded swap takes no fee and says so', async () => {
    const m = mk({ refund: true }); const r = await m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '1' }); m.swap.confirm(r.id); const s = await m.finish(r.id)
    expect(s.ok).toBe(false); expect(s.steps.map(x => x.state)).toEqual(['failed', 'skipped']); expect(s.steps[0].error).toMatch(/refunded/); expect(m.st.sent.length).toBe(1)
  })
  it('no fee address configured: no fee step', async () => {
    const m = mk({ fee: false }); const r = await m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '1' }); expect(r.fee).toBeNull(); expect(r.steps.map(s => s.key)).toEqual(['swap'])
  })
  it('refuses a tampered message (amount or receiver), look-alike tokens, and a wallet without TON for gas', async () => {
    for (const tamper of ['amount', 'receiver'] as const) { const m = mk({ tamper }); await expect(m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '1' })).rejects.toThrow(/does not match your request/) }
    const n = mk({ noLiq: true }); await expect(n.swap.quote({ accountId: n.acct.id, from: FROM, to: TO, amount: '1' })).rejects.toThrow(/no liquidity/)
    const g = mk({ native: 10_000_000n }); await expect(g.swap.quote({ accountId: g.acct.id, from: FROM, to: TO, amount: '1' })).rejects.toThrow(/Send it some TON first/)
  })
  it('a quote can be confirmed once; changed sequence number and bad input are refused', async () => {
    const m = mk(); const r = await m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '0.5' }); m.st.seqno = 9; m.swap.confirm(r.id); const s = await m.finish(r.id)
    expect(s.steps[0].state).toBe('failed'); expect(s.steps[0].error).toMatch(/sequence number/); expect(m.st.sent.length).toBe(0)
    await expect(m.swap.quote({ accountId: m.acct.id, from: FROM, to: FROM, amount: '1' })).rejects.toThrow(/different/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '1', slippageBps: 5 })).rejects.toThrow(/Slippage/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: FROM, to: TO, amount: '9999' })).rejects.toThrow(/Insufficient/)
  })
  it('fee config safety', () => {
    expect(activeTonFee({ bps: 500, address: '' })).toBeNull(); expect(activeTonFee({ bps: 500, address: FEE_TO })).toBeTruthy()
    expect(() => activeTonFee({ bps: 500, address: 'nope' })).toThrow(/not a valid/); expect(() => activeTonFee({ bps: 9000, address: FEE_TO })).toThrow(/maximum/)
    void TON_NATIVE
  })
})

import { withRetry } from '../src/core/providers/stonfi'
describe('withRetry', () => {
  const noSleep = async () => {}
  it('rides out rate limits and server errors, but not a definite refusal', async () => {
    let n = 0; expect(await withRetry(async () => { if (++n < 3) throw new Error('HTTP 429 from toncenter.com'); return 'ok' }, 6, 1, noSleep)).toBe('ok'); expect(n).toBe(3)
    let m = 0; await expect(withRetry(async () => { m++; throw new Error('HTTP 404 from somewhere') }, 6, 1, noSleep)).rejects.toThrow(/404/); expect(m).toBe(1)
    let k = 0; await expect(withRetry(async () => { k++; throw new Error('HTTP 503 down') }, 4, 1, noSleep)).rejects.toThrow(/503/); expect(k).toBe(4)
  })
})
