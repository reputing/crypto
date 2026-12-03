import {
  isAddress, getAddress, encodeFunctionData, parseAbi, serializeTransaction,
  type Hex, type PublicClient, type TransactionSerializableEIP1559
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bytesToHex } from '@noble/hashes/utils.js'
import { NET_BY_KEY } from '../networks'
import { evmClient } from '../providers/chains'

export interface EvmChain { key: string; netKey: string; name: string; chainId: number; network: 'mainnet' | 'testnet'; symbol: string; explorer: string }
export const evmChainOf = (netKey: string): EvmChain => {
  const n = NET_BY_KEY[netKey]; if (!n || n.family !== 'evm') throw new Error(`Not an EVM network: ${netKey}`)
  return { key: n.key, netKey: n.key, name: n.label, chainId: n.chainId!, network: n.env, symbol: n.native.symbol, explorer: n.explorer }
}
/** Ethereum + Sepolia, used by the dapp bridge. All other EVM networks go through evmChainOf(netKey). */
export const EVM_CHAINS: Record<'mainnet' | 'testnet', EvmChain> = { mainnet: evmChainOf('ethereum'), testnet: evmChainOf('sepolia') }

const ERC20 = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)'
])

export type Asset = { kind: 'native' } | { kind: 'erc20'; contract: string; symbol: string; decimals: number }

export interface UnsignedEvm {
  chainId: number; from: string; to: string; value: bigint; data: Hex; nonce: number
  gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint
}
export interface Prepared {
  tx: UnsignedEvm; maxFeeWei: bigint; amountBase: bigint
  simulation: { status: 'ok' | 'reverted' | 'unavailable'; reason?: string }
  nativeBalance: bigint
}

/** Minimal client surface so tests can inject a fake; production uses viem's PublicClient. */
export type EvmClient = Pick<PublicClient, 'getBalance' | 'estimateGas' | 'getTransactionCount' | 'estimateFeesPerGas' | 'sendRawTransaction' | 'getTransactionReceipt' | 'getTransaction' | 'readContract' | 'getChainId'>

export const makeClient = (chain: EvmChain): EvmClient => evmClient(chain.netKey) as unknown as EvmClient

export function parseRecipient(input: string): `0x${string}` {
  const s = input.trim()
  if (!isAddress(s, { strict: false })) throw new Error('Not a valid Ethereum address')
  // Mixed-case addresses must carry a valid EIP-55 checksum.
  if (s !== s.toLowerCase() && s.slice(2) !== s.slice(2).toUpperCase() && getAddress(s) !== s) throw new Error('Address checksum is invalid')
  return getAddress(s)
}

export type EvmSpeed = 'slow' | 'normal' | 'fast'
/**
 * Gas controls. `normal` is the provider's own estimate. `slow` bids less and waits for a quiet block; `fast` bids more
 * so the transaction is included sooner. The priority fee (the tip) moves more than the cap, and the tip never exceeds the cap.
 * The reviewed cap is the most the transaction can ever cost, so a speed choice can never surprise the user.
 */
export function scaleEvmFees(maxFee: bigint, tip: bigint, speed: EvmSpeed = 'normal'): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const [capN, tipN] = speed === 'slow' ? [85n, 60n] : speed === 'fast' ? [140n, 200n] : [100n, 100n]
  const cap = (maxFee * capN) / 100n; let t = (tip * tipN) / 100n
  if (speed === 'fast' && t === 0n && maxFee > 0n) t = maxFee / 10n // chains that report no tip still need something to rank above
  if (t > cap) t = cap
  return { maxFeePerGas: cap, maxPriorityFeePerGas: t }
}

