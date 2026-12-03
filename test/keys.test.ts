import { describe, expect, it } from 'vitest'
import { base58, base58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { parsePrivateKey } from '../src/core/keys'
import { deriveAccount, derivePrivateKey, seedFrom } from '../src/core/wallet'

const seed = seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
const wif = (k: Uint8Array, ver: number) => base58check(sha256).encode(new Uint8Array([ver, ...k, 1]))

describe('private key parsing', () => {
  it('EVM hex (with and without 0x) gives the same address as the HD derivation of that key', () => {
    const k = derivePrivateKey(seed, 'evm', 'mainnet', 0); const want = deriveAccount(seed, 'evm', 'mainnet', 0).address
    for (const s of [bytesToHex(k), '0x' + bytesToHex(k), ` "0x${bytesToHex(k)}" `]) { const p = parsePrivateKey(s); expect(p.family).toBe('evm'); expect(p.candidates.map(c => c.address)).toEqual([want, want]) }
  })
  it('Bitcoin and Litecoin WIF map to the matching network and SegWit address; legacy funds are explained', () => {
    const k = derivePrivateKey(seed, 'bitcoin', 'mainnet', 0)
    const b = parsePrivateKey(wif(k, 0x80)); expect(b.candidates).toEqual([{ family: 'bitcoin', network: 'mainnet', address: deriveAccount(seed, 'bitcoin', 'mainnet', 0).address }]); expect(b.notes[0]).toMatch(/older address/)
    const t = parsePrivateKey(wif(derivePrivateKey(seed, 'bitcoin', 'testnet', 0), 0xef)); expect(t.candidates[0]).toMatchObject({ family: 'bitcoin', network: 'testnet', address: deriveAccount(seed, 'bitcoin', 'testnet', 0).address })
    const l = parsePrivateKey(wif(derivePrivateKey(seed, 'litecoin', 'mainnet', 0), 0xb0)); expect(l.candidates[0]).toMatchObject({ family: 'litecoin', network: 'mainnet', address: deriveAccount(seed, 'litecoin', 'mainnet', 0).address })
  })
  it('Solana: 64-byte base58, 32-byte seed, JSON array and hex seed (with hint) all give the same address; corrupt keypairs are refused', () => {
    const k = derivePrivateKey(seed, 'solana', 'mainnet', 0); const pub = ed25519.getPublicKey(k); const want = deriveAccount(seed, 'solana', 'mainnet', 0).address
    const full = new Uint8Array([...k, ...pub])
    for (const p of [parsePrivateKey(base58.encode(full)), parsePrivateKey(base58.encode(k)), parsePrivateKey(JSON.stringify([...full])), parsePrivateKey(bytesToHex(k), 'solana')]) expect(p.candidates[0].address).toBe(want)
    const bad = new Uint8Array(full); bad[40] ^= 1; expect(() => parsePrivateKey(base58.encode(bad))).toThrow(/corrupted/)
  })
  it('refuses phrases, uncompressed WIF, invalid keys and junk with helpful messages', () => {
    expect(() => parsePrivateKey('abandon abandon abandon about')).toThrow(/recovery phrase/)
    expect(() => parsePrivateKey(base58check(sha256).encode(new Uint8Array([0x80, ...derivePrivateKey(seed, 'bitcoin', 'mainnet', 0)])))).toThrow(/uncompressed/)
    expect(() => parsePrivateKey('0x' + '00'.repeat(32))).toThrow(/not a valid Ethereum/)
    expect(() => parsePrivateKey('hello')).toThrow(/Unrecognised/); expect(() => parsePrivateKey('')).toThrow(/Paste/)
  })
})
