import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import { HeldError, SendGate } from '../src/main/limits'
import { PanicService, validAccelerator, type PanicPorts } from '../src/main/panic'
import { checkRecipient, guardWarnings } from '../src/core/guard'
import { scaleEvmFees, type EvmClient } from '../src/core/chains/evm'
import { DEFAULT_SECURITY } from '../src/shared/types'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const PW = 'password number 1'
const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const NATIVE = 'sepolia:testnet:native'

const mk = (usd: number | null = 5000) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-sec-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', PW)
  const sent: string[] = []; const fees = { max: 20n * 10n ** 9n, tip: 10n ** 9n }
  const client = {
    getBalance: async () => 10n ** 18n, getTransactionCount: async () => 3, estimateFeesPerGas: async () => ({ maxFeePerGas: fees.max, maxPriorityFeePerGas: fees.tip }), estimateGas: async () => 21000n,
    readContract: async () => 5_000_000n, getChainId: async () => 11155111, getBlockNumber: async () => 1n,
    sendRawTransaction: async ({ serializedTransaction }: any) => { sent.push(serializedTransaction); return '0x' },
    getTransactionReceipt: async () => { throw new Error('none') }, getTransaction: async () => { throw new Error('none') }
  } as unknown as EvmClient
  let t = 1_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms } }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [], clock.now)
  const price = { usd }
  const held: string[] = []
  const gate = new SendGate(svc, async () => price.usd, clock.now, h => held.push(h.id))
  const send = new SendService(svc, activity, () => client, () => [], clock.now, undefined, gate)
  const acct = svc.accounts().find(a => a.family === 'evm' && a.network === 'testnet')!
  const enable = (usdLimit = 1000, delayMinutes = 30) => svc.setSecurity({ sendLimit: { enabled: true, usd: usdLimit, delayMinutes } })
  return { svc, send, activity, sent, acct, clock, price, held, enable, fees }
}
const p = (acct: { id: string }, over: object = {}) => ({ accountId: acct.id, assetId: NATIVE, to: TO, amount: '0.1', ...over })

describe('address-poisoning guard', () => {
  const real = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
  const fake = '0x5aae' + 'f'.repeat(30) + '1beaed'
  it('flags an address that imitates a trusted one, and not the trusted one itself', () => {
    const t = { own: [], contacts: [real], sent: [] }
    expect(checkRecipient(fake, t).lookalikeOf).toBe(real)
    expect(checkRecipient(real, t)).toEqual({ known: 'contact', lookalikeOf: null, firstTime: false })
    expect(checkRecipient(real.toLowerCase(), t).known).toBe('contact') // case-insensitive
    expect(guardWarnings(checkRecipient(fake, t))[0]).toMatch(/almost the same/)
  })
  it('an unrelated new address is only a first-time notice', () => {
    const g = checkRecipient('0x1111111111111111111111111111111111112222', { own: [], contacts: [real], sent: [] })
    expect(g.lookalikeOf).toBeNull(); expect(g.firstTime).toBe(true); expect(guardWarnings(g)[0]).toMatch(/First time/)
  })
  it('SendService review carries the guard: lookalike of a previous recipient, and incoming senders are not trusted', async () => {
    const m = mk(0)
    const r1 = await m.send.prepare(p(m.acct)); expect(r1.guard?.firstTime).toBe(true)
    await m.send.confirm(r1.id)
    const r2 = await m.send.prepare(p(m.acct)); expect(r2.guard?.known).toBe('sent'); expect(r2.warnings.length).toBe(0)
    const r3 = await m.send.prepare(p(m.acct, { to: fake })); expect(r3.guard?.lookalikeOf?.toLowerCase()).toBe(TO.toLowerCase())
    expect(r3.warnings.join(' ')).toMatch(/poisoning/)
  })
})

