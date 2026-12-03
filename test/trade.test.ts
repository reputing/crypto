import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { WalletService } from '../src/main/service'
import { TradeService, type TradePorts } from '../src/main/trades'
import { decodeRequest, encodeRequest, evaluate, validateBody, type TradeBody } from '../src/core/trade'
import { deriveAccount, derivePrivateKey, seedFrom, tonKeyPair } from '../src/core/wallet'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const seed = seedFrom(M)
const SELLER_ITEM = deriveAccount(seed, 'ton', 'mainnet', 10).address
const BUYER_TON = deriveAccount(seed, 'ton', 'mainnet', 7).address, PAY_TON = deriveAccount(seed, 'ton', 'mainnet', 8).address, SELLER_PAY = deriveAccount(seed, 'ton', 'mainnet', 9).address
const EVM_OTHER = deriveAccount(seed, 'evm', 'mainnet', 4).address

function svc() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-trade-')); const s = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); s.finishImport(M, '', 'password number 1'); return { s, dir } }
const state = { owner: null as string | null, pay: null as any }
const ports: TradePorts = {
  itemOwner: async () => state.owner, payment: async () => state.pay,
  tonPublicKey: async () => bytesToHex(tonKeyPair(derivePrivateKey(seed, 'ton', 'mainnet', 0)).publicKey)
}
const price = { network: 'ton', asset: 'native', symbol: 'TON', decimals: 9, amountBase: '5000000000' }

describe('trade request format', () => {
  const base: TradeBody = { v: 1, id: 'x', createdAt: 1, item: { kind: 'ton-username', ref: 'somename', label: '@somename' }, price, seller: { itemWallet: SELLER_ITEM, payTo: SELLER_PAY } }
  it('round-trips and rejects junk, bad usernames, zero price and wrong-family addresses', () => {
    expect(decodeRequest(encodeRequest(base)).body).toEqual(base)
    expect(() => decodeRequest('hello')).toThrow(/not a Slint trade code/); expect(() => decodeRequest('slinttrade1.AAAA')).toThrow(/damaged|not a Slint/)
    expect(() => validateBody({ ...base, item: { ...base.item, ref: 'ab' } })).toThrow(/username/)
    expect(() => validateBody({ ...base, price: { ...price, amountBase: '0' } })).toThrow(/greater than zero/)
    expect(() => validateBody({ ...base, seller: { itemWallet: EVM_OTHER, payTo: SELLER_PAY } })).toThrow(/seller wallet/)
    expect(() => validateBody({ ...base, item: { kind: 'evm-nft', ref: EVM_OTHER, label: 'x' } })).toThrow(/token ID/)
  })
  it('verdicts: waiting, item moved, paid, completed, and a loud warning when a third party holds the item', () => {
    const buyer = { receiveWallet: BUYER_TON, payFrom: PAY_TON }; const ok = { ok: true }
    expect(evaluate(base, { buyer }, { owner: base.seller.itemWallet, payment: null }).stage).toBe('waiting')
    expect(evaluate(base, { buyer }, { owner: BUYER_TON, payment: null }).stage).toBe('item-moved')
    expect(evaluate(base, { buyer }, { owner: base.seller.itemWallet, payment: ok }).stage).toBe('paid')
    expect(evaluate(base, { buyer }, { owner: BUYER_TON, payment: ok }).stage).toBe('completed')
    const w = evaluate(base, { buyer }, { owner: SELLER_PAY, payment: null }); expect(w.stage).toBe('warning'); expect(w.lines.join()).toMatch(/WARNING/)
    expect(evaluate(base, { buyer }, { owner: BUYER_TON, payment: { ok: false, reason: 'amount too low' } }).stage).toBe('item-moved')
  })
})

describe('trade service', () => {
  it('a seller request signed by the holding wallet verifies for the buyer; tampering breaks it (TON)', async () => {
    const a = svc(), b = svc(); const seller = new TradeService(a.s, a.dir, ports), buyer = new TradeService(b.s, b.dir, ports)
    const itemWallet = deriveAccount(seed, 'ton', 'mainnet', 0).address
    const t = await seller.create({ item: { kind: 'ton-username', ref: '@Cool_Name', label: '' }, price, itemWallet, payTo: SELLER_PAY, note: 'fast' })
    expect(t.sigStatus).toBe('valid'); expect(t.body.item.ref).toBe('cool_name'); expect(t.body.item.label).toBe('@cool_name')
    expect((await buyer.importCode(t.code)).sigStatus).toBe('valid')
    const { body, sig } = decodeRequest(t.code); const forged = encodeRequest({ ...body, price: { ...price, amountBase: '1' } }, sig!)
    const c = svc(); expect((await new TradeService(c.s, c.dir, ports).importCode(forged)).sigStatus).toBe('invalid')
  })
  it('EVM NFT requests are signed with the wallet key (personal_sign) and verified by recovery', async () => {
    const a = svc(), b = svc(); const seller = new TradeService(a.s, a.dir, ports), buyer = new TradeService(b.s, b.dir, ports)
    const w = deriveAccount(seed, 'evm', 'mainnet', 0).address
    const t = await seller.create({ item: { kind: 'evm-nft', ref: EVM_OTHER, network: 'ethereum', tokenId: '42', label: '' }, price: { network: 'ethereum', asset: 'native', symbol: 'ETH', decimals: 18, amountBase: '10000000000000000' }, itemWallet: w, payTo: w })
    expect(t.sigStatus).toBe('valid'); expect((await buyer.importCode(t.code)).sigStatus).toBe('valid')
    const { body, sig } = decodeRequest(t.code); expect((await new TradeService(svc().s, a.dir + 'x', ports).importCode(encodeRequest({ ...body, note: 'changed' }, sig!))).sigStatus).toBe('invalid')
  })
  it('a wallet you do not control gives an unsigned request, clearly marked', async () => {
    const a = svc(); const t = await new TradeService(a.s, a.dir, ports).create({ item: { kind: 'ton-username', ref: 'another', label: '' }, price, itemWallet: BUYER_TON, payTo: SELLER_PAY }); expect(t.sigStatus).toBe('unsigned')
  })
  it('check: follows the chain and completes only when the item moved AND the payment matches', async () => {
    const a = svc(); const s = new TradeService(a.s, a.dir, ports); const itemWallet = deriveAccount(seed, 'ton', 'mainnet', 0).address
    const t = await s.create({ item: { kind: 'ton-username', ref: 'another', label: '' }, price, itemWallet, payTo: SELLER_PAY })
    s.update(t.id, { buyer: { receiveWallet: BUYER_TON, payFrom: PAY_TON }, paymentTx: 'abc' })
    state.owner = itemWallet; state.pay = null; expect((await s.check(t.id)).verdict?.stage).toBe('waiting')
    state.pay = { ok: true }; expect((await s.check(t.id)).verdict?.stage).toBe('paid')
    state.owner = BUYER_TON; expect((await s.check(t.id)).verdict?.stage).toBe('completed')
    state.pay = { ok: false, reason: 'amount too low' }; const v = (await s.check(t.id)).verdict!; expect(v.stage).toBe('item-moved'); expect(v.lines.join()).toMatch(/amount too low/)
    expect(() => s.update(t.id, { buyer: { receiveWallet: 'nope', payFrom: PAY_TON } })).toThrow(/not a valid/)
    expect(s.list().length).toBe(1); expect(s.remove(t.id).length).toBe(0)
  })
})
