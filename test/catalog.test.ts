import { describe, expect, it } from 'vitest'
import { catalog } from '../src/renderer/coins'
import { VERIFIED } from '../src/core/tokens'
import { NETS } from '../src/core/networks'

describe('default coin catalogue', () => {
  it('offers 50+ distinct coins on mainnet, each with at least one network', () => {
    const c = catalog('mainnet'); expect(c.length).toBeGreaterThanOrEqual(50)
    expect(new Set(c.map(x => x.symbol)).size).toBe(c.length)
    for (const x of c) expect(x.members.length).toBeGreaterThan(0)
    for (const s of ['BTC', 'ETH', 'SOL', 'TON', 'LTC', 'USDC', 'USDT', 'LINK', 'UNI', 'AAVE', 'BNB', 'AVAX', 'POL']) expect(c.some(x => x.symbol === s), s).toBe(true)
  })
  it('pegged coins are labelled as pegs; real coins are not', () => {
    const c = catalog('mainnet'); for (const s of ['XRP', 'ADA', 'DOGE', 'DOT', 'TRX', 'ATOM', 'FIL']) expect(c.find(x => x.symbol === s)?.peg, s).toBe(true)
    for (const s of ['BTC', 'ETH', 'USDC', 'BNB', 'POL']) expect(c.find(x => x.symbol === s)?.peg, s).toBe(false)
  })
  it('test networks have their own, smaller list', () => { const t = catalog('testnet'); expect(t.length).toBeGreaterThan(3); expect(t.length).toBeLessThan(catalog('mainnet').length) })
  it('registry hygiene: no duplicate (network, address), every EVM address is well formed, every token is on a known network', () => {
    const seen = new Set<string>()
    for (const t of VERIFIED) { const k = `${t.net}:${t.address.toLowerCase()}`; expect(seen.has(k), k).toBe(false); seen.add(k); expect(NETS.some(n => n.key === t.net)).toBe(true) }
    for (const t of VERIFIED.filter(t => NETS.find(n => n.key === t.net)?.family === 'evm')) expect(t.address, t.symbol).toMatch(/^0x[0-9a-fA-F]{40}$/)
  })
})

import { cleanSeries } from '../src/shared/series'
import { axisLabel } from '../src/renderer/components/Chart'
describe('chart sanity', () => {
  const series = (vs: number[]) => vs.map((v, i) => ({ t: i * 1000, v }))
  it('drops a one-off $60M spike on a $0.44 wallet but keeps a real, lasting change', () => {
    const bad = cleanSeries(series([0.43, 0.44, 0.44, 60_000_000, 0.45, 0.44, 0.44])); expect(bad.map(p => p.v)).not.toContain(60_000_000); expect(bad.length).toBe(6)
    const real = series([0.4, 0.4, 0.41, 500, 505, 498, 502, 500]); expect(cleanSeries(real).length).toBe(real.length)
    const funded = series([0, 0, 0, 12, 12.5, 12.4]); expect(cleanSeries(funded).length).toBe(funded.length)
    const flat = cleanSeries(series([0, 0, 0, 55_000_000, 0, 0, 0.44])); expect(flat.map(p => p.v)).not.toContain(55_000_000); expect(flat.length).toBe(6) // the real screenshot: zeros, one $55M tick, then $0.44
    expect(cleanSeries(series([1, 2])).length).toBe(2)
  })
  it('axis labels share one unit and precision per scale', () => {
    const lab = (vs: number[], step: number) => { const top = Math.max(...vs.map(Math.abs)); return vs.map(v => axisLabel(v, step, 'USD', top)) }
    expect(lab([0, 0.01, 0.02, 0.03], 0.01)).toEqual(['$0', '$0.01', '$0.02', '$0.03'])
    expect(lab([0, 20e6, 40e6, 60e6], 20e6)).toEqual(['$0', '$20M', '$40M', '$60M'])
    expect(lab([12000, 12400, 12800], 400)).toEqual(['$12.0K', '$12.4K', '$12.8K'])
    expect(lab([0, 2.5, 5], 2.5)).toEqual(['$0', '$2.5', '$5.0'])
    expect(axisLabel(7240, 2500, 'EUR', 7500)).toBe('€7.2K')
  })
})
