import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTransaction } from 'viem'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import { FeeCollector } from '../src/main/feecollector'
import { feeOn, maxBeforeFee, sendFeeCfg } from '../src/core/sendfee'
import { FEES } from '../src/shared/fees'
import type { EvmClient } from '../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', FEE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-fee-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const sent: string[] = []; const st = { nonce: 3, balance: 10n ** 18n, receipt: null as null | 'success' | 'reverted' }
  const client = {
    getBalance: async () => st.balance, getTransactionCount: async () => st.nonce + sent.length,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }), estimateGas: async () => 21000n, readContract: async () => 5_000_000n, getChainId: async () => 11155111,
    sendRawTransaction: async ({ serializedTransaction }: any) => { sent.push(serializedTransaction); return '0x' },
    getTransactionReceipt: async () => { if (st.receipt) return { status: st.receipt, blockNumber: 100n, gasUsed: 21000n, effectiveGasPrice: 10n ** 9n }; throw new Error('Transaction receipt could not be found') },
    getBlockNumber: async () => 104n, getTransaction: async () => { throw new Error('Transaction could not be found') }
  } as unknown as EvmClient
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [])
  const send = new SendService(svc, activity, () => client, () => [])
  send.feeCfg = () => ({ bps: 200, address: FEE }) // the sepolia test network never charges by default; force it on here
  const collector = new FeeCollector(path.join(dir, 'f'), send, activity, () => { try { svc.accounts(); return true } catch { return false } })
  send.onFee = j => collector.add(j)
  const acct = svc.accounts().find(a => a.family === 'evm' && a.network === 'testnet')!
  return { svc, send, activity, collector, sent, st, acct, dir }
}
const P = (m: ReturnType<typeof mk>, o: object = {}) => ({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.25', ...o })

describe('send fee helpers', () => {
  it('is off for test networks and empty addresses, and refuses an unsafe config', () => {
    expect(sendFeeCfg('evm', 'testnet', { ...FEES, evmAddress: FEE })).toBeNull(); expect(sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: '' })).toBeNull()
    expect(sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: FEE, sendBps: 200 })).toEqual({ bps: 200, address: FEE })
    expect(() => sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: FEE, sendBps: 900 })).toThrow(/maximum/); expect(() => sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: 'nope' })).toThrow(/not valid/)
  })
  it('rounds down, skips dust on Bitcoin, and splits a max send correctly', () => {
    expect(feeOn(1_000_000_000_000_000_000n, 200, 'evm')).toBe(20_000_000_000_000_000n); expect(feeOn(10_000n, 200, 'bitcoin')).toBe(0n); expect(feeOn(1_000_000n, 200, 'bitcoin')).toBe(20_000n)
    const a = maxBeforeFee(1_020_000n, 200); expect(a).toBe(1_000_000n); expect(a + feeOn(a, 200, 'evm')).toBeLessThanOrEqual(1_020_000n)
  })
})

