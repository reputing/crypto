import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTransaction } from 'viem'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import type { EvmClient } from '../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-send-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 })
  svc.finishImport(M, '', 'password number 1')
  const sent: string[] = []; const state = { nonce: 3, failBroadcast: false, known: new Set<string>(), receipt: null as null | 'success' | 'reverted' }
  const client = {
    getBalance: async () => 10n ** 18n, getTransactionCount: async () => state.nonce,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }), estimateGas: async () => 21000n,
    readContract: async () => 5_000_000n, getChainId: async () => 11155111,
    sendRawTransaction: async ({ serializedTransaction }: any) => { if (state.failBroadcast) throw new Error('timeout'); sent.push(serializedTransaction); return '0x' },
    getTransactionReceipt: async () => { if (state.receipt) return { status: state.receipt, blockNumber: 100n, gasUsed: 21000n, effectiveGasPrice: 10n ** 9n }; throw new Error('Transaction receipt could not be found') },
    getBlockNumber: async () => 104n,
    getTransaction: async ({ hash }: any) => { if (state.known.has(hash)) return {}; throw new Error('Transaction could not be found') }
  } as unknown as EvmClient
  let t = 1_000_000
  const clock = { now: () => t, advance: (ms: number) => { t += ms } }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [], clock.now)
  const send = new SendService(svc, activity, () => client, () => [], clock.now)
  const acct = svc.accounts().find(a => a.family === 'evm' && a.network === 'testnet')!
  return { svc, send, activity, sent, state, acct, clock, dir }
}