describe('gas speed', () => {
  it('scales the cap and the tip, never lets the tip pass the cap, and normal is untouched', () => {
    expect(scaleEvmFees(100n, 10n, 'normal')).toEqual({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n })
    const slow = scaleEvmFees(100n, 10n, 'slow'), fast = scaleEvmFees(100n, 10n, 'fast')
    expect(slow.maxFeePerGas).toBeLessThan(100n); expect(fast.maxFeePerGas).toBeGreaterThan(100n)
    expect(fast.maxPriorityFeePerGas).toBeGreaterThan(10n); expect(fast.maxPriorityFeePerGas).toBeLessThanOrEqual(fast.maxFeePerGas)
    expect(scaleEvmFees(100n, 500n, 'normal').maxPriorityFeePerGas).toBe(100n)
    expect(scaleEvmFees(100n, 0n, 'fast').maxPriorityFeePerGas).toBeGreaterThan(0n) // chains reporting no tip
  })
  it('reaches the reviewed transaction', async () => {
    const m = mk(0)
    const [s, n, f] = await Promise.all((['slow', 'normal', 'fast'] as const).map(speed => m.send.prepare(p(m.acct, { speed }))))
    const cap = (r: typeof s) => BigInt(r.fees[0].amountBase)
    expect(cap(s)).toBeLessThan(cap(n)); expect(cap(n)).toBeLessThan(cap(f)); expect(f.lines.find(l => l.label === 'Fee speed')?.value).toBe('fast')
  })
})

describe('spending limit with time delay', () => {
  it('is off by default and changes nothing', async () => {
    const m = mk(50_000); expect(m.svc.security()).toEqual(DEFAULT_SECURITY)
    await m.send.confirm((await m.send.prepare(p(m.acct))).id); expect(m.sent.length).toBe(1)
  })
  it('holds a big send, releases it after the delay, and the release works once', async () => {
    const m = mk(5000); m.enable(1000, 30)
    await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)
    expect(m.held.length).toBe(1); expect(m.svc.held(m.clock.now()).length).toBe(1); expect(m.sent.length).toBe(0)
    await expect(m.send.prepare(p(m.acct))).rejects.toThrow(/still on hold/)        // asking again does not restart or duplicate the hold
    expect(m.svc.held(m.clock.now()).length).toBe(1)
    m.clock.advance(29 * 60_000); await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)
    m.clock.advance(2 * 60_000)
    const r = await m.send.prepare(p(m.acct)); expect(r.released).toBe(true)
    await m.send.confirm(r.id); expect(m.sent.length).toBe(1); expect(m.svc.held(m.clock.now()).length).toBe(0)
    await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)      // a fresh send needs a fresh wait
  })
  it('a different amount or recipient is a different request', async () => {
    const m = mk(5000); m.enable()
    await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)
    await expect(m.send.prepare(p(m.acct, { amount: '0.2' }))).rejects.toBeInstanceOf(HeldError)
    expect(m.svc.held(m.clock.now()).length).toBe(2)
  })
  it('cancel removes the hold; a hold lapses a day after release', async () => {
    const m = mk(5000); m.enable(1000, 10)
    await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)
    m.svc.removeHeld(m.svc.held(m.clock.now())[0].id); expect(m.svc.held(m.clock.now()).length).toBe(0)
    await expect(m.send.prepare(p(m.acct))).rejects.toBeInstanceOf(HeldError)
    m.clock.advance(10 * 60_000 + 24 * 3600_000 + 1); expect(m.svc.held(m.clock.now()).length).toBe(0)
  })
  it('under the limit is untouched; an unpriceable send fails closed; sends to your own accounts are exempt', async () => {
    const m = mk(10); m.enable(1000)
    await m.send.confirm((await m.send.prepare(p(m.acct))).id); expect(m.sent.length).toBe(1)
    m.price.usd = null; await expect(m.send.prepare(p(m.acct, { amount: '0.3' }))).rejects.toBeInstanceOf(HeldError)
    m.price.usd = 99_999; const other = m.svc.addAccount('evm', 'testnet', 'second').find(a => a.name === 'second')!
    const own = await m.send.prepare(p(m.acct, { to: other.address })); expect(own.guard?.known).toBe('own'); expect(own.released).toBeUndefined()
  })
  it('lowering the protection needs the password; strengthening does not; values are bounded', () => {
    const m = mk(); m.enable(1000, 30)
    expect(() => m.svc.setSecurity({ sendLimit: { enabled: false, usd: 1000, delayMinutes: 30 } })).toThrow(/password/)
    expect(() => m.svc.setSecurity({ sendLimit: { enabled: true, usd: 5000, delayMinutes: 30 } }, 'wrong password!')).toThrow()
    expect(() => m.svc.setSecurity({ sendLimit: { enabled: true, usd: 500, delayMinutes: 60 } })).not.toThrow()
    expect(m.svc.setSecurity({ sendLimit: { enabled: false, usd: 500, delayMinutes: 60 } }, PW).sendLimit.enabled).toBe(false)
    expect(() => m.svc.setSecurity({ sendLimit: { enabled: true, usd: 0, delayMinutes: 30 } })).toThrow(/limit/)
    expect(() => m.svc.setSecurity({ sendLimit: { enabled: true, usd: 10, delayMinutes: 0 } })).toThrow(/delay/)
  })
  it('settings and holds survive a lock and unlock (they live in the vault)', () => {
    const m = mk(5000); m.enable(777, 45); m.svc.addHeld({ id: 'h1', createdAt: 1, releaseAt: 2, expiresAt: 9e15, accountId: 'a', assetId: 'b', to: 'c', amount: '1', label: 'x', usd: 5 })
    m.svc.lock(); m.svc.unlock(PW)
    expect(m.svc.security().sendLimit).toEqual({ enabled: true, usd: 777, delayMinutes: 45 }); expect(m.svc.held(m.clock.now()).map(h => h.id)).toEqual(['h1'])
  })
})

