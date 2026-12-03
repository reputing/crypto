import { describe, expect, it } from 'vitest'
import { checkHandle, cleanProfile, identityKey, identityPub, signRequest, verifyRequest } from '../src/core/handles'
import { seedFrom } from '../src/core/wallet'

const key = identityKey(seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'))
describe('handles', () => {
  it('validates names', () => {
    expect(checkHandle('@Kuro_77')).toBe('kuro_77')
    for (const bad of ['ab', '1abc', 'has space', 'UPPER-dash', 'a'.repeat(21), 'admin', '@slint']) expect(() => checkHandle(bad), bad).toThrow()
  })
  it('derives a stable identity from the phrase that differs from any wallet key', () => {
    expect(identityPub(key)).toBe(identityPub(identityKey(seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'))))
    expect(identityPub(key)).not.toBe(identityPub(identityKey(seedFrom('legal winner thank year wave sausage worth useful legal winner thank yellow'))))
  })
  it('signs and verifies; any change, replay window or wrong key fails', () => {
    const r = signRequest(key, 'claim', 'kuro', { display: 'Kuro' }, 1_000_000, 'ab'.repeat(12)); expect(verifyRequest(r, 1_000_000)).toBeNull()
    expect(verifyRequest({ ...r, handle: 'other' }, 1_000_000)).toMatch(/signature/); expect(verifyRequest({ ...r, payload: { display: 'Evil' } }, 1_000_000)).toMatch(/signature/); expect(verifyRequest({ ...r, op: 'release' }, 1_000_000)).toMatch(/signature/)
    expect(verifyRequest(r, 1_000_000 + 6 * 60_000)).toMatch(/too old/); expect(verifyRequest({ ...r, pubkey: identityPub(identityKey(new Uint8Array(32).fill(7))) }, 1_000_000)).toMatch(/signature/); expect(verifyRequest({ ...r, sig: 'zz' }, 1_000_000)).toMatch(/malformed/)
  })
  it('cleans profile text and keeps only sensible public addresses', () => {
    const p = cleanProfile({ display: '  Kuro\u0000  ', bio: 'x'.repeat(400), addresses: [{ family: 'evm', address: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', label: 'tips' }, { family: 'evm', address: 'short' }, { family: 'doge' as never, address: 'D'.repeat(30) }] })
    expect(p.display).toBe('Kuro'); expect(p.bio.length).toBe(160); expect(p.addresses).toHaveLength(1)
  })
})
