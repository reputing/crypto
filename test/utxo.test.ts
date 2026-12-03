import { describe, expect, it } from 'vitest'
import * as bitcoin from 'bitcoinjs-lib'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { HDKey } from '@scure/bip32'
import { buildAndSign, dustThreshold, feeFor, pickFeeRate, planSpend, UtxoError, validateRecipient, type Utxo } from '../src/core/chains/utxo'
import { deriveAccount, seedFrom, utxoPath } from '../src/core/wallet'

const seed = seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
const u = (value: number, confirmed = true, i = 0): Utxo => ({ txid: String(i + 1).repeat(64).slice(0, 64), vout: i, value: BigInt(value), confirmed })

describe('coin selection', () => {
  it('pays the exact amount, adds a change output, and the numbers add up to the satoshi', () => {
    const p = planSpend([u(100_000), u(50_000, true, 1)], 30_000n, 5)
    expect(p.inputs.length).toBe(1); expect(p.hasChange).toBe(true); expect(p.amount + p.fee + p.change).toBe(100_000n); expect(p.fee).toBe(feeFor(1, 2, 5))
  })
  it('send-max sweeps every coin minus fee, with no change', () => {
    const p = planSpend([u(100_000), u(50_000, true, 1)], 'max', 10); expect(p.sendMax).toBe(true); expect(p.amount + p.fee).toBe(150_000n); expect(p.hasChange).toBe(false); expect(p.inputs.length).toBe(2)
  })
  it('dust change is added to the fee (and reported), never created as an unspendable output', () => {
    const fee = feeFor(1, 1, 1); const p = planSpend([u(10_000 + Number(fee) + 100)], 10_000n, 1)
    expect(p.hasChange).toBe(false); expect(p.fee).toBe(BigInt(Number(fee) + 100)); expect(p.amount + p.fee).toBe(BigInt(10_000 + Number(fee) + 100))
  })
  it('prefers confirmed coins, rejects dust amounts, insufficient funds and bad fee rates', () => {
    expect(planSpend([u(500_000, false), u(300_000, true, 1)], 100_000n, 2).inputs[0].confirmed).toBe(true)
    expect(() => planSpend([u(100_000)], 100n, 2)).toThrow(/dust/); expect(() => planSpend([u(1_000)], 5_000n, 2)).toThrow(/Insufficient/)
    expect(() => planSpend([u(100_000)], 1_000n, 0.5)).toThrow(/at least 1/); expect(() => planSpend([], 1_000n, 2)).toThrow(/No spendable/); expect(() => planSpend([u(400)], 'max', 5)).toThrow(/fee/)
    expect(dustThreshold(1)).toBe(297n)
  })
  it('fee estimate selection never goes below 1 sat/vB and follows the speed target', () => {
    const est = { '1': 20, '2': 12.4, '3': 8, '6': 4, '12': 2.2, '144': 1 }
    expect(pickFeeRate(est, 'fast')).toBe(20); expect(pickFeeRate(est, 'normal')).toBe(8); expect(pickFeeRate(est, 'slow')).toBe(2.2); expect(pickFeeRate({ '1': 0.2 }, 'fast')).toBe(1)
    expect(() => pickFeeRate({}, 'fast')).toThrow(UtxoError)
  })
})

describe('recipient validation per network', () => {
  it('accepts matching addresses and rejects wrong-network / foreign-chain ones', () => {
    expect(validateRecipient('bitcoin', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeTruthy(); expect(validateRecipient('litecoin', 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh')).toBeTruthy()
    expect(() => validateRecipient('bitcoin', 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh')).toThrow(/valid Bitcoin address/); expect(() => validateRecipient('bitcoin', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl')).toThrow(/valid Bitcoin address/)
    expect(() => validateRecipient('litecoin', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toThrow()
  })
})

describe('built transactions decode independently (bitcoinjs-lib) and carry valid signatures', () => {
  for (const [netKey, family, env, to, bjsNet] of [
    ['bitcoin', 'bitcoin', 'mainnet', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', bitcoin.networks.bitcoin],
    ['bitcoin-testnet', 'bitcoin', 'testnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl', bitcoin.networks.testnet]
  ] as const) {
    it(`${netKey}: outputs, amounts, fee, RBF sequence and ECDSA signature all verify`, () => {
      const acct = deriveAccount(seed, family, env, 0)
      const prev = 120_000n; const plan = planSpend([{ txid: 'ab'.repeat(32), vout: 1, value: prev, confirmed: true }], 40_000n, 7)
      const b = buildAndSign(netKey, seed, { path: acct.path }, plan, to, acct.address)
      const tx = bitcoin.Transaction.fromHex(b.hex)
      expect(tx.outs.length).toBe(2); expect(BigInt(tx.outs[0].value)).toBe(40_000n); expect(bitcoin.address.fromOutputScript(tx.outs[0].script, bjsNet)).toBe(to)
      expect(bitcoin.address.fromOutputScript(tx.outs[1].script, bjsNet)).toBe(acct.address) // change returns to the sender
      expect(prev - tx.outs.reduce((s, o) => s + BigInt(o.value), 0n)).toBe(plan.fee)
      expect(tx.ins[0].sequence).toBe(0xfffffffd); expect(tx.getId()).toBe(b.txid); expect(b.vsize).toBeLessThanOrEqual(plan.vsize)
      // independently verify the witness signature against the BIP143 sighash
      const pub = HDKey.fromMasterSeed(seed).derive(utxoPath(family, env, 0)).publicKey!
      const script = bitcoin.payments.p2pkh({ pubkey: pub, network: bjsNet }).output!
      const sighash = tx.hashForWitnessV0(0, script, prev, bitcoin.Transaction.SIGHASH_ALL)
      const [sigDer, pk] = tx.ins[0].witness; expect(Buffer.from(pk).equals(Buffer.from(pub))).toBe(true)
      expect(secp256k1.verify(sigDer.subarray(0, sigDer.length - 1), sighash, pub, { format: 'der', prehash: false })).toBe(true)
    })
  }
  it('Litecoin: a signed transaction pays the reviewed ltc1 address', () => {
    const acct = deriveAccount(seed, 'litecoin', 'mainnet', 0); const to = 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh'
    const plan = planSpend([{ txid: 'cd'.repeat(32), vout: 0, value: 500_000n, confirmed: true }], 'max', 2)
    const b = buildAndSign('litecoin', seed, { path: acct.path }, plan, to, acct.address)
    const tx = bitcoin.Transaction.fromHex(b.hex); const ltc = { ...bitcoin.networks.bitcoin, bech32: 'ltc' }
    expect(tx.outs.length).toBe(1); expect(bitcoin.address.fromOutputScript(tx.outs[0].script, ltc)).toBe(to); expect(BigInt(tx.outs[0].value) + plan.fee).toBe(500_000n)
  })
})
