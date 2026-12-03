import { describe, expect, it } from 'vitest'
import { parseTransaction, recoverTransactionAddress, keccak256 } from 'viem'
import { deriveAccount, derivePrivateKey, seedFrom } from '../src/core/wallet'
import { EVM_CHAINS, parseRecipient, prepareEvm, signEvm, type EvmClient } from '../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const seed = seedFrom(M)
const from = deriveAccount(seed, 'evm', 'testnet', 0).address
const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const fake = (balance: bigint, est: () => Promise<bigint> = async () => 21000n) => ({
  getBalance: async () => balance, getTransactionCount: async () => 7,
  estimateFeesPerGas: async () => ({ maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
  estimateGas: est
}) as unknown as EvmClient

describe('EVM', () => {
  it('validates recipients incl. EIP-55 checksum', () => {
    expect(parseRecipient(to)).toBe(to)
    expect(() => parseRecipient(to.replace('5aAe', '5AAe'))).toThrow(/checksum/)
    expect(() => parseRecipient('0x123')).toThrow()
  })
  it('prepares exact integer amounts and send-max', async () => {
    const chain = EVM_CHAINS.testnet
    const p = await prepareEvm(fake(10n ** 18n), chain, from, to, { kind: 'native' }, 10n ** 17n)
    expect(p.tx.value).toBe(10n ** 17n); expect(p.tx.nonce).toBe(7); expect(p.maxFeeWei).toBe(21000n * 30n * 10n ** 9n)
    const m = await prepareEvm(fake(10n ** 18n), chain, from, to, { kind: 'native' }, 'max')
    expect(m.amountBase + m.maxFeeWei).toBe(10n ** 18n)
    await expect(prepareEvm(fake(10n ** 15n), chain, from, to, { kind: 'native' }, 10n ** 18n)).rejects.toThrow(/Insufficient/)
  })
  it('reports reverted simulation without calling it safe', async () => {
    const p = await prepareEvm(fake(10n ** 18n, async () => { throw new Error('execution reverted: nope') }), EVM_CHAINS.testnet, from, to, { kind: 'erc20', contract: to, symbol: 'T', decimals: 6 }, 5n)
    expect(p.simulation.status).toBe('reverted')
  })
  it('signs a tx that independently decodes to the reviewed fields and recovers the sender', async () => {
    const p = await prepareEvm(fake(10n ** 18n), EVM_CHAINS.testnet, from, to, { kind: 'native' }, 123n)
    const { raw, hash } = await signEvm(derivePrivateKey(seed, 'evm', 'testnet', 0), p.tx)
    const d = parseTransaction(raw)
    expect(d.to?.toLowerCase()).toBe(to.toLowerCase()); expect(d.value).toBe(123n); expect(d.chainId).toBe(11155111); expect(d.nonce).toBe(7)
    expect(await recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` })).toBe(from)
    expect(hash).toBe(keccak256(raw))
  })
})
