import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const fast = { N: 2 ** 10, r: 8, p: 1 }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slint-'))

describe('WalletService', () => {
  it('import, lock, unlock, restore on a fresh install gives same accounts', () => {
    const a = new WalletService(tmp(), fast)
    const before = a.finishImport(M, '', 'correct horse battery')
    expect(before.find(x => x.family === 'evm' && x.network === 'mainnet')!.address).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94')
    a.lock()
    expect(() => a.accounts()).toThrow('LOCKED')
    expect(() => a.unlock('wrong password!!')).toThrow('Wrong password')
    expect(a.unlock('correct horse battery').length).toBe(before.length)
    const b = new WalletService(tmp(), fast) // fresh installation
    const after = b.finishImport(M, '', 'another password 1')
    expect(after.map(x => x.address)).toEqual(before.map(x => x.address))
  })
  it('create requires confirming backup words; reveal needs fresh password', () => {
    const s = new WalletService(tmp(), fast)
    const { mnemonic } = s.beginCreate()
    const w = mnemonic.split(' ')
    expect(() => s.finishCreate('longenoughpw1', { 0: 'x', 3: w[3], 7: w[7] })).toThrow()
    s.finishCreate('longenoughpw1', { 0: w[0], 3: w[3], 7: w[7] })
    expect(() => s.reveal('bad')).toThrow()
    expect(s.reveal('longenoughpw1').mnemonic).toBe(mnemonic)
  })
  it('never overwrites an existing vault silently and survives damaged main file via backup', () => {
    const d = tmp(); const s = new WalletService(d, fast)
    s.finishImport(M, '', 'password number 1')
    s.changePassword('password number 1', 'password number 2') // creates .bak
    fs.writeFileSync(path.join(d, 'vault.json'), '{corrupt')
    s.lock()
    expect(s.unlock('password number 1').length).toBeGreaterThan(0) // from backup (old password)
    const s2 = new WalletService(d, fast)
    s2.finishImport(M, '', 'password number 3')
    expect(fs.readdirSync(d).some(f => f.includes('.replaced-'))).toBe(true)
  })
  it('idle lock fires', async () => {
    const s = new WalletService(tmp(), fast)
    s.finishImport(M, '', 'password number 1')
    ;(s as any).idleMs = 20
    ;(s as any).touch()
    await new Promise(r => setTimeout(r, 60))
    expect(s.status().unlocked).toBe(false)
  })
})
