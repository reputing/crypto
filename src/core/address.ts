import { isAddress } from 'viem'
import * as btc from '@scure/btc-signer'
import { base58 } from '@scure/base'
import type { Family, Env } from '../shared/types'
import { NETS, netsFor } from './networks'

/** TON "friendly" address: base64url of tag(1) + workchain(1) + hash(32) + CRC16-XMODEM(2). Pure, no Node Buffer (runs in the sandboxed renderer). */
export function parseTonFriendly(a: string): { testOnly: boolean; bounceable: boolean; workchain: number } | null {
  if (!/^[A-Za-z0-9_-]{48}$/.test(a)) return null
  let bin: string; try { bin = atob(a.replace(/-/g, '+').replace(/_/g, '/')) } catch { return null }
  if (bin.length !== 36) return null
  const b = Uint8Array.from(bin, c => c.charCodeAt(0)); let crc = 0
  for (let i = 0; i < 34; i++) { crc ^= b[i] << 8; for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff }
  if (((crc >> 8) & 0xff) !== b[34] || (crc & 0xff) !== b[35]) return null
  const tag = b[0] & ~0x80; if (tag !== 0x11 && tag !== 0x51) return null
  return { testOnly: (b[0] & 0x80) !== 0, bounceable: tag === 0x11, workchain: b[1] > 127 ? b[1] - 256 : b[1] }
}

/** Validates an address for a specific chain family/network (watch-only import, recipients). */
export function validateAddress(family: Family, network: Env, addr: string): boolean {
  const a = addr.trim()
  try {
    if (family === 'evm') return isAddress(a, { strict: false })
    if (family === 'solana') return base58.decode(a).length === 32
    if (family === 'ton') { const r = parseTonFriendly(a); return !!r && (network === 'testnet') === r.testOnly }
    const u = netsFor(family, network)[0].utxo!
    btc.Address({ bech32: u.hrp, pubKeyHash: u.pubKeyHash, scriptHash: u.scriptHash, wif: u.wif }).decode(a); return true
  } catch { return false }
}

export interface Classified { matches: { family: Family; env: Env; label: string }[] }
/** Which chains could this string be an address on? Used to stop wrong-network sends and to explain what a pasted address is. */
export function classifyAddress(input: string): Classified {
  const a = input.trim(); const matches: Classified['matches'] = []
  if (!a) return { matches }
  const seen = new Set<string>()
  for (const n of NETS) {
    const k = `${n.family}:${n.env}`; if (seen.has(k)) continue; seen.add(k)
    if (validateAddress(n.family, n.env, a)) matches.push({ family: n.family, env: n.env, label: n.family === 'evm' ? 'an EVM address (Ethereum, Base, Optimism, Arbitrum, Polygon, BNB, Avalanche …)' : n.label })
  }
  return { matches }
}
const FAMILY_WORD: Record<Family, string> = { bitcoin: 'Bitcoin', litecoin: 'Litecoin', evm: 'an Ethereum-network (EVM)', solana: 'Solana', ton: 'TON' }
/** Returns a blocking message when the pasted address clearly belongs to a different chain than the one selected, else null. */
export function wrongNetworkMessage(input: string, family: Family, env: Env): string | null {
  const c = classifyAddress(input)
  if (!input.trim()) return null
  if (c.matches.some(m => m.family === family && m.env === env)) return null
  if (!c.matches.length) return 'That does not look like a valid address on any network Slint supports.'
  const m = c.matches[0]
  if (m.family === family && m.env !== env) return `This is a ${m.env === 'testnet' ? 'test network' : 'main network'} address, but you selected the ${env === 'testnet' ? 'test network' : 'main network'}.`
  return `This looks like ${FAMILY_WORD[m.family]} address, but you are sending on ${FAMILY_WORD[family]} network. Sending to it would lose your funds. Pick the matching network or check the address.`
}
