import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'
import { QuickUnlock, type QuickPorts } from '../src/main/quick'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const mk = (over: Partial<QuickPorts> = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-q-')); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const ports: QuickPorts = { available: () => true, encrypt: s => Buffer.from(`enc:${s}`), decrypt: b => b.toString().replace(/^enc:/, ''), biometric: null, ...over }
  return { svc, q: new QuickUnlock(path.join(dir, 'quick'), svc, ports), dir }
}
describe('quick unlock', () => {
  it('needs the password to turn on, unlocks without typing it, and stores nothing readable', () => {
    const { svc, q, dir } = mk(); expect(() => q.enable('wrong password!!')).toThrow(/Wrong password/); expect(q.status().enabled).toBe(false)
    q.enable('password number 1'); expect(q.status().enabled).toBe(true); svc.lock()
    return q.unlock().then(a => { expect(a.length).toBeGreaterThan(0); expect(fs.readFileSync(path.join(dir, 'quick', 'quick.bin'), 'utf8')).toBe('enc:password number 1') })
  })
  it('asks the system biometric first and refuses when it fails', async () => {
    let asked = 0; const ok = mk({ biometric: async () => { asked++ } }); ok.q.enable('password number 1'); ok.svc.lock(); await ok.q.unlock(); expect(asked).toBe(1)
    const no = mk({ biometric: async () => { throw new Error('cancelled') } }); no.q.enable('password number 1'); no.svc.lock(); await expect(no.q.unlock()).rejects.toThrow(/confirm it is you/); expect(no.q.status().enabled).toBe(true)
  })
  it('wipes itself when revoked, when the stored secret cannot be read, or when the password changed; and is unavailable without a keychain', async () => {
    const a = mk(); a.q.enable('password number 1'); a.q.revoke(); expect(a.q.status().enabled).toBe(false); await expect(a.q.unlock()).rejects.toThrow(/not set up/)
    const b = mk({ decrypt: () => { throw new Error('bad key') } }); b.q.enable('password number 1'); b.svc.lock(); await expect(b.q.unlock()).rejects.toThrow(/system key changed/); expect(b.q.status().enabled).toBe(false)
    const c = mk(); c.q.enable('password number 1'); c.svc.changePassword('password number 1', 'new password 22222'); c.svc.lock(); await expect(c.q.unlock()).rejects.toThrow(/password changed/); expect(c.q.status().enabled).toBe(false)
    expect(() => mk({ available: () => false }).q.enable('password number 1')).toThrow(/no system keychain/)
  })
})
