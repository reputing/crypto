import type { Currency } from './types'

/** Truncating fixed-precision formatter for integer base units (never rounds up, never uses floats). */
export function fmtUnits(base: string | bigint, decimals: number, dp: number, group = true): string {
  const v = typeof base === 'bigint' ? base : BigInt(base)
  const neg = v < 0n; const a = neg ? -v : v
  const scale = 10n ** BigInt(decimals)
  const whole = a / scale
  let frac = (a % scale).toString().padStart(decimals, '0')
  frac = frac.slice(0, dp).padEnd(dp, '0')
  if (a > 0n && whole === 0n && /^0*$/.test(frac) && dp > 0) return `${neg ? '-' : ''}<0.${'0'.repeat(dp - 1)}1`
  const w = group ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole.toString()
  return `${neg ? '-' : ''}${w}${dp > 0 ? '.' + frac : ''}`
}
export const fmtFiat = (n: number, cur: Currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
export function fmtCompact(n: number, cur: Currency = 'USD'): string {
  const sym = cur === 'USD' ? '$' : cur === 'EUR' ? '€' : '£'
  const a = Math.abs(n)
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(2) : a.toFixed(a === 0 ? 0 : 4)
  return `${n < 0 ? '-' : ''}${sym}${s}`
}
export const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`
