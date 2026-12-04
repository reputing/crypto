import { FEES, MAX_SEND_FEE_BPS } from '../shared/fees'
import type { Env, Family } from '../shared/types'
import { validateAddress } from './address'

export interface SendFeeCfg { bps: number; address: string }
/** UTXO outputs below this are dust the network will not relay, so a fee that small is skipped rather than failing. */
const MIN_FEE_BASE: Partial<Record<Family, bigint>> = { bitcoin: 1000n, litecoin: 1000n }

/** The send-fee setting for a chain, or null when there is none (no address set, 0%, or a test network). Throws on an unsafe config. */
export function sendFeeCfg(family: Family, env: Env, cfg: typeof FEES = FEES, bps: number = cfg.sendBps): SendFeeCfg | null {
  if (env !== 'mainnet' || bps <= 0) return null
  const address = ({ evm: cfg.evmAddress, ton: cfg.tonAddress, bitcoin: cfg.btcAddress, litecoin: cfg.ltcAddress, solana: cfg.solAddress } as Record<Family, string>)[family]?.trim()
  if (!address) return null
  if (!Number.isInteger(bps) || bps > MAX_SEND_FEE_BPS) throw new Error('The configured Slint send fee is above the allowed maximum')
  if (!validateAddress(family, 'mainnet', address)) throw new Error(`The configured Slint ${family} fee address is not valid`)
  return { bps, address }
}
/** The fee on an amount, rounded down. 0n when it would be dust. */
export function feeOn(amount: bigint, bps: number, family: Family): bigint {
  const f = (amount * BigInt(bps)) / 10_000n
  return f < (MIN_FEE_BASE[family] ?? 1n) ? 0n : f
}
/** For "send max": the largest amount A such that A plus its fee fits in `available` (what is left after reserving network fees). */
export function maxBeforeFee(available: bigint, bps: number): bigint { return (available * 10_000n) / (10_000n + BigInt(bps)) }
