import { PublicKey, VersionedTransaction } from '@solana/web3.js'

/**
 * Jupiter (Solana swaps). The API is untrusted: the transaction it returns is decoded here and refused unless every
 * top-level instruction is one we expect, the fee payer and only signer is you, nothing can move tokens out of your
 * accounts except the swap itself, and the swap's own amount and slippage fields match what you reviewed.
 */
export const WSOL = 'So11111111111111111111111111111111111111112'
const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
const COMPUTE = 'ComputeBudget111111111111111111111111111111'
const SYSTEM = '11111111111111111111111111111111'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const BASE = 'https://lite-api.jup.ag/swap/v1'

export interface JupQuote { inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string; slippageBps: number; priceImpactPct: string; [k: string]: unknown }

async function j(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json', ...(init?.headers as object) } })
  const body = await r.json().catch(() => null)
  if (!r.ok) throw new Error(typeof body?.error === 'string' ? body.error.slice(0, 120) : `HTTP ${r.status}`)
  return body
}
export async function jupQuote(p: { inputMint: string; outputMint: string; amount: bigint; slippageBps: number }): Promise<JupQuote> {
  const q = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString(), slippageBps: String(p.slippageBps), restrictIntermediateTokens: 'true' })
  const r = await j(`${BASE}/quote?${q}`).catch(e => { throw new Error(/route|liquidity|COULD_NOT_FIND/i.test(String(e.message)) ? 'No route was found for this pair and amount' : `Swap quotes are unavailable right now (${String(e.message).slice(0, 60)})`) })
  if (!r?.outAmount) throw new Error('No route was found for this pair and amount')
  return r as JupQuote
}
export async function jupBuild(quote: JupQuote, user: string): Promise<string> {
  const r = await j(`${BASE}/swap`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: quote, userPublicKey: user, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }) })
    .catch(e => { throw new Error(`Could not build the swap (${String(e.message).slice(0, 80)})`) })
  if (typeof r?.swapTransaction !== 'string') throw new Error('The swap service returned an incomplete transaction')
  return r.swapTransaction
}

export interface Expect { user: string; inMint: string; inAmount: bigint; solIn: boolean; maxSlippageBps: number }
/** Returns a list of problems; an empty list means the transaction does what was reviewed. */
export function verifyJupiterTx(b64: string, e: Expect): { problems: string[]; tx: VersionedTransaction | null } {
  const bad: string[] = []
  let tx: VersionedTransaction
  try { tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64')) } catch { return { problems: ['not a valid transaction'], tx: null } }
  const m = tx.message; const keys = m.staticAccountKeys.map((k: PublicKey) => k.toBase58())
  if (keys[0] !== e.user) bad.push('the fee payer is not your account')
  if (m.header.numRequiredSignatures !== 1) bad.push('it needs signatures from other accounts')
  let swaps = 0
  for (const ix of m.compiledInstructions) {
    const prog = keys[ix.programIdIndex]; const d = Buffer.from(ix.data); const acct = (i: number) => (ix.accountKeyIndexes[i] < keys.length ? keys[ix.accountKeyIndexes[i]] : null)
    if (prog === COMPUTE) { if (d[0] !== 2 && d[0] !== 3) bad.push('unexpected compute-budget instruction') }
    else if (prog === ATA) { if (!(d.length <= 1 && (d.length === 0 || d[0] === 0 || d[0] === 1)) || acct(0) !== e.user || acct(2) !== e.user) bad.push('token-account creation for a different owner') }
    else if (prog === SYSTEM) {
      if (d.length !== 12 || d.readUInt32LE(0) !== 2 || acct(0) !== e.user) bad.push('unexpected system instruction')
      else if (d.readBigUInt64LE(4) > (e.solIn ? e.inAmount : 0n) + 10_000_000n) bad.push('it moves more SOL than the swap amount plus account rent')
    }
    else if (prog === TOKEN || prog === TOKEN22) {
      const tag = d[0]
      if (tag === 9) { if (acct(1) !== e.user) bad.push('it would close a token account to a different address') }
      else if (tag !== 17 && tag !== 18 && tag !== 1) bad.push('unexpected token instruction')
    }
    else if (prog === JUPITER) {
      swaps++
      if (d.length < 19) { bad.push('malformed swap instruction'); continue }
      const inAmt = d.readBigUInt64LE(d.length - 19), slip = d.readUInt16LE(d.length - 3), platformFee = d[d.length - 1]
      if (inAmt !== e.inAmount) bad.push('the swap amount differs from the quote')
      if (slip > e.maxSlippageBps) bad.push('the swap allows more slippage than you chose')
      if (platformFee !== 0) bad.push('it adds a platform fee you did not review')
    } else bad.push(`it calls an unexpected program (${prog.slice(0, 8)}…)`)
  }
  if (swaps !== 1) bad.push('it does not contain exactly one swap')
  return { problems: bad, tx }
}