export async function prepareEvm(client: EvmClient, chain: EvmChain, from: string, toInput: string, asset: Asset, amountBase: bigint | 'max', speed: EvmSpeed = 'normal'): Promise<Prepared> {
  const to = parseRecipient(toInput)
  const fromAddr = getAddress(from)
  const [balance, nonce, fees] = await Promise.all([
    client.getBalance({ address: fromAddr }),
    client.getTransactionCount({ address: fromAddr, blockTag: 'pending' }),
    client.estimateFeesPerGas()
  ])
  const rawMax = fees.maxFeePerGas ?? (fees as any).gasPrice
  if (!rawMax) throw new Error('Fee estimate unavailable')
  const { maxFeePerGas, maxPriorityFeePerGas } = scaleEvmFees(rawMax, fees.maxPriorityFeePerGas ?? 0n, speed)
  let amount: bigint
  if (amountBase === 'max') {
    if (asset.kind === 'erc20') amount = (await client.readContract({ address: asset.contract as Hex, abi: ERC20, functionName: 'balanceOf', args: [fromAddr] })) as bigint
    else amount = 0n // resolved after gas estimate
  } else amount = amountBase
  if (amount < 0n || (amountBase !== 'max' && amount === 0n)) throw new Error('Amount must be greater than zero')

  const build = (value: bigint, gas: bigint): UnsignedEvm => asset.kind === 'native'
    ? { chainId: chain.chainId, from: fromAddr, to, value, data: '0x', nonce, gas, maxFeePerGas, maxPriorityFeePerGas }
    : { chainId: chain.chainId, from: fromAddr, to: getAddress(asset.contract), value: 0n, nonce, gas, maxFeePerGas, maxPriorityFeePerGas,
        data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to, amount] }) }

  let gas = asset.kind === 'native' ? 21_000n : 100_000n
  let simulation: Prepared['simulation'] = { status: 'unavailable', reason: 'Gas estimation did not run' }
  try {
    const probe = build(asset.kind === 'native' && amountBase === 'max' ? 0n : amount, gas)
    const est = await client.estimateGas({ account: fromAddr, to: probe.to as Hex, value: probe.value, data: probe.data, nonce })
    gas = (est * 12n) / 10n // 20% headroom
    if (asset.kind === 'native') gas = est // plain transfers: exact
    simulation = { status: 'ok' }
  } catch (e) {
    const msg = (e as Error).message ?? ''
    simulation = /insufficient funds|exceeds balance|reverted|execution|transfer amount/i.test(msg)
      ? { status: 'reverted', reason: msg.split('\n')[0].slice(0, 200) }
      : { status: 'unavailable', reason: 'Could not simulate: provider error' }
  }
  const maxFeeWei = gas * maxFeePerGas
  if (asset.kind === 'native' && amountBase === 'max') {
    amount = balance - maxFeeWei
    if (amount <= 0n) throw new Error('Balance does not cover the network fee')
  }
  if (asset.kind === 'native' && amount + maxFeeWei > balance) throw new Error('Insufficient balance for amount plus network fee')
  if (asset.kind === 'erc20' && maxFeeWei > balance) throw new Error(`Not enough ${chain.symbol} to pay the network fee`)
  return { tx: build(amount, gas), maxFeeWei, amountBase: amount, simulation, nativeBalance: balance }
}

export async function signEvm(priv: Uint8Array, tx: UnsignedEvm): Promise<{ raw: Hex; hash: Hex }> {
  const account = privateKeyToAccount(('0x' + bytesToHex(priv)) as Hex)
  if (account.address.toLowerCase() !== tx.from.toLowerCase()) throw new Error('Key does not match source account')
  const t: TransactionSerializableEIP1559 = {
    type: 'eip1559', chainId: tx.chainId, to: tx.to as Hex, value: tx.value, data: tx.data, nonce: tx.nonce,
    gas: tx.gas, maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas
  }
  const raw = await account.signTransaction(t)
  const { keccak256 } = await import('viem')
  return { raw, hash: keccak256(raw) }
}

export async function receiptStatus(client: EvmClient, hash: Hex): Promise<'confirmed' | 'failed' | 'pending' | 'notfound'> {
  try {
    const r = await client.getTransactionReceipt({ hash })
    return r.status === 'success' ? 'confirmed' : 'failed'
  } catch (e) {
    if (/not found|could not be found/i.test((e as Error).message)) {
      try { await client.getTransaction({ hash }); return 'pending' } catch { return 'notfound' }
    }
    throw e
  }
}
export { serializeTransaction }