describe('send fee in the service', () => {
  it('a different rate can be requested for one transfer (cross-chain swaps use 1%, not the 2% send fee)', async () => {
    expect(sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: FEE, sendBps: 200 }, 100)).toEqual({ bps: 100, address: FEE }); expect(sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: FEE }, 0)).toBeNull()
    expect(() => sendFeeCfg('evm', 'mainnet', { ...FEES, evmAddress: FEE }, 900)).toThrow(/maximum/)
    const m = mk(); m.send.feeCfg = (_f, _e, b) => ({ bps: b ?? 200, address: FEE })
    const r = await m.send.prepare(P(m), { fee: true, feeBps: 100 }); expect(r.slintFee).toEqual({ bps: 100, amountBase: (25n * 10n ** 14n).toString(), to: FEE })
  })
  it('shows the fee in the review and reduces what remains', async () => {
    const m = mk(); const r = await m.send.prepare(P(m), { fee: true })
    expect(r.slintFee).toEqual({ bps: 200, amountBase: (5n * 10n ** 15n).toString(), to: FEE }); expect(r.lines.some(l => /Slint service fee \(2%\)/.test(l.label))).toBe(true)
    const plain = await m.send.prepare(P(m)); expect(BigInt(plain.remaining!.amountBase) - BigInt(r.remaining!.amountBase)).toBe(5n * 10n ** 15n); expect(plain.slintFee).toBeUndefined()
  })
  it('charges nothing on moves between your own accounts', async () => {
    const m = mk(); const own = m.svc.accounts().filter(a => a.family === 'evm' && a.network === 'testnet')
    m.svc.addAccount?.('evm', 'testnet'); const two = m.svc.accounts().filter(a => a.family === 'evm' && a.network === 'testnet'); void own
    const r = await m.send.prepare(P(m, { to: (two[1] ?? two[0]).address }), { fee: true }); expect(r.slintFee).toBeUndefined()
  })
  it('send max leaves room for the payment, its fee and the network fees', async () => {
    const m = mk(); const r = await m.send.prepare(P(m, { amount: 'max' }), { fee: true }); const fee = BigInt(r.slintFee!.amountBase); const net = BigInt(r.fees[0].amountBase)
    expect(BigInt(r.amountBase) + fee + net * 2n).toBeLessThanOrEqual(m.st.balance); expect(BigInt(r.amountBase) + fee + net * 2n).toBeGreaterThan(m.st.balance - 10n ** 15n); expect(BigInt(r.remaining!.amountBase)).toBeGreaterThanOrEqual(0n)
  })
  it('sends the fee only after the main send confirms, to the fee address, once', async () => {
    const m = mk(); const r = await m.send.prepare(P(m), { fee: true }); await m.send.confirm(r.id); expect(m.sent).toHaveLength(1); expect(m.collector.pending()).toHaveLength(1)
    await m.collector.tick(); expect(m.sent).toHaveLength(1) // still pending: no fee yet
    m.st.receipt = 'success'; await m.collector.tick(); expect(m.sent).toHaveLength(2)
    const f = parseTransaction(m.sent[1] as `0x${string}`); expect(f.to?.toLowerCase()).toBe(FEE.toLowerCase()); expect(f.value).toBe(5n * 10n ** 15n)
    expect(m.collector.pending()).toHaveLength(0); expect(m.collector.history()[0]).toMatchObject({ status: 'paid' }); await m.collector.tick(); expect(m.sent).toHaveLength(2)
  })
  it('takes no fee when the main send fails', async () => {
    const m = mk(); const r = await m.send.prepare(P(m), { fee: true }); await m.send.confirm(r.id); m.st.receipt = 'reverted'
    await m.collector.tick(); expect(m.sent).toHaveLength(1); expect(m.collector.history()[0]).toMatchObject({ status: 'dropped' })
  })
  it('waits while the wallet is locked and survives a restart', async () => {
    const m = mk(); const r = await m.send.prepare(P(m), { fee: true }); await m.send.confirm(r.id); m.st.receipt = 'success'
    m.svc.lock(); await m.collector.tick(); expect(m.sent).toHaveLength(1)
    const again = new FeeCollector(path.join(m.dir, 'f'), m.send, m.activity, () => true); expect(again.pending()).toHaveLength(1)
    m.svc.unlock('password number 1'); await again.tick(); expect(m.sent).toHaveLength(2)
  })
  it('gives up after repeated failures instead of retrying forever', async () => {
    const m = mk(); const r = await m.send.prepare(P(m), { fee: true }); await m.send.confirm(r.id); m.st.receipt = 'success'; m.st.balance = 1000n // cannot pay any network fee now
    for (let i = 0; i < 6; i++) await m.collector.tick(); expect(m.sent).toHaveLength(1); expect(m.collector.history()[0]).toMatchObject({ status: 'dropped' }); expect(m.collector.pending()).toHaveLength(0)
  })
})

describe('the configured fee addresses', () => {
  it('are all valid for their chain (a typo here would send fees nowhere)', () => {
    for (const f of ['evm', 'ton', 'bitcoin', 'litecoin', 'solana'] as const) expect(sendFeeCfg(f, 'mainnet'), f).not.toBeNull()
  })
})
