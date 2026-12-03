import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Currency, HistoryPoint } from '../../shared/types'
import { fmtFiat } from '../../shared/format'

export interface ChartProps {
  points: HistoryPoint[]; hidden: boolean; currency: Currency; style: 'smooth' | 'straight' | 'steps'; fill: boolean
  rangeDays: number; utc?: boolean; label: string
}
const M = { left: 63, right: 13, top: 7, bottom: 43 }
const SYM = { USD: '$', EUR: '€', GBP: '£' } as const
/**
 * Axis labels for one scale. Every tick uses the same number of decimals (the old formatter printed "$0.0300 ... $0"),
 * and the decimals follow the tick step, so a $0.44 wallet reads $0.40 / $0.50 instead of four-decimal noise.
 */
export function axisLabel(v: number, step: number, cur: Currency, top = Math.abs(v)): string {
  const sym = SYM[cur] ?? '$'; const a = Math.abs(v); const sign = v < 0 ? '-' : ''
  if (a === 0) return `${sym}0`
  const decFor = (s: number) => (Number.isInteger(+s.toFixed(6)) ? 0 : Math.min(6, Math.max(1, Math.ceil(-Math.log10(s % 1 ? s - Math.floor(s) : s) - 1e-9))))
  if (top >= 1000) { const [d, u] = top >= 1e6 ? [1e6, 'M'] : [1e3, 'K']; return `${sign}${sym}${(a / d).toFixed(decFor(step / d))}${u}` }
  return `${sign}${sym}${a.toFixed(step >= 1 ? decFor(step) : Math.min(6, Math.max(2, Math.ceil(-Math.log10(step) - 1e-9))))}`
}

