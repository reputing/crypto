import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { MessageV0, PublicKey, SystemProgram, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
import { WSOL, verifyJupiterTx } from '../src/core/providers/jupiter'

const user = new PublicKey(randomBytes(32)), other = new PublicKey(randomBytes(32))
const JUP = new PublicKey('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'), TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const route = (inAmt: bigint, slip = 50, fee = 0) => { const d = Buffer.alloc(8 + 8 + 8 + 2 + 1); d.writeBigUInt64LE(inAmt, 8); d.writeBigUInt64LE(1000n, 16); d.writeUInt16LE(slip, 24); d[26] = fee; return new TransactionInstruction({ programId: JUP, keys: [{ pubkey: user, isSigner: true, isWritable: true }], data: d }) }
const build = (ixs: TransactionInstruction[], payer = user) => Buffer.from(new VersionedTransaction(MessageV0.compile({ payerKey: payer, instructions: ixs, recentBlockhash: '11111111111111111111111111111111' as never })).serialize()).toString('base64')
const exp = { user: user.toBase58(), inMint: WSOL, inAmount: 100n, solIn: false, maxSlippageBps: 100 }
const closeAcct = (dest: PublicKey) => new TransactionInstruction({ programId: TOKEN, data: Buffer.from([9]), keys: [{ pubkey: other, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }] })

describe('jupiter transaction verification', () => {
  it('accepts a plain swap with an unwrap that returns to you', () => expect(verifyJupiterTx(build([route(100n), closeAcct(user)]), exp).problems).toEqual([]))
  it('rejects a different amount, extra slippage and a hidden platform fee', () => {
    expect(verifyJupiterTx(build([route(101n)]), exp).problems.join()).toMatch(/amount differs/)
    expect(verifyJupiterTx(build([route(100n, 500)]), exp).problems.join()).toMatch(/more slippage/)
    expect(verifyJupiterTx(build([route(100n, 50, 25)]), exp).problems.join()).toMatch(/platform fee/)
  })
  it('rejects a token transfer, an unknown program, a close to someone else, and a SOL transfer above the swap amount', () => {
    const xfer = new TransactionInstruction({ programId: TOKEN, data: Buffer.from([3, 1, 0, 0, 0, 0, 0, 0, 0]), keys: [{ pubkey: user, isSigner: false, isWritable: true }, { pubkey: other, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }] })
    expect(verifyJupiterTx(build([route(100n), xfer]), exp).problems.join()).toMatch(/unexpected token instruction/)
    expect(verifyJupiterTx(build([route(100n), new TransactionInstruction({ programId: other, data: Buffer.alloc(1), keys: [] })]), exp).problems.join()).toMatch(/unexpected program/)
    expect(verifyJupiterTx(build([route(100n), closeAcct(other)]), exp).problems.join()).toMatch(/different address/)
    expect(verifyJupiterTx(build([SystemProgram.transfer({ fromPubkey: user, toPubkey: other, lamports: 50_000_000 }), route(100n)]), { ...exp, solIn: true }).problems.join()).toMatch(/more SOL/)
  })
  it('rejects a payer that is not you, no swap, two swaps, and garbage', () => {
    expect(verifyJupiterTx(build([route(100n)], other), exp).problems.join()).toMatch(/fee payer/)
    expect(verifyJupiterTx(build([closeAcct(user)]), exp).problems.join()).toMatch(/exactly one swap/)
    expect(verifyJupiterTx(build([route(100n), route(100n)]), exp).problems.join()).toMatch(/exactly one swap/)
    expect(verifyJupiterTx('AAAA', exp).problems.length).toBeGreaterThan(0)
  })
})
