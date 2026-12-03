import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { blockscoutToken, combine, goplusEvm, goplusSolana, rugcheck, tonapi, type RiskRating } from '../src/core/providers/risk'
import { RiskService } from '../src/main/risk'
import { NET_BY_KEY } from '../src/core/networks'

describe('risk signal parsers', () => {
  it('GoPlus EVM: honeypot and heavy taxes are high; owner powers are medium; widely held is reassuring', () => {
    const hp = combine(goplusEvm({ is_honeypot: '1', sell_tax: '0.9', is_mintable: '1', holder_count: '12' }), ['GoPlus'])
    expect(hp.level).toBe('high'); expect(hp.reasons[0]).toMatch(/Honeypot/); expect(hp.reasons.join()).toMatch(/Sell tax is 90%/); expect(hp.reasons.join()).toMatch(/Very few holders \(12\)/)
    const mid = combine(goplusEvm({ is_mintable: '1', is_open_source: '1', holder_count: '50000', trust_list: '1' }), ['GoPlus']); expect(mid.level).toBe('medium'); expect(mid.good.join()).toMatch(/Widely held/)
    const ok = combine(goplusEvm({ is_honeypot: '0', buy_tax: '0', sell_tax: '0', is_mintable: '0', holder_count: '17000000', is_open_source: '1', is_in_dex: '1' }), ['GoPlus']); expect(ok.level).toBe('low'); expect(ok.reasons).toEqual([])
  })
  it('GoPlus Solana, RugCheck, TON indexer and block explorer signals', () => {
    expect(combine(goplusSolana({ mintable: { status: '1' }, freezable: { status: '1' }, balance_mutable_authority: { status: '1' }, trusted_token: 0 }), ['GoPlus']).level).toBe('high')
    expect(combine(goplusSolana({ trusted_token: 1, mintable: { status: '0' } }), ['GoPlus']).level).toBe('low')
    expect(combine(rugcheck({ risks: [{ name: 'Mutable metadata', description: 'can be changed', level: 'warn' }, { name: 'Low liquidity', level: 'danger' }] }), ['RugCheck'])).toMatchObject({ level: 'high' })
    expect(combine(rugcheck({ risks: [], score_normalised: 1 }), ['RugCheck']).level).toBe('low')
    expect(combine(tonapi({ verification: 'blacklist' }), ['TON']).level).toBe('high'); expect(combine(tonapi({ verification: 'whitelist', mintable: false }), ['TON']).level).toBe('low')
    expect(combine(tonapi({ verification: 'none', mintable: true, admin: { address: 'x' }, holders_count: 2736 }), ['TON']).level).toBe('medium')
    expect(combine(blockscoutToken({ reputation: 'scam' }), ['Explorer']).level).toBe('high'); expect(combine(blockscoutToken({ reputation: 'ok' }), ['Explorer']).level).toBe('low')
  })
  it('with no signals the honest answer is "unknown", and the worst signal always wins', () => {
    expect(combine([], ['GoPlus']).level).toBe('unknown')
    expect(combine([{ level: 'low', text: 'good' }, { level: 'medium', text: 'meh' }, { level: 'high', text: 'bad' }], ['x']).level).toBe('high')
  })
})

describe('RiskService: optional, off by default, cached, never needed', () => {
  const mk = (rate: any) => new RiskService(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-risk-')), rate)
  const rating = (level: RiskRating['level']): RiskRating => ({ level, reasons: [], good: [], sources: ['x'], checkedAt: Date.now() })
  it('does nothing and makes no request while the setting is off (the default)', async () => {
    let calls = 0; const s = mk(async () => { calls++; return rating('low') })
    expect(s.get().riskScan).toBe(false); expect(await s.rateOne('ethereum', '0xabc')).toBeNull(); expect(await s.rateMany([{ net: 'ethereum', address: '0xabc' }])).toBeNull(); expect(calls).toBe(0)
  })
  it('when on, rates once per day per token (cached), and the setting persists', async () => {
    let calls = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-risk-')); const s = new RiskService(dir, async () => { calls++; return rating('medium') })
    s.set({ riskScan: true }); await s.rateOne('base', '0xAbC'); await s.rateOne('base', '0xabc'); expect(calls).toBe(1)
    expect(new RiskService(dir).get().riskScan).toBe(true)
    s.set({ riskScan: false }); expect(await s.rateOne('base', '0xabc')).toBeNull()
  })
  it('unknown results are re-checked sooner, unknown networks are ignored', async () => {
    let t = 1_000_000, calls = 0; const s = new RiskService(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-risk-')), async () => { calls++; return { ...rating('unknown'), checkedAt: t } }, () => t)
    s.set({ riskScan: true }); await s.rateOne('base', '0x1'); t += 2 * 3_600_000; await s.rateOne('base', '0x1'); expect(calls).toBe(2); expect(await s.rateOne('nope', '0x1')).toBeNull()
  })
})
void NET_BY_KEY
