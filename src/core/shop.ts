/**
 * Bitrefill links. The renderer never supplies a URL: it asks for a section and a country, and the privileged process
 * builds the address here from fixed parts, so the shop can only ever open bitrefill.com pages with our referral code.
 */
export const SHOP_SECTIONS = ['home', 'gift-cards', 'esims', 'refill'] as const
export type ShopSection = (typeof SHOP_SECTIONS)[number]
/** Bitrefill country sites (ISO 3166-1 alpha-2, lowercase). */
export const SHOP_COUNTRIES: Record<string, string> = { gb: 'United Kingdom', us: 'United States', ca: 'Canada', au: 'Australia', de: 'Germany', fr: 'France', es: 'Spain', it: 'Italy', nl: 'Netherlands', pt: 'Portugal', br: 'Brazil', mx: 'Mexico', tr: 'Turkey', pl: 'Poland', se: 'Sweden', ie: 'Ireland', in: 'India', ng: 'Nigeria', za: 'South Africa', ae: 'United Arab Emirates', ph: 'Philippines', th: 'Thailand', id: 'Indonesia' }
export const SHOP_HOST = 'www.bitrefill.com'
const PATH: Record<ShopSection, string> = { home: '', 'gift-cards': 'gift-cards/', esims: 'esims/', refill: 'refill/' }

export function bitrefillUrl(section: ShopSection, country: string, ref: string): string {
  if (!SHOP_SECTIONS.includes(section)) throw new Error('Unknown shop section')
  if (!(country in SHOP_COUNTRIES)) throw new Error('Unknown country')
  const u = new URL(`https://${SHOP_HOST}/${country}/en/${PATH[section]}`)
  if (ref) { if (!/^[A-Za-z0-9_-]{2,40}$/.test(ref)) throw new Error('Invalid referral code'); u.searchParams.set('ref', ref) }
  return u.toString()
}

/** Navigation policy for the embedded shop window: https pages on bitrefill.com and its subdomains only. Everything else is refused, never opened. */
export function allowShopNav(raw: string): boolean {
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password && (u.hostname === 'bitrefill.com' || u.hostname.endsWith('.bitrefill.com')) } catch { return false }
}