describe('panic lock', () => {
  const ports = () => { const log: string[] = []; const regs = new Map<string, () => void>(); let taken = new Set<string>()
    const pp: PanicPorts = { lock: () => log.push('lock'), clearClipboard: () => log.push('clip'), hide: () => log.push('hide'),
      register: (a, cb) => { if (taken.has(a)) return false; regs.set(a, cb); return true }, unregister: a => { regs.delete(a) } }
    return { pp, log, regs, take: (a: string) => taken.add(a) } }
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slint-panic-'))
  it('the hotkey locks, clears the clipboard and hides, even if a step throws', () => {
    const x = ports(); x.pp.clearClipboard = () => { throw new Error('clipboard busy') }; const s = new PanicService(dir(), x.pp)
    expect(s.start()).toBe(true); expect(s.accelerator).toBe('CommandOrControl+Alt+L')
    x.regs.get('CommandOrControl+Alt+L')!(); expect(x.log).toEqual(['lock', 'hide'])
  })
  it('validates accelerators, keeps the old key when the OS refuses a new one, and remembers the choice', () => {
    expect(['Ctrl+Alt+L', 'CommandOrControl+Shift+F12', 'Alt+Space'].every(validAccelerator)).toBe(true)
    expect(['L', 'Shift+L', 'Ctrl+', 'Ctrl+Alt+Shift+Super+L', 'Ctrl+Alt+nonsense'].some(validAccelerator)).toBe(false)
    const x = ports(); const d = dir(); const s = new PanicService(d, x.pp); s.start()
    x.take('Ctrl+Alt+K'); expect(() => s.setKey('Ctrl+Alt+K')).toThrow(/already uses/); expect(s.accelerator).toBe('CommandOrControl+Alt+L'); expect(x.regs.has('CommandOrControl+Alt+L')).toBe(true)
    expect(() => s.setKey('Q')).toThrow(/modifier/)
    s.setKey('Ctrl+Alt+J'); expect(x.regs.has('CommandOrControl+Alt+L')).toBe(false)
    const again = new PanicService(d, ports().pp); again.start(); expect(again.accelerator).toBe('Ctrl+Alt+J')
  })
})
