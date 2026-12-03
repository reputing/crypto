import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'
import { DuressService } from '../src/main/duress'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const KDF = { N: 2 ** 10, r: 8, p: 1 }
const mk = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-du-')); const realDir = path.join(base, 'slint-wallet')
  const svc = new WalletService(path.join(realDir, 'vault'), KDF); svc.finishImport(M, '', 'real password 1'); return { base, realDir, svc, d: new DuressService(svc, realDir, KDF) }
}
describe('duress wallet', () => {
  it('creates a separate decoy that opens only with the duress password and shares nothing with the real wallet', () => {
    const { realDir, svc, d } = mk(); expect(d.get().enabled).toBe(false); expect(d.opens('anything at all')).toBe(false)
    expect(d.enable('real password 1', 'duress password 2').enabled).toBe(true)
    expect(d.opens('duress password 2')).toBe(true); expect(d.opens('real password 1')).toBe(false); expect(d.opens('nope nope nope')).toBe(false)
    const decoy = new WalletService(path.join(DuressService.decoyDir(realDir), 'vault'), KDF); decoy.unlock('duress password 2')
    const real = svc.accounts().map(a => a.address); expect(decoy.accounts().some(a => real.includes(a.address))).toBe(false)
    expect(() => decoy.unlock('real password 1')).toThrow(/Wrong password/)
  })
  it('needs the real password, a different long duress password, and only one decoy at a time', () => {
    const { d } = mk()
    expect(() => d.enable('wrong password!!', 'duress password 2')).toThrow(/Wrong password/); expect(() => d.enable('real password 1', 'short')).toThrow(/at least 10/); expect(() => d.enable('real password 1', 'real password 1')).toThrow(/different/)
    d.enable('real password 1', 'duress password 2'); expect(() => d.enable('real password 1', 'another duress pw')).toThrow(/already exists/)
  })
  it('turns off with the real password and removes only the decoy folder; the decoy itself cannot manage it', () => {
    const { realDir, d } = mk(); d.enable('real password 1', 'duress password 2')
    expect(() => d.disable('wrong password!!')).toThrow(/Wrong password/); expect(fs.existsSync(DuressService.decoyDir(realDir))).toBe(true)
    expect(d.disable('real password 1').enabled).toBe(false); expect(fs.existsSync(DuressService.decoyDir(realDir))).toBe(false); expect(fs.existsSync(path.join(realDir, 'vault', 'vault.json'))).toBe(true)
    const inside = new DuressService(new WalletService(path.join(realDir, 'vault'), KDF), realDir, KDF, true); expect(inside.enabled()).toBe(false); expect(() => inside.enable('x', 'y')).toThrow(/Not available/)
  })
})