/** Fritsch-Carlson monotone cubic: smooth without inventing peaks that are not in the data. */
function monotone(p: [number, number][]): string {
  const n = p.length
  if (n < 2) return ''
  const dx: number[] = [], m: number[] = [], t: number[] = new Array(n)
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0] || 1e-6; m[i] = (p[i + 1][1] - p[i][1]) / dx[i] }
  t[0] = m[0]; t[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i] }
  }
  let d = `M${p[0][0].toFixed(2)} ${p[0][1].toFixed(2)}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    d += `C${(p[i][0] + h).toFixed(2)} ${(p[i][1] + t[i] * h).toFixed(2)} ${(p[i + 1][0] - h).toFixed(2)} ${(p[i + 1][1] - t[i + 1] * h).toFixed(2)} ${p[i + 1][0].toFixed(2)} ${p[i + 1][1].toFixed(2)}`
  }
  return d
}
export function niceScale(min: number, max: number, intervals = 4) {
  if (!(max > min)) { const c = Math.abs(min) || 1; return { lo: min - c * 0.05, hi: max + c * 0.05, step: c * 0.05 } }
  const raw = (max - min) / intervals
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 4, 5, 10].map(k => k * pow).find(s => s >= raw) as number)
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step }
}
const DAY = 86_400_000
function tickPlan(t0: number, t1: number, w: number) {
  const days = (t1 - t0) / DAY
  if (days <= 2) { const step = Math.max(1, Math.ceil((days * 24) / Math.max(2, Math.floor(w / 70)))) * 3_600_000; return { step, fmt: 'hour' as const, start: Math.ceil(t0 / step) * step } }
  const maxLabels = Math.max(3, Math.floor(w / 76))
  const cand = [1, 2, 4, 7, 14, 30, 60, 91]
  const stepDays = cand.find(c => days / c <= maxLabels - 1) ?? 91
  return { step: stepDays * DAY, fmt: days > 200 ? 'month' as const : 'day' as const, start: t0 }
}

export function Chart(p: ChartProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 765, h: 166 })
  const [hover, setHover] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(240, e.contentRect.width), h: Math.max(110, e.contentRect.height) }))
    ro.observe(el); return () => ro.disconnect()
  }, [])
  useEffect(() => setHover(null), [p.points])
  const { w, h } = size
  const tz = p.utc ? 'UTC' : undefined
  const g = useMemo(() => {
    const pts = p.points
    if (pts.length < 2) return null
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t
    const sc = niceScale(Math.min(...pts.map(x => x.v)), Math.max(...pts.map(x => x.v)))
    // The left margin grows with the widest label so wide numbers never touch the axis or get clipped.
    const widest = Math.max(...[sc.lo, sc.hi].map(v => axisLabel(v, sc.step, p.currency, Math.max(Math.abs(sc.lo), Math.abs(sc.hi))).length))
    const px0 = Math.max(M.left, Math.ceil(widest * 7.2) + 22), px1 = w - M.right, py0 = M.top, py1 = h - M.bottom
    const X = (t: number) => px0 + ((t - t0) / (t1 - t0)) * (px1 - px0)
    const Y = (v: number) => py1 - ((v - sc.lo) / (sc.hi - sc.lo)) * (py1 - py0)
    const xy: [number, number][] = pts.map(q => [X(q.t), Y(q.v)])
    let line: string
    if (p.style === 'smooth') line = monotone(xy)
    else if (p.style === 'steps') line = xy.map((q, i) => (i === 0 ? `M${q[0]} ${q[1]}` : `H${q[0]}V${q[1]}`)).join('')
    else line = xy.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join('')
    const yTicks: number[] = []; for (let v = sc.lo; v <= sc.hi + sc.step / 2; v += sc.step) yTicks.push(v)
    const plan = tickPlan(t0, t1, px1 - px0)
    const xTicks: number[] = []; for (let t = plan.start; t <= t1 + 1; t += plan.step) xTicks.push(t)
    if (plan.fmt !== 'hour' && t1 - xTicks[xTicks.length - 1] > 0.3 * plan.step) xTicks.push(t1)
    return { t0, t1, X, Y, xy, line, yTicks, xTicks, plan, px0, px1, py0, py1, sc }
  }, [p.points, p.style, p.currency, w, h])

  if (!g) return <div ref={ref} className="chart-box" />
  const fmtX = (t: number) => {
    const d = new Date(t)
    if (g.plan.fmt === 'hour') return d.toLocaleTimeString('en-US', { hour: 'numeric', timeZone: tz })
    if (g.plan.fmt === 'month') return d.toLocaleDateString('en-US', { month: 'short', timeZone: tz })
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz })
  }
  const last = g.xy[g.xy.length - 1]
  const hv = hover !== null ? g.xy[hover] : null
  const hp = hover !== null ? p.points[hover] : null
  const area = `${g.line}L${last[0]} ${g.py1}L${g.xy[0][0]} ${g.py1}Z`
  const nearest = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect(); const x = clientX - r.left
    let best = 0, bd = Infinity; g.xy.forEach((q, i) => { const d = Math.abs(q[0] - x); if (d < bd) { bd = d; best = i } }); return best
  }
  return (
    <div ref={ref} className="chart-box" onMouseMove={e => setHover(nearest(e.clientX))} onMouseLeave={() => setHover(null)}>
      <svg width={w} height={h} role="img" aria-label={p.label} tabIndex={0}
        onKeyDown={e => { if (e.key === 'ArrowLeft') setHover(i => Math.max(0, (i ?? p.points.length) - 1)); else if (e.key === 'ArrowRight') setHover(i => Math.min(p.points.length - 1, (i ?? -1) + 1)); else if (e.key === 'Escape') setHover(null) }}
        onBlur={() => setHover(null)}>
        <defs>
          <linearGradient id="carea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--chart)" stopOpacity=".50"/><stop offset=".6" stopColor="var(--chart)" stopOpacity=".24"/><stop offset="1" stopColor="var(--chart)" stopOpacity=".12"/></linearGradient>
        </defs>
        <line className="axis" x1={g.px0} x2={g.px0} y1={g.py0} y2={g.py1}/>
        <line className="axis" x1={g.px0} x2={g.px1 + 4} y1={g.py1} y2={g.py1}/>
        {g.yTicks.map(v => (
          <text key={v} className="ytick" x={g.px0 - 14} y={g.Y(v) + 0.5} textAnchor="end" dominantBaseline="middle">{p.hidden ? '•••' : axisLabel(v, g.sc.step, p.currency, Math.max(Math.abs(g.sc.lo), Math.abs(g.sc.hi)))}</text>
        ))}
        {g.xTicks.map((t, i) => {
          const x = g.X(t); const lastTick = i === g.xTicks.length - 1 && g.xTicks.length > 2 && w - M.right - x < 20
          return <g key={t}><line className="axis" x1={x} x2={x} y1={g.py1} y2={g.py1 + 5}/><text className="xtick" x={lastTick ? w - 6 : x} y={g.py1 + 21} textAnchor={lastTick ? 'end' : 'middle'}>{fmtX(t)}</text></g>
        })}
        {p.fill && <path d={area} fill="url(#carea)"/>}
        <path className="cline" d={g.line} fill="none" stroke="var(--chart)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
        {hv ? (
          <g><line className="guide" x1={hv[0]} x2={hv[0]} y1={g.py0} y2={g.py1}/><circle cx={hv[0]} cy={hv[1]} r="4.2" className="dot"/></g>
        ) : <circle cx={last[0]} cy={last[1]} r="4.4" className="dot"/>}
      </svg>
      {hv && hp && (
        <div className="chart-tip" style={{ left: Math.min(Math.max(hv[0], 70), w - 70), top: Math.max(0, hv[1] - 44) }} role="status">
          <b>{p.hidden ? '••••••' : fmtFiat(hp.v, p.currency)}</b><span>{new Date(hp.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: p.rangeDays <= 7 ? 'numeric' : undefined, minute: p.rangeDays <= 7 ? '2-digit' : undefined, timeZone: tz })}</span>
        </div>
      )}
    </div>
  )
}