describe('send service', () => {
  it('signs exactly the reviewed payload, once', async () => {
    const { send, sent, acct } = mk()
    const r = await send.prepare({ accountId: acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.25' })
    expect(r.simulation.status).toBe('ok'); expect(r.amountBase).toBe((25n * 10n ** 16n).toString())
    const [a, b] = await Promise.allSettled([send.confirm(r.id), send.confirm(r.id)]) // duplicate delivery
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected'])
    expect(sent.length).toBe(1)
    const d = parseTransaction(sent[0] as `0x${string}`)
    expect(d.to?.toLowerCase()).toBe(TO.toLowerCase()); expect(d.value).toBe(25n * 10n ** 16n); expect(d.chainId).toBe(11155111)
    await expect(send.confirm(r.id)).rejects.toThrow()
  })
  it('ERC-20 review encodes a token transfer, not a native send', async () => {
    const { send, sent, acct } = mk()
    const r = await send.prepare({ accountId: acct.id, assetId: 'sepolia:testnet:0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', to: TO, amount: '2.5' })
    expect(r.symbol).toBe('USDC'); expect(r.amountBase).toBe('2500000')
    await send.confirm(r.id)
    const d = parseTransaction(sent[0] as `0x${string}`)
    expect(d.to?.toLowerCase()).toBe('0x1c7d4b196cb0c7b01d743fbc6116a902379c7238'); expect(d.value ?? 0n).toBe(0n); expect(d.data?.startsWith('0xa9059cbb')).toBe(true)
  })
  it('rejects after lock, after expiry, and on stale nonce', async () => {
    const m = mk()
    const r1 = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' })
    m.svc.lock(); m.send.invalidateAll()
    await expect(m.send.confirm(r1.id)).rejects.toThrow()
    m.svc.unlock('password number 1')
    const r2 = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' })
    m.clock.advance(3 * 60_000)
    await expect(m.send.confirm(r2.id)).rejects.toThrow(/expired/)
    const r3 = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' })
    m.state.nonce = 4
    await expect(m.send.confirm(r3.id)).rejects.toThrow(/nonce/)
    expect(m.sent.length).toBe(0)
  })
  it('refuses watch-only, wrong-chain and invalid recipients', async () => {
    const m = mk()
    const w = m.svc.addWatch('evm', 'testnet', TO, 'w').find(a => a.kind === 'watch')!
    await expect(m.send.prepare({ accountId: w.id, assetId: 'sepolia:testnet:native', to: TO, amount: '1' })).rejects.toThrow(/Watch-only/)
    const btc = m.svc.accounts().find(a => a.family === 'bitcoin')!
    await expect(m.send.prepare({ accountId: btc.id, assetId: 'sepolia:testnet:native', to: TO, amount: '1' })).rejects.toThrow(/Ethereum/)
    await expect(m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: '0x123', amount: '1' })).rejects.toThrow(/valid Ethereum address/)
    await expect(m.send.prepare({ accountId: m.acct.id, assetId: 'ethereum:mainnet:native', to: TO, amount: '1' })).rejects.toThrow(/different networks/)
  })
  it('broadcast timeout is recorded as unknown and reconciled by hash later', async () => {
    const m = mk(); m.state.failBroadcast = true
    const r = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' })
    await expect(m.send.confirm(r.id)).rejects.toThrow(/unknown/)
    expect(m.activity.localTxs()[0].status).toBe('unknown')
    m.state.receipt = 'success'
    await m.activity.reconcile()
    expect(m.activity.localTxs()[0].status).toBe('confirmed')
  })
  it('reverted receipt is shown as failed, not success', async () => {
    const m = mk()
    const r = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' })
    await m.send.confirm(r.id); m.state.receipt = 'reverted'; await m.activity.reconcile()
    expect(m.activity.localTxs()[0].status).toBe('failed')
  })
  it('speed up: same payment and nonce with a higher fee; the original is marked replaced', async () => {
    const m = mk(); const r = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' }); const out = await m.send.confirm(r.id)
    const rr = await m.send.prepareReplace(out.hash, 'speedup'); expect(rr.lines.some(l => l.value === out.hash)).toBe(true)
    await m.send.confirm(rr.id)
    const [a, b] = m.sent.map(x => parseTransaction(x as `0x${string}`))
    expect(b.nonce).toBe(a.nonce); expect(b.to?.toLowerCase()).toBe(TO.toLowerCase()); expect(b.value).toBe(a.value)
    expect(b.maxFeePerGas! * 100n).toBeGreaterThanOrEqual(a.maxFeePerGas! * 110n); expect(b.maxPriorityFeePerGas! * 100n).toBeGreaterThanOrEqual(a.maxPriorityFeePerGas! * 110n)
    expect(m.activity.localTxs().find(t => t.hash === out.hash)?.status).toBe('replaced')
  })
  it('cancel: a zero-value transfer to yourself with the same nonce; refused once the original is mined', async () => {
    const m = mk(); const r = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' }); const out = await m.send.confirm(r.id)
    const rr = await m.send.prepareReplace(out.hash, 'cancel'); await m.send.confirm(rr.id)
    const c = parseTransaction(m.sent[1] as `0x${string}`); expect(c.to?.toLowerCase()).toBe(m.acct.address.toLowerCase()); expect(c.value ?? 0n).toBe(0n); expect(c.nonce).toBe(3)
    const r2 = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.2' }); const out2 = await m.send.confirm(r2.id)
    m.state.nonce = 4; await expect(m.send.prepareReplace(out2.hash, 'speedup')).rejects.toThrow(/already confirmed/)
    await expect(m.send.prepareReplace(out.hash, 'speedup')).rejects.toThrow(/Only a pending/)
  })
  it('transaction detail reports status, confirmations, block and the fee actually paid', async () => {
    const m = mk(); const r = await m.send.prepare({ accountId: m.acct.id, assetId: 'sepolia:testnet:native', to: TO, amount: '0.1' }); const out = await m.send.confirm(r.id)
    m.state.receipt = 'success'; const d = await m.activity.detail(out.hash)
    expect(d).toMatchObject({ status: 'confirmed', confirmations: 5, block: 100, feePaid: { amountBase: (21000n * 10n ** 9n).toString(), decimals: 18, symbol: 'ETH' } })
    await expect(m.activity.detail('0xnope')).rejects.toThrow(/Unknown/)
  })
})
