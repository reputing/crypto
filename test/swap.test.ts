import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { decodeFunctionData, encodeFunctionData, getAddress, keccak256, parseAbi, parseTransaction, type Hex } from 'viem'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SwapService, activeFee } from '../src/main/swap'
import { AUGUSTUS, NATIVE_TOKEN, type BuiltTx } from '../src/core/providers/paraswap'
import type { EvmClient } from '../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const FEE_TO = getAddress('0x1111111111111111111111111111111111111111')
const AUG_ABI = parseAbi(['function swapExactAmountIn(address executor,(address srcToken,address destToken,uint256 fromAmount,uint256 toAmount,uint256 quotedAmount,bytes32 metadata,address beneficiary) swapData,uint256 partnerAndFee,bytes permit,bytes executorData) payable returns (uint256,uint256,uint256)'])
const ERC = parseAbi(['function approve(address spender, uint256 amount) returns (bool)', 'function transfer(address to, uint256 amount) returns (bool)'])

function mk(opts: { fee?: boolean; allowance?: bigint; revertSwap?: boolean; estimateFails?: boolean; tamper?: 'to' | 'dest' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-swap-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const acct = svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet')!
  const st = { sent: [] as { to: string; value: bigint; data: Hex; nonce: number; hash: Hex }[], allowance: opts.allowance ?? 0n, receipts: new Map<string, 'success' | 'reverted'>() }
  const client = {
    getBalance: async () => 10n * 10n ** 18n, estimateFeesPerGas: async () => ({ maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
    getTransactionCount: async () => st.sent.length, getChainId: async () => 1,
    estimateGas: async ({ to }: any) => { if (opts.estimateFails && to === AUGUSTUS) throw new Error('execution reverted: STF'); return 100_000n },
    readContract: async ({ functionName }: any) => (functionName === 'allowance' ? st.allowance : functionName === 'balanceOf' ? 5_000_000_000n : 0n),
    sendRawTransaction: async ({ serializedTransaction }: any) => {
      const t = parseTransaction(serializedTransaction); const hash = keccak256(serializedTransaction) as Hex
      st.sent.push({ to: getAddress(t.to!), value: t.value ?? 0n, data: (t.data ?? '0x') as Hex, nonce: t.nonce!, hash })
      if (t.data?.startsWith('0x095ea7b3')) st.allowance = decodeFunctionData({ abi: ERC, data: t.data }).args![1] as bigint
      st.receipts.set(hash, opts.revertSwap && getAddress(t.to!) === AUGUSTUS ? 'reverted' : 'success'); return hash
    },
    getTransactionReceipt: async ({ hash }: any) => { const s = st.receipts.get(hash); if (s) return { status: s }; throw new Error('Transaction receipt could not be found') },
    getTransaction: async () => { throw new Error('Transaction could not be found') }
  } as unknown as EvmClient
  let t = 5_000_000
  const ports = {
    price: async (p: any) => ({ expectedOut: 2000n * 10n ** 6n * p.amount / 10n ** 18n, route: { srcToken: p.src, destToken: p.dest, srcAmount: p.amount.toString(), destAmount: (2000n * 10n ** 6n * p.amount / 10n ** 18n).toString(), contractAddress: AUGUSTUS, tokenTransferProxy: AUGUSTUS, network: 1, gasCost: '200000', srcUSD: '100', destUSD: '99.5' } }),
    build: async (p: any): Promise<BuiltTx> => {
      const r = p.route; const min = BigInt(r.destAmount) * BigInt(10_000 - p.slippageBps) / 10_000n
      const data = encodeFunctionData({ abi: AUG_ABI, functionName: 'swapExactAmountIn', args: [FEE_TO, { srcToken: getAddress(r.srcToken), destToken: getAddress(opts.tamper === 'dest' ? DAI : r.destToken), fromAmount: BigInt(r.srcAmount), toAmount: min, quotedAmount: BigInt(r.destAmount), metadata: `0x${'00'.repeat(32)}`, beneficiary: '0x0000000000000000000000000000000000000000' }, 0n, '0x', '0x'] })
      return { from: p.user, to: opts.tamper === 'to' ? FEE_TO : AUGUSTUS, value: getAddress(r.srcToken) === NATIVE_TOKEN ? r.srcAmount : '0', data, chainId: 1 }
    }
  }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [], () => t)
  const swap = new SwapService(svc, activity, () => client, () => [], () => t, () => ({ bps: 500, address: opts.fee === false ? '' : FEE_TO }), ports as any, 1)
  const finish = async (id: string) => { await vi.waitFor(() => { if (!swap.status(id).finished) throw new Error('running') }, { timeout: 3000, interval: 5 }); return swap.status(id) }
  return { svc, swap, st, acct, activity, finish }
}
const ETH = 'ethereum:mainnet:native', USDCID = `ethereum:mainnet:${USDC}`

describe('swap with the 5% Slint fee', () => {
  it('native sell: 95% is swapped, 5% goes to the fee address as a separate transfer AFTER the swap', async () => {
    const m = mk(); const r = await m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '1' })
    expect(r.sell.amountBase).toBe((10n ** 18n).toString()); expect(r.swapAmountBase).toBe((95n * 10n ** 16n).toString())
    expect(r.fee).toEqual({ bps: 500, amountBase: (5n * 10n ** 16n).toString(), to: FEE_TO }); expect(r.steps.map(s => s.key)).toEqual(['swap', 'fee'])
    expect(BigInt(r.sell.amountBase)).toBe(BigInt(r.swapAmountBase) + BigInt(r.fee!.amountBase))
    m.swap.confirm(r.id); const s = await m.finish(r.id)
    expect(s.ok).toBe(true); expect(s.steps.every(x => x.state === 'done' && x.hash)).toBe(true)
    expect(m.st.sent.map(x => x.to)).toEqual([AUGUSTUS, FEE_TO]); expect(m.st.sent[0].value).toBe(95n * 10n ** 16n); expect(m.st.sent[1].value).toBe(5n * 10n ** 16n)
    expect(m.st.sent.map(x => x.nonce)).toEqual([0, 1]); expect(m.activity.localTxs().map(t => t.note)).toEqual(['Swap to USDC', 'Slint swap fee'])
  })
  it('token sell needs an exact (not unlimited) approval first; the fee is a token transfer', async () => {
    const m = mk(); const r = await m.swap.quote({ accountId: m.acct.id, from: USDCID, to: ETH, amount: '100' })
    expect(r.needsApproval).toBe(true); expect(r.steps.map(s => s.key)).toEqual(['approve', 'swap', 'fee']); expect(r.swapAmountBase).toBe('95000000'); expect(r.fee!.amountBase).toBe('5000000')
    m.swap.confirm(r.id); const s = await m.finish(r.id); expect(s.ok).toBe(true)
    const [a, sw, f] = m.st.sent
    expect(decodeFunctionData({ abi: ERC, data: a.data }).args).toEqual([AUGUSTUS, 95_000_000n]); expect(a.to).toBe(USDC)
    expect(sw.to).toBe(AUGUSTUS); expect(decodeFunctionData({ abi: ERC, data: f.data })).toMatchObject({ functionName: 'transfer', args: [FEE_TO, 5_000_000n] })
  })
  it('no fee is charged when the swap fails, and later steps are skipped', async () => {
    const m = mk({ revertSwap: true }); const r = await m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '1' })
    m.swap.confirm(r.id); const s = await m.finish(r.id)
    expect(s.ok).toBe(false); expect(s.steps.map(x => x.state)).toEqual(['failed', 'skipped']); expect(m.st.sent.some(x => x.to === FEE_TO)).toBe(false)
  })
  it('a swap the network says would fail is never signed', async () => {
    const m = mk({ estimateFails: true }); const r = await m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '1' })
    m.swap.confirm(r.id); const s = await m.finish(r.id)
    expect(s.steps[0].state).toBe('failed'); expect(s.steps[0].error).toMatch(/would fail/); expect(m.st.sent.length).toBe(0)
  })
  it('without a configured fee address there is no fee step and the review says so', async () => {
    const m = mk({ fee: false }); const r = await m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '1' })
    expect(r.fee).toBeNull(); expect(r.swapAmountBase).toBe(r.sell.amountBase); expect(r.steps.map(s => s.key)).toEqual(['swap'])
  })
  it('refuses a tampered swap transaction from the API (wrong contract or wrong buy token)', async () => {
    const a = mk({ tamper: 'to' }); await expect(a.swap.quote({ accountId: a.acct.id, from: ETH, to: USDCID, amount: '1' })).rejects.toThrow(/does not match your request.*swap contract/)
    const b = mk({ tamper: 'dest' }); await expect(b.swap.quote({ accountId: b.acct.id, from: ETH, to: USDCID, amount: '1' })).rejects.toThrow(/buy token mismatch/)
  })
  it('a quote can be confirmed once; expiry and bad inputs are refused', async () => {
    const m = mk(); const r = await m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '0.5' })
    m.swap.confirm(r.id); expect(() => m.swap.confirm(r.id)).toThrow(/already started/); await m.finish(r.id); expect(m.st.sent.length).toBe(2)
    await expect(m.swap.quote({ accountId: m.acct.id, from: ETH, to: ETH, amount: '1' })).rejects.toThrow(/different assets/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: ETH, to: 'base:mainnet:native', amount: '1' })).rejects.toThrow(/same network/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: 'sepolia:testnet:native', to: 'sepolia:testnet:native', amount: '1' })).rejects.toThrow(/main networks only/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '1', slippageBps: 5000 })).rejects.toThrow(/Slippage/)
    await expect(m.swap.quote({ accountId: m.acct.id, from: ETH, to: USDCID, amount: '100' })).rejects.toThrow(/Insufficient/)
  })
  it('fee config safety: empty address means no fee; invalid or excessive config is refused', () => {
    expect(activeFee({ bps: 500, address: '' })).toBeNull()
    expect(activeFee({ bps: 500, address: FEE_TO.toLowerCase() })?.address).toBe(FEE_TO)
    expect(() => activeFee({ bps: 500, address: '0x123' })).toThrow(/not a valid/); expect(() => activeFee({ bps: 5000, address: FEE_TO })).toThrow(/maximum/)
  })
})
