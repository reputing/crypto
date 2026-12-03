import { describe, expect, it } from 'vitest'
import { Address, beginCell, Cell, loadMessage, loadMessageRelaxed, toNano } from '@ton/core'
import { signVerify } from '@ton/crypto'
import { buildTonTransfer, JETTON_GAS, JETTON_TRANSFER_OP, parseDest, TonError } from '../src/core/chains/ton'
import { derivePrivateKey, seedFrom, tonKeyPair, tonAddress } from '../src/core/wallet'

const seed = seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
const kp = tonKeyPair(derivePrivateKey(seed, 'ton', 'mainnet', 0))
const DEST = 'UQBkiFM5WfMUBRIqf2CG9hUgyHscSdKtBZvMZ60qKyCMm48s'
const JW = 'EQD8wmaL_mFcvlZ_ekJ4d-Qx0PL2D2OmrevWRLdncUrvVGzP'
const base = { variant: 'v4r2' as const, env: 'mainnet' as const, publicKey: kp.publicKey, secretKey: kp.secretKey, now: 1_800_000_000_000 }

/** Decode the external message and verify the wallet-v4 signature over the signed payload. */
function decodeV4(boc: string) {
  const msg = loadMessage(Cell.fromBase64(boc).beginParse())
  const s = msg.body.beginParse(); const sig = s.loadBuffer(64); const rest = beginCell().storeSlice(s.clone()).endCell()
  const subwallet = s.loadUint(32), validUntil = s.loadUint(32), seqno = s.loadUint(32), op = s.loadUint(8), mode = s.loadUint(8)
  const inner = loadMessageRelaxed(s.loadRef().beginParse())
  return { msg, sigOk: signVerify(rest.hash(), sig, kp.publicKey), subwallet, validUntil, seqno, op, mode, inner }
}

describe('TON transfers', () => {
  it('Toncoin: the signed external message carries exactly the reviewed destination, amount, seqno and a valid signature', () => {
    const b = buildTonTransfer({ ...base, seqno: 7, to: DEST, amount: toNano('1.5') })
    const d = decodeV4(b.boc); expect(d.sigOk).toBe(true); expect(d.seqno).toBe(7); expect(d.op).toBe(0); expect(d.validUntil).toBe(1_800_000_000 + 180)
    expect(d.inner.info.type).toBe('internal'); const info = d.inner.info as any
    expect(info.dest.toString({ bounceable: false })).toBe(DEST); expect(info.value.coins).toBe(toNano('1.5')); expect(info.bounce).toBe(false) // UQ… = non-bounceable, honoured
    expect(d.mode).toBe(3); expect(b.from).toBe(tonAddress(kp.publicKey, 'mainnet', 'v4r2'))
    expect(d.msg.init).toBeFalsy() // wallet already deployed (seqno > 0): no state init
  })
  it('first transaction of a fresh wallet includes its state init so the wallet deploys', () => { expect(decodeV4(buildTonTransfer({ ...base, seqno: 0, to: DEST, amount: 1n }).boc).msg.init).toBeTruthy() })
  it('send-max carries the whole balance (mode 128) with zero explicit value; comments are encoded', () => {
    const d = decodeV4(buildTonTransfer({ ...base, seqno: 3, to: DEST, amount: 0n, max: true, comment: 'thanks' }).boc); expect(d.mode).toBe(128); expect((d.inner.info as any).value.coins).toBe(0n)
    const s = d.inner.body.beginParse(); expect(s.loadUint(32)).toBe(0); expect(s.loadStringTail()).toBe('thanks')
  })
  it('jetton: message goes to OUR jetton wallet with ~0.05 TON gas and a transfer body with the exact token amount and recipient (the wETH case)', () => {
    const amount = 12230137391609532n
    const b = buildTonTransfer({ ...base, seqno: 9, to: DEST, amount, jetton: { walletAddress: JW } })
    const d = decodeV4(b.boc); expect(d.sigOk).toBe(true); const info = d.inner.info as any
    expect(info.dest.toString()).toBe(JW); expect(info.value.coins).toBe(JETTON_GAS); expect(info.bounce).toBe(true)
    const s = d.inner.body.beginParse(); expect(s.loadUint(32)).toBe(JETTON_TRANSFER_OP); expect(s.loadUint(64)).toBe(0); expect(s.loadCoins()).toBe(amount)
    expect(s.loadAddress().equals(Address.parse(DEST))).toBe(true) // tokens go to the reviewed recipient
    expect(s.loadAddress().equals(Address.parse(b.from))).toBe(true) // gas excess returns to us
    expect(b.attachedTon).toBe(JETTON_GAS)
  })
  it('rejects bad addresses, wrong-network addresses and zero amounts; v5r1 wallets build too', () => {
    expect(() => buildTonTransfer({ ...base, seqno: 1, to: 'nope', amount: 1n })).toThrow(/valid TON address/)
    expect(() => buildTonTransfer({ ...base, seqno: 1, to: Address.parse(DEST).toString({ testOnly: true }), amount: 1n })).toThrow(/test network/)
    expect(() => buildTonTransfer({ ...base, seqno: 1, to: DEST, amount: 0n })).toThrow(TonError); expect(() => parseDest(DEST, 'testnet')).toThrow(/main network/)
    const v5 = buildTonTransfer({ ...base, variant: 'v5r1', seqno: 2, to: DEST, amount: toNano('1') }); expect(v5.from).toBe(tonAddress(kp.publicKey, 'mainnet', 'v5r1')); expect(Cell.fromBase64(v5.boc).hash().toString('hex')).toBe(v5.messageHash)
  })
})
