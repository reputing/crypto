/** Exact integer amount handling. Floating point never touches signed values. */
export class AmountError extends Error {}

export function parseUnits(input: string, decimals: number): bigint {
  const s = input.trim()
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') throw new AmountError('Enter a valid amount')
  const [whole, frac = ''] = s.split('.')
  if (frac.length > decimals) throw new AmountError(`At most ${decimals} decimal places`)
  const v = BigInt((whole || '0') + frac.padEnd(decimals, '0'))
  return v
}

/** Plain decimal text with no grouping, safe to feed back into parseUnits. */
export function formatPlain(value: bigint, decimals: number): string {
  const neg = value < 0n; const abs = neg ? -value : value; const base = 10n ** BigInt(decimals)
  const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${abs / base}${frac ? '.' + frac : ''}`
}

export function formatUnits(value: bigint, decimals: number, maxFrac = decimals): string {
  const neg = value < 0n
  const abs = neg ? -value : value
  const base = 10n ** BigInt(decimals)
  const whole = abs / base
  let frac = (abs % base).toString().padStart(decimals, '0')
  frac = frac.slice(0, maxFrac).replace(/0+$/, '')
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg ? '-' : ''}${w}${frac ? '.' + frac : ''}`
}
