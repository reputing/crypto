import { isAddress } from 'viem'
import * as btc from '@scure/btc-signer'
import { base58 } from '@scure/base'
import type { Family, Env } from '../shared/types'

/** Validates an address for the given chain family/network (watch-only import, recipients). */
export function validateAddress(family: Family, network: Env, addr: string): boolean {
  const a = addr.trim()
  try {
    if (family === 'evm') return isAddress(a, { strict: false })
    if (family === 'solana') return base58.decode(a).length === 32
    const net = network === 'mainnet' ? btc.NETWORK : btc.TEST_NETWORK
    btc.Address(net).decode(a); return true
  } catch { return false }
}
