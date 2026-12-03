import type { HistoryPoint } from './types'

/**
 * Drops impossible one-off jumps from a value history (a bad price tick or a half-loaded read once recorded a $60M
 * balance for a $0.44 wallet and flattened the whole chart). A point is removed when it is wildly off the median of its
 * neighbours; a real change (a deposit, a withdrawal) persists across many points, so the median follows it and it is kept.
 */
export function cleanSeries(pts: HistoryPoint[], factor = 8, radius = 3): HistoryPoint[] {
  if (pts.length < 4) return pts
  const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2 }
  // A point is a spike only if it is far off BOTH sides. On one side of a genuine step it still agrees with its own neighbours.
  // Around an empty wallet (median 0) a ratio means nothing, so anything of $1000+ standing alone between zeros is the glitch.
  const off = (v: number, side: number[]) => side.length >= 1 && (med(side) > 0 ? v > med(side) * factor || v < med(side) / factor : v >= 1000)
  return pts.filter((p, i) => {
    const left = pts.slice(Math.max(0, i - radius), i).map(x => x.v), right = pts.slice(i + 1, i + 1 + radius).map(x => x.v)
    if (!left.length || !right.length) return !off(p.v, left.length ? left : right) || !left.length // first point: kept; last point: judged against its past only
    return !(off(p.v, left) && off(p.v, right))
  })
}
