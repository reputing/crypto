import { describe, expect, it } from 'vitest'
import { deriveAccount, isValidMnemonic, normalizeMnemonic, seedFrom } from '../src/core/wallet'
import { formatUnits, parseUnits } from '../src/core/amounts'
import { decryptVault, encryptVault } from '../src/core/vault'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const fast = { N: 2 ** 10, r: 8, p: 1 }

describe('mnemonic + derivation (public vectors)', () => {
  const seed = seedFrom(M)
  it('validates checksum and normalizes', () => {
    expect(isValidMnemonic(M)).toBe(true)
    expect(isValidMnemonic(M.replace('about', 'abandon'))).toBe(false)
    expect(normalizeMnemonic('  ABANDON   abandon\n')).toBe('abandon abandon')
  })
  it('BIP84 mainnet address matches BIP-84 test vector', () => {
    expect(deriveAccount(seed, 'bitcoin', 'mainnet', 0).address).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
  })
  it('EVM address matches known vector', () => {
    expect(deriveAccount(seed, 'evm', 'mainnet', 0).address).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94')
  })
  it('Solana address matches known vector', () => {
    expect(deriveAccount(seed, 'solana', 'mainnet', 0).address).toBe('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk')
  })
  it('BIP39 passphrase opens different accounts', () => {
    const other = seedFrom(M, 'TREZOR')
    expect(deriveAccount(other, 'evm', 'mainnet', 0).address).not.toBe(deriveAccount(seed, 'evm', 'mainnet', 0).address)
  })
})

describe('amounts', () => {
  it('parses and formats exactly', () => {
    expect(parseUnits('1.5', 18)).toBe(1500000000000000000n)
    expect(formatUnits(1500000000000000000n, 18)).toBe('1.5')
    expect(() => parseUnits('0.123456789', 8)).toThrow()
    expect(() => parseUnits('abc', 8)).toThrow()
  })
})

describe('vault', () => {
  it('round-trips, rejects wrong password and tampering', () => {
    const f = encryptVault({ a: 1 }, 'pw', fast)
    expect(decryptVault(f, 'pw')).toEqual({ a: 1 })
    expect(() => decryptVault(f, 'nope')).toThrow()
    expect(() => decryptVault({ ...f, kdf: { ...f.kdf, N: 2 ** 11 } }, 'pw')).toThrow()
    expect(() => decryptVault({ ...f, ct: f.ct.slice(0, -2) + '00' }, 'pw')).toThrow()
  })
})
