import { describe, expect, it } from 'vitest'
import { bitrefillUrl, SHOP_COUNTRIES, SHOP_HOST, SHOP_SECTIONS } from '../src/core/shop'

describe('shop links', () => {
  it('builds plain and referral links on bitrefill.com only', () => {
    expect(bitrefillUrl('home', 'gb', '')).toBe('https://www.bitrefill.com/gb/en/')
    expect(bitrefillUrl('gift-cards', 'us', 'abc_123')).toBe('https://www.bitrefill.com/us/en/gift-cards/?ref=abc_123')
    for (const s of SHOP_SECTIONS) for (const c of Object.keys(SHOP_COUNTRIES)) expect(new URL(bitrefillUrl(s, c, 'x1')).host).toBe(SHOP_HOST)
  })
  it('refuses anything that could point elsewhere or smuggle parameters', () => {
    expect(() => bitrefillUrl('home', 'gb/../../evil', '')).toThrow(); expect(() => bitrefillUrl('home', 'xx', '')).toThrow()
    expect(() => bitrefillUrl('home', 'gb', 'a&redirect=https://evil.example')).toThrow(/referral/); expect(() => bitrefillUrl('nope' as never, 'gb', '')).toThrow()
  })
})
