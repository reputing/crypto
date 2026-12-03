import { describe, expect, it } from 'vitest'
import { Address } from '@ton/core'
import { deriveAccount, seedFrom } from '../src/core/wallet'
const seed = seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
describe('litecoin + ton derivation', () => {
  it('Litecoin BIP84 native SegWit (ltc1…), testnet tltc1…', () => {
    const a = deriveAccount(seed, 'litecoin', 'mainnet', 0), t = deriveAccount(seed, 'litecoin', 'testnet', 0)
    expect(a.address).toMatch(/^ltc1q[0-9a-z]{38}$/); expect(a.path).toBe("m/84'/2'/0'/0/0"); expect(t.address).toMatch(/^tltc1q/)
    // known public vector: BIP84 'abandon…about' at m/84'/2'/0'/0/0
    expect(a.address).toBe('ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh')
  })
  it('TON: both wallet versions parse as valid addresses; testnet flag changes the prefix; stable across calls', () => {
    const v4 = deriveAccount(seed, 'ton', 'mainnet', 0, 'v4r2'), v5 = deriveAccount(seed, 'ton', 'mainnet', 0, 'v5r1'), tt = deriveAccount(seed, 'ton', 'testnet', 0, 'v4r2')
    for (const a of [v4, v5, tt]) expect(() => Address.parseFriendly(a.address)).not.toThrow()
    expect(v4.address).toMatch(/^UQ/); expect(v5.address).toMatch(/^UQ/); expect(v4.address).not.toBe(v5.address); expect(tt.address).toMatch(/^0Q/)
    expect(Address.parseFriendly(v4.address).isBounceable).toBe(false); expect(deriveAccount(seed, 'ton', 'mainnet', 0, 'v4r2').address).toBe(v4.address)
    expect(v4.path).toBe("m/44'/607'/0'")
  })
})
