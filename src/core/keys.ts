import { base58, base58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import * as btc from '@scure/btc-signer'
import { privateKeyToAddress } from 'viem/accounts'
import { NET_BY_KEY } from './networks'
import { tonAddress, tonKeyPair, utxoNetwork, type ChainFamily, type Network, type TonVariant } from './wallet'

/**
 * Raw private-key import (what exchanges and wallets such as Exodus let you export per asset).
 * Accepts: EVM hex (0x + 64 hex), Bitcoin/Litecoin WIF (compressed), Solana base58 secret key (64 bytes), Solana 32-byte seed,
 * and Solana's JSON array. Returns the 32-byte key and the addresses it controls in Slint.
 */
export class KeyError extends Error {}
export type KeyHint = 'auto' | 'evm' | 'solana' | 'ton'
export interface KeyCandidate { family: ChainFamily; network: Network; address: string; variant?: TonVariant }
export interface ParsedKey { family: ChainFamily; key: Uint8Array; format: string; candidates: KeyCandidate[]; notes: string[] }

const b58c = base58check(sha256)
const WIF: { net: string; family: 'bitcoin' | 'litecoin'; network: Network }[] = [
  { net: 'bitcoin', family: 'bitcoin', network: 'mainnet' }, { net: 'bitcoin-testnet', family: 'bitcoin', network: 'testnet' },
  { net: 'litecoin', family: 'litecoin', network: 'mainnet' }, { net: 'litecoin-testnet', family: 'litecoin', network: 'testnet' }
]
const validSecp = (k: Uint8Array) => { try { return secp256k1.utils.isValidSecretKey(k) } catch { return false } }

export function parsePrivateKey(raw: string, hint: KeyHint = 'auto'): ParsedKey {
  const s = raw.trim().replace(/^["']|["']$/g, '').trim()
  if (!s) throw new KeyError('Paste a private key')
  if (/\s/.test(s) && !s.startsWith('[')) throw new KeyError('That looks like a recovery phrase, not a private key. Use "I have a recovery phrase" or the TON phrase import instead.')

  // Solana keypair file: [12, 34, ...] (64 numbers)
  if (s.startsWith('[')) {
    let a: unknown; try { a = JSON.parse(s) } catch { throw new KeyError('That is not a valid key') }
    if (!Array.isArray(a) || a.length !== 64 || a.some(n => !Number.isInteger(n) || n < 0 || n > 255)) throw new KeyError('That is not a valid Solana key file')
    return solana(Uint8Array.from(a as number[]), 'Solana key file (JSON)')
  }
  // TON: 32-byte seed or 64-byte secret key (secret || public), as hex or base64
  if (hint === 'ton' || /^[0-9a-fA-F]{128}$/.test(s)) {
    let b: Uint8Array | null = null
    if (/^(0x)?[0-9a-fA-F]{64}$|^[0-9a-fA-F]{128}$/.test(s)) b = hexToBytes(s.replace(/^0x/, ''))
    else if (hint === 'ton' && /^[A-Za-z0-9+/=_-]{43,88}$/.test(s)) { try { b = new Uint8Array(Buffer.from(s, 'base64')) } catch { b = null } }
    if (b && (b.length === 32 || b.length === 64)) return ton(b)
    throw new KeyError('A TON private key is 32 bytes (64 hex characters) or 64 bytes (128 hex characters)')
  }
  // Hex: EVM by default; Solana seed if asked
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) {
    const k = hexToBytes(s.replace(/^0x/, ''))
    if (hint === 'solana') return solana(k, 'Solana 32-byte seed (hex)')
    if (!validSecp(k)) throw new KeyError('That is not a valid Ethereum private key')
    const addr = privateKeyToAddress(`0x${bytesToHex(k)}`)
    return { family: 'evm', key: k, format: 'Ethereum private key (hex)', candidates: [{ family: 'evm', network: 'mainnet', address: addr }, { family: 'evm', network: 'testnet', address: addr }], notes: ['The same address is used on Ethereum, Base, Optimism, Arbitrum, Polygon, BNB Chain and Avalanche.'] }
  }
  // WIF (base58check, 33 or 34 bytes)
  let chk: Uint8Array | null = null; try { chk = b58c.decode(s) } catch { /* not base58check */ }
  if (chk && (chk.length === 33 || chk.length === 34)) {
    const w = WIF.find(x => NET_BY_KEY[x.net].utxo!.wif === chk![0])
    if (!w) throw new KeyError('This looks like a private key for a coin Slint does not support')
    if (chk.length === 33) throw new KeyError('This is an old-style uncompressed key. Slint only supports modern SegWit addresses (compressed keys).')
    if (chk[33] !== 1) throw new KeyError('That is not a valid WIF key')
    const k = chk.slice(1, 33); if (!validSecp(k)) throw new KeyError('That is not a valid private key')
    const pub = secp256k1.getPublicKey(k, true); const net = utxoNetwork(w.net)
    const addr = btc.p2wpkh(pub, net).address!
    const legacy = btc.p2pkh(pub, net).address!
    return { family: w.family, key: k, format: `${w.family === 'bitcoin' ? 'Bitcoin' : 'Litecoin'} WIF key (${w.network})`, candidates: [{ family: w.family, network: w.network, address: addr }],
      notes: [`Slint manages the SegWit address ${addr}. If your funds are at the older address ${legacy} (starts with ${legacy[0]}), they will not show up: move them to a SegWit address in the old wallet first.`] }
  }
  // base58 Solana secret: 64 bytes (secret + public) or 32 bytes
  let b: Uint8Array | null = null; try { b = base58.decode(s) } catch { /* not base58 */ }
  if (b && (b.length === 64 || b.length === 32)) return solana(b, b.length === 64 ? 'Solana secret key (base58)' : 'Solana 32-byte seed (base58)')
  throw new KeyError('Unrecognised key format. Supported: Ethereum hex key, Bitcoin/Litecoin WIF key, Solana secret key.')
}

function solana(b: Uint8Array, format: string): ParsedKey {
  if (b.length !== 32 && b.length !== 64) throw new KeyError('That is not a valid Solana key')
  const seed = b.slice(0, 32); const pub = ed25519.getPublicKey(seed)
  if (b.length === 64 && bytesToHex(b.slice(32)) !== bytesToHex(pub)) throw new KeyError('This Solana key is corrupted: its public half does not match its secret half')
  const addr = base58.encode(pub)
  return { family: 'solana', key: seed, format, candidates: [{ family: 'solana', network: 'mainnet', address: addr }, { family: 'solana', network: 'testnet', address: addr }], notes: [] }
}

function ton(b: Uint8Array): ParsedKey {
  const seed = b.slice(0, 32); const kp = tonKeyPair(seed)
  if (b.length === 64 && bytesToHex(b.slice(32)) !== bytesToHex(kp.publicKey)) throw new KeyError('This TON key is corrupted: its public half does not match its secret half')
  const cands: KeyCandidate[] = []
  for (const variant of ['v4r2', 'v5r1'] as TonVariant[]) for (const network of ['mainnet', 'testnet'] as Network[]) cands.push({ family: 'ton', network, address: tonAddress(kp.publicKey, network, variant), variant })
  return { family: 'ton', key: seed, format: b.length === 64 ? 'TON secret key (64 bytes)' : 'TON private key (32-byte seed)', candidates: cands, notes: ['The same key controls different addresses depending on the wallet version (v4 or v5). Pick the address your old wallet showed.'] }
}
