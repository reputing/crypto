import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'
import { deriveAccount, derivePrivateKey, seedFrom } from '../src/core/wallet'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const M2 = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const mk = () => { const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-mw-')), 'v'); const svc = new WalletService(dir, { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1'); return { dir, svc } }

describe('extra wallets with their own recovery phrase', () => {
  it('imports a second phrase, derives its own addresses and signs with its own keys', () => {
    const { svc } = mk(); const r = svc.importWallet('Savings', M2)
    const main = svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet' && !a.walletId)!, extra = svc.accounts().find(a => a.walletId === r.id && a.family === 'evm' && a.network === 'mainnet')!
    expect(extra.address).not.toBe(main.address); expect(extra.address).toBe(deriveAccount(seedFrom(M2, ''), 'evm', 'mainnet', 0, 'v4r2').address)
    expect(Buffer.from(svc._privateKey(extra.id)).equals(Buffer.from(derivePrivateKey(seedFrom(M2, ''), 'evm', 'mainnet', 0)))).toBe(true)
    expect(Buffer.from(svc._seed(extra.id)).equals(Buffer.from(seedFrom(M2, '')))).toBe(true); expect(Buffer.from(svc._seed(main.id)).equals(Buffer.from(seedFrom(M, '')))).toBe(true)
    expect(svc.wallets().map(w => [w.name, w.accounts])).toEqual([['Main vault', 5], ['Savings', 5]])
  })
  it('adds accounts inside the right wallet, survives lock and unlock, and keeps wallets apart', () => {
    const { svc } = mk(); const id = svc.importWallet('Savings', M2).id
    svc.addAccount('evm', 'mainnet', 'Savings 2', 'v4r2', id); svc.addAccount('evm', 'mainnet', 'Main 2')
    const a = svc.accounts(); const s2 = a.find(x => x.name === 'Savings 2')!, m2 = a.find(x => x.name === 'Main 2')!
    expect([s2.index, s2.walletId]).toEqual([1, id]); expect([m2.index, m2.walletId]).toEqual([1, undefined]); expect(s2.address).not.toBe(m2.address)
    svc.lock(); svc.unlock('password number 1'); expect(svc.accounts().length).toBe(a.length); expect(Buffer.from(svc._privateKey(s2.id)).equals(Buffer.from(derivePrivateKey(seedFrom(M2, ''), 'evm', 'mainnet', 1)))).toBe(true)
  })
  it('creates a wallet only after the backup words are confirmed, and refuses a phrase it already has', () => {
    const { svc } = mk(); const { mnemonic } = svc.beginWallet(12); const w = mnemonic.split(' ')
    expect(() => svc.finishWallet('New', { 0: 'wrong', 1: w[1], 2: w[2] })).toThrow(/does not match/)
    expect(() => svc.finishWallet('New', { 0: w[0], 1: w[1] })).toThrow(/at least three/)
    expect(svc.finishWallet('New', { 0: w[0], 1: w[1], 2: w[2] }).wallets.length).toBe(2)
    expect(() => svc.importWallet('Dup', M)).toThrow(/already in Slint/); expect(() => svc.importWallet('Dup2', mnemonic)).toThrow(/already in Slint/); expect(() => svc.importWallet('Bad', 'not a phrase')).toThrow(/Invalid/)
  })
  it('reveals a wallet phrase only with the password, and removes a wallet with its accounts and plans', () => {
    const { svc } = mk(); const id = svc.importWallet('Savings', M2).id
    expect(svc.reveal('password number 1', id).mnemonic).toBe(M2); expect(() => svc.reveal('wrong password!!', id)).toThrow()
    expect(() => svc.removeWallet(id, 'wrong password!!')).toThrow()
    const r = svc.removeWallet(id, 'password number 1'); expect(r.wallets.length).toBe(1); expect(r.accounts.some(a => a.walletId)).toBe(false); svc.lock(); svc.unlock('password number 1'); expect(svc.wallets().length).toBe(1)
  })
})
