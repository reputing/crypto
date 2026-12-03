import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'

/**
 * Solana transfers: native SOL and SPL tokens (Token and Token-2022 programs), with associated-token-account creation.
 * Built as legacy messages (no address lookup tables needed). Amounts are bigint base units.
 */
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const SYSTEM_PROGRAM_ID = SystemProgram.programId
export const TOKEN_ACCOUNT_SIZE = 165
/** Mint extensions whose effects Slint does not model. Sending such tokens is refused instead of guessed. */
export const UNSUPPORTED_MINT_EXTENSIONS = ['transferFeeConfig', 'transferHook', 'permanentDelegate', 'nonTransferable', 'pausableConfig', 'confidentialTransferMint', 'confidentialTransferFeeConfig', 'defaultAccountState', 'scaledUiAmountConfig']

export class SolanaError extends Error {}
export const pk = (a: string) => { try { return new PublicKey(a) } catch { throw new SolanaError('That is not a valid Solana address') } }
export const isValidSolAddress = (a: string) => { try { return base58.decode(a).length === 32 } catch { return false } }
export const programFor = (p: 'token' | 'token-2022') => (p === 'token-2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID)
const onCurve = (b: Uint8Array) => { try { ed25519.Point.fromBytes(b); return true } catch { return false } }
/** Program-derived address: sha256(seeds || bump || program || "ProgramDerivedAddress"), highest bump that lands OFF the ed25519 curve. */
export function findProgramAddress(seeds: Uint8Array[], program: PublicKey): string {
  const tag = new TextEncoder().encode('ProgramDerivedAddress')
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(new Uint8Array([...seeds.flatMap(x => [...x]), bump, ...program.toBytes(), ...tag]))
    if (!onCurve(h)) return base58.encode(h)
  }
  throw new SolanaError('Could not derive an address')
}
export function deriveAta(owner: string, mint: string, program: 'token' | 'token-2022' = 'token'): string {
  return findProgramAddress([pk(owner).toBytes(), programFor(program).toBytes(), pk(mint).toBytes()], ATA_PROGRAM_ID)
}
const u64le = (v: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, v, true); return b }

export function mintExtensionProblem(parsedMintInfo: { extensions?: { extension: string }[] } | undefined): string | null {
  const bad = (parsedMintInfo?.extensions ?? []).map(e => e.extension).filter(e => UNSUPPORTED_MINT_EXTENSIONS.includes(e))
  return bad.length ? `This token uses Token-2022 extensions Slint cannot safely handle yet (${bad.join(', ')}).` : null
}

export interface TransferInput {
  from: string; to: string; amount: bigint
  mint?: { address: string; decimals: number; program: 'token' | 'token-2022'; sourceAta: string; destAta: string; createDestAta: boolean }
  blockhash: string
}
/** Unsigned legacy transaction. SOL: one System transfer. SPL: [create ATA idempotent] + TransferChecked. */
export function buildTransfer(i: TransferInput): Transaction {
  const from = pk(i.from), to = pk(i.to)
  const tx = new Transaction({ feePayer: from, recentBlockhash: i.blockhash as never })
  if (!i.mint) { tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: i.amount })); return tx }
  const prog = programFor(i.mint.program), mint = pk(i.mint.address)
  if (i.mint.createDestAta) tx.add(new TransactionInstruction({ programId: ATA_PROGRAM_ID, data: Buffer.from([1]), keys: [ // CreateIdempotent: safe if someone created it meanwhile
    { pubkey: from, isSigner: true, isWritable: true }, { pubkey: pk(i.mint.destAta), isSigner: false, isWritable: true }, { pubkey: to, isSigner: false, isWritable: false },
    { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: SYSTEM_PROGRAM_ID, isSigner: false, isWritable: false }, { pubkey: prog, isSigner: false, isWritable: false }] }))
  tx.add(new TransactionInstruction({ programId: prog, data: Buffer.from([12, ...u64le(i.amount), i.mint.decimals]), keys: [ // TransferChecked
    { pubkey: pk(i.mint.sourceAta), isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: pk(i.mint.destAta), isSigner: false, isWritable: true }, { pubkey: from, isSigner: true, isWritable: false }] }))
  return tx
}

export async function signAndSerialize(tx: Transaction, secretSeed32: Uint8Array): Promise<{ raw: Uint8Array; signature: string; messageBase64: string }> {
  const pub = ed25519.getPublicKey(secretSeed32)
  if (base58.encode(pub) !== tx.feePayer!.toBase58()) throw new SolanaError('Key does not match the paying account')
  const message = tx.serializeMessage()
  const sig = ed25519.sign(message, secretSeed32)
  tx.addSignature(tx.feePayer!, Buffer.from(sig))
  return { raw: await tx.serialize(), signature: base58.encode(sig), messageBase64: Buffer.from(message).toString('base64') }
}
