import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'
import { getAddressDecoder, getCompiledTransactionMessageDecoder, getProgramDerivedAddress, address, getAddressEncoder } from '@solana/kit'
import { buildTransfer, deriveAta, mintExtensionProblem, signAndSerialize, SolanaError, TOKEN_PROGRAM_ID, ATA_PROGRAM_ID, isValidSolAddress } from '../src/core/chains/solana'
import { deriveAccount, derivePrivateKey, seedFrom } from '../src/core/wallet'

const seed = seedFrom('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
const me = deriveAccount(seed, 'solana', 'mainnet', 0).address, key = derivePrivateKey(seed, 'solana', 'mainnet', 0)
const BH = base58.encode(new Uint8Array(32).fill(9)); const DEST = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'; const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const dec = getCompiledTransactionMessageDecoder() as unknown as { decode(b: Uint8Array): any }; const addr = getAddressDecoder()

describe('Solana transfers', () => {
  it('SOL: signed transaction decodes (independent @solana/kit decoder) to exactly the reviewed transfer and the signature verifies', async () => {
    const tx = buildTransfer({ from: me, to: DEST, amount: 1_500_000_000n, blockhash: BH }); const s = await signAndSerialize(tx, key)
    const msg = dec.decode(Buffer.from(s.messageBase64, 'base64'))
    expect(msg.staticAccounts.map((a: unknown) => String(a))).toContain(DEST); expect(String(msg.staticAccounts[0])).toBe(me)
    const ix = msg.instructions[0]; expect(msg.instructions.length).toBe(1); expect(String(msg.staticAccounts[ix.programAddressIndex])).toBe('11111111111111111111111111111111')
    const data = Buffer.from(ix.data!); expect(data.readUInt32LE(0)).toBe(2); expect(data.readBigUInt64LE(4)).toBe(1_500_000_000n) // System Transfer, lamports
    expect(ed25519.verify(base58.decode(s.signature), Buffer.from(s.messageBase64, 'base64'), base58.decode(me))).toBe(true)
    expect(s.raw[0]).toBe(1) // one signature
  })
  it('SPL: TransferChecked with exact amount/decimals, accounts in the right roles, and ATA creation first when the destination has none', async () => {
    const srcAta = deriveAta(me, USDC), dstAta = deriveAta(DEST, USDC)
    const tx = buildTransfer({ from: me, to: DEST, amount: 2_500_000n, blockhash: BH, mint: { address: USDC, decimals: 6, program: 'token', sourceAta: srcAta, destAta: dstAta, createDestAta: true } })
    const s = await signAndSerialize(tx, key); const msg = dec.decode(Buffer.from(s.messageBase64, 'base64')); const prog = (i: number) => String(msg.staticAccounts[msg.instructions[i].programAddressIndex])
    expect(msg.instructions.length).toBe(2); expect(prog(0)).toBe(ATA_PROGRAM_ID.toBase58()); expect(prog(1)).toBe(TOKEN_PROGRAM_ID.toBase58())
    const d = Buffer.from(msg.instructions[1].data!); expect([d[0], d.readBigUInt64LE(1), d[9]]).toEqual([12, 2_500_000n, 6])
    const accts = (msg.instructions[1].accountIndices ?? []).map((i: number) => String(msg.staticAccounts[i])); expect(accts).toEqual([srcAta, USDC, dstAta, me])
    expect(Buffer.from(msg.instructions[0].data!)).toEqual(Buffer.from([1])); expect(ed25519.verify(base58.decode(s.signature), Buffer.from(s.messageBase64, 'base64'), base58.decode(me))).toBe(true)
  })
  it('without a missing destination account there is no creation instruction', () => {
    const tx = buildTransfer({ from: me, to: DEST, amount: 1n, blockhash: BH, mint: { address: USDC, decimals: 6, program: 'token', sourceAta: deriveAta(me, USDC), destAta: deriveAta(DEST, USDC), createDestAta: false } })
    expect(tx.instructions.length).toBe(1)
  })
  it('ATA derivation agrees with the independent @solana/kit PDA implementation, for both token programs', async () => {
    const enc = getAddressEncoder()
    for (const [prog, id] of [['token', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'], ['token-2022', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']] as const) {
      const [pda] = await getProgramDerivedAddress({ programAddress: address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'), seeds: [enc.encode(address(me)), enc.encode(address(id)), enc.encode(address(USDC))] })
      expect(deriveAta(me, USDC, prog)).toBe(String(pda))
    }
    expect(addr).toBeTruthy()
  })
  it('refuses a signing key that does not match the paying account, bad addresses, and unsupported Token-2022 extensions', async () => {
    const tx = buildTransfer({ from: me, to: DEST, amount: 1n, blockhash: BH }); await expect(signAndSerialize(tx, new Uint8Array(32).fill(1))).rejects.toThrow(SolanaError)
    expect(() => buildTransfer({ from: me, to: 'not-an-address', amount: 1n, blockhash: BH })).toThrow(/valid Solana address/); expect(isValidSolAddress(DEST)).toBe(true); expect(isValidSolAddress('0x123')).toBe(false)
    expect(mintExtensionProblem({ extensions: [{ extension: 'transferFeeConfig' }, { extension: 'metadataPointer' }] })).toMatch(/transferFeeConfig/); expect(mintExtensionProblem({ extensions: [{ extension: 'metadataPointer' }] })).toBeNull(); expect(mintExtensionProblem(undefined)).toBeNull()
  })
})
