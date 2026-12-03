import { randomUUID } from 'node:crypto'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'
import { PublicKey } from '@solana/web3.js'
import type { SwapReview, SwapStatus, SwapStepView, SwapToken } from '../shared/types'
import { NET_BY_KEY, txUrl } from '../core/networks'
import { parseUnits } from '../core/amounts'
import { findToken, verifiedFor } from '../core/tokens'
import { WSOL, jupBuild, jupQuote, verifyJupiterTx, type JupQuote } from '../core/providers/jupiter'
import type { WalletService } from './service'
import type { ActivityService } from './activity'
import { realPorts, type Ports } from './send-adapters'

const QUOTE_TTL = 45_000 // the transaction carries a recent blockhash, so the review is short-lived
const RESERVE = 12_000_000n // lamports kept for fees, the new token account's rent and wrapping
export interface JupPorts { quote: typeof jupQuote; build: typeof jupBuild }
const realJup: JupPorts = { quote: jupQuote, build: jupBuild }
interface Side { mint: string; symbol: string; decimals: number; native: boolean; dp: number; verified: boolean }
interface Plan { accountId: string; user: string; sell: Side; buy: Side; amount: bigint; tx: string; quote: JupQuote }
interface Stored { review: SwapReview; plan: Plan; state: 'ready' | 'running' | 'done' | 'invalid'; ok: boolean; at: number }

/**
 * Swaps on Solana through Jupiter. No Slint fee yet (the fee wallet for Solana is not configured), and the review says so.
 * The transaction Jupiter builds is decoded and checked before signing (see core/providers/jupiter.ts).
 */
export class SolSwapService {
  private reviews = new Map<string, Stored>()
  constructor(private svc: WalletService, private activity: ActivityService, private ports: Ports = realPorts, private jup: JupPorts = realJup, private now = () => Date.now(), private pollMs = 2000) {}

  has(id: string) { return this.reviews.has(id) }
  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid' }
  tokens(): SwapToken[] {
    const n = NET_BY_KEY.solana
    return [{ address: WSOL, symbol: n.native.symbol, name: n.native.name, decimals: 9, native: true, verified: true }, ...verifiedFor('solana').map(t => ({ address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, native: false, verified: true }))]
  }
  private side(id: string): Side {
    const n = NET_BY_KEY.solana
    if (id === 'native' || id === WSOL) return { mint: WSOL, symbol: n.native.symbol, decimals: 9, native: true, dp: 8, verified: true }
    const t = findToken('solana', id); if (!t) throw new Error('Unknown asset')
    return { mint: t.address, symbol: t.symbol, decimals: t.decimals, native: false, dp: t.dp, verified: t.verified }
  }

  async quote(p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }): Promise<SwapReview> {
    const acct = this.svc._account(p.accountId)
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    if (acct.family !== 'solana' || acct.network !== 'mainnet') throw new Error('Select a Solana account on the main network')
    const [fnet, fenv, ...fr] = p.from.split(':'), [tnet, , ...tr] = p.to.split(':')
    if (fnet !== 'solana' || tnet !== 'solana' || fenv !== 'mainnet') throw new Error('Solana swaps run between two assets on the Solana main network')
    const sell = this.side(fr.join(':')), buy = this.side(tr.join(':'))
    if (sell.mint === buy.mint) throw new Error('Choose two different assets')
    const slip = p.slippageBps ?? 100; if (!Number.isInteger(slip) || slip < 10 || slip > 1000) throw new Error('Slippage must be between 0.1% and 10%')
    const n = NET_BY_KEY.solana; const sol = (m: string, a: unknown[]) => this.ports.sol('solana', m, a)

    const lamports = BigInt((await sol('getBalance', [acct.address, { commitment: 'confirmed' }])).value)
    let have = lamports
    if (!sell.native) {
      const o = await sol('getTokenAccountsByOwner', [acct.address, { mint: sell.mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }])
      have = (o.value ?? []).reduce((m: bigint, a: any) => m + BigInt(a.account?.data?.parsed?.info?.tokenAmount?.amount ?? 0), 0n)
      if (lamports < RESERVE) throw new Error('Not enough SOL to pay network fees and the new token account. Add a little SOL first.')
    }
    const amount = p.amount === 'max' ? (sell.native ? lamports - RESERVE : have) : parseUnits(p.amount, sell.decimals)
    if (amount <= 0n) throw new Error(sell.native ? 'The balance does not cover the network fees' : 'Amount must be greater than zero')
    if (sell.native ? amount + RESERVE > lamports : amount > have) throw new Error(sell.native ? 'Insufficient balance for the amount plus network fees' : 'Insufficient token balance')

    const q = await this.jup.quote({ inputMint: sell.mint, outputMint: buy.mint, amount, slippageBps: slip })
    if (q.inputMint !== sell.mint || q.outputMint !== buy.mint || BigInt(q.inAmount) !== amount) throw new Error('The quote does not match the request. Nothing was signed.')
    const minOut = BigInt(q.otherAmountThreshold)
    if (minOut <= 0n || minOut > BigInt(q.outAmount)) throw new Error('The quote returned an invalid minimum. Nothing was signed.')
    const tx = await this.jup.build(q, acct.address)
    const v = verifyJupiterTx(tx, { user: acct.address, inMint: sell.mint, inAmount: amount, solIn: sell.native, maxSlippageBps: slip })
    if (v.problems.length) throw new Error(`The swap service returned a transaction that does not match your request (${v.problems.join('; ')}). Nothing was signed.`)

    const warnings: string[] = []
    const impact = Number(q.priceImpactPct) * 100
    if (impact > 3) warnings.push(`Price impact is ${impact.toFixed(1)}%: you would receive noticeably less than the market rate.`)
    if (slip > 300) warnings.push('High slippage: you could receive noticeably less than quoted.')
    if (!buy.verified) warnings.push(`${buy.symbol} is not on Slint's verified list. Check the token before swapping.`)
    warnings.push('If you do not have a token account for what you receive yet, the swap creates one and pays its small rent (about 0.002 SOL), which you can reclaim later.')
    const review: SwapReview = {
      id: randomUUID(), expiresAt: this.now() + QUOTE_TTL, network: 'solana', networkLabel: n.label, chainId: 0, account: { id: acct.id, name: acct.name, address: acct.address },
      sell: { symbol: sell.symbol, decimals: sell.decimals, contract: sell.native ? undefined : sell.mint, amountBase: amount.toString() }, swapAmountBase: amount.toString(),
      buy: { symbol: buy.symbol, decimals: buy.decimals, contract: buy.native ? undefined : buy.mint, expectedBase: q.outAmount, minBase: minOut.toString(), verified: buy.verified },
      fee: null, slippageBps: slip, spender: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', needsApproval: false,
      gas: { amountBase: '5000', symbol: n.native.symbol, note: 'Base network fee plus a small priority fee; new token account rent is extra.' },
      steps: [{ key: 'swap', label: `Swap ${sell.symbol} for ${buy.symbol}`, state: 'todo' }], warnings
    }
    this.reviews.set(review.id, { review, plan: { accountId: acct.id, user: acct.address, sell, buy, amount, tx, quote: q }, state: 'ready', ok: false, at: this.now() })
    for (const [id, r] of this.reviews) if (r.state !== 'running' && this.now() - r.at > 30 * 60_000) this.reviews.delete(id)
    return review
  }

  cancel(id: string) { const r = this.reviews.get(id); if (r && r.state === 'ready') { r.state = 'invalid'; this.reviews.delete(id) } }
  status(id: string): SwapStatus {
    const r = this.reviews.get(id); if (!r) throw new Error('Unknown swap')
    return { id, steps: r.review.steps.map(s => ({ ...s })), finished: r.state === 'done' || r.state === 'invalid', ok: r.ok }
  }
  confirm(id: string): { id: string } {
    const r = this.reviews.get(id)
    if (!r) throw new Error('This quote is no longer valid. Get a new quote.')
    if (r.state !== 'ready') throw new Error(r.state === 'running' || r.state === 'done' ? 'This swap was already started' : 'This quote is no longer valid')
    r.state = 'running'
    if (this.now() > r.review.expiresAt) { r.state = 'invalid'; throw new Error('Quote expired. Get a new quote.') }
    this.svc._account(r.plan.accountId)
    void this.run(r); return { id }
  }

  private async run(r: Stored) {
    const step = r.review.steps[0] as SwapStepView; step.state = 'active'
    try {
      const sig = await this.execute(r); step.state = 'done'; step.hash = sig; step.explorerUrl = txUrl(NET_BY_KEY.solana, sig); r.ok = true
    } catch (e) { step.state = 'failed'; step.error = (e as Error).message.split('\n')[0] }
    finally { r.state = 'done' }
  }

  private async execute(r: Stored): Promise<string> {
    const p = r.plan; const acct = this.svc._account(p.accountId); const sol = (m: string, a: unknown[]) => this.ports.sol('solana', m, a)
    const v = verifyJupiterTx(p.tx, { user: p.user, inMint: p.sell.mint, inAmount: p.amount, solIn: p.sell.native, maxSlippageBps: r.review.slippageBps }) // re-check right before signing
    if (v.problems.length || !v.tx) throw new Error('The transaction no longer matches the review. Nothing was sent.')
    const key = this.svc._privateKey(acct.id)
    let sig: string, raw: string
    try {
      if (base58.encode(ed25519.getPublicKey(key)) !== p.user) throw new Error('Key does not match the paying account')
      const s = ed25519.sign(v.tx.message.serialize(), key); v.tx.addSignature(new PublicKey(p.user), s)
      sig = base58.encode(s); raw = Buffer.from(v.tx.serialize()).toString('base64')
    } finally { key.fill(0) }
    this.activity.addLocal({ hash: sig, accountId: acct.id, network: 'solana', chain: 'solana', env: 'mainnet', to: r.review.spender, symbol: p.sell.symbol, contract: p.sell.native ? undefined : p.sell.mint, amountBase: p.amount.toString(), decimals: p.sell.decimals, dp: p.sell.dp, createdAt: this.now(), status: 'pending', note: `Swap to ${p.buy.symbol}` })
    try { await sol('sendTransaction', [raw, { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]) }
    catch (e) {
      const m = (e as Error).message.split('\n')[0].slice(0, 160)
      let s = 'notfound'; try { const st = (await sol('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]))?.value?.[0]; s = st ? 'seen' : 'notfound' } catch { /* provider down */ }
      if (s === 'notfound') { this.activity.removeLocal(sig); throw new Error(/simulation|0x1771|slippage/i.test(m) ? `The network refused the swap (${m}). It may have moved past your slippage. Nothing was sent.` : `The network did not accept the swap (${m}). Check Activity before trying again.`) }
    }
    const deadline = this.now() + 90_000
    for (;;) {
      let st: any = null; try { st = (await sol('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]))?.value?.[0] } catch { /* retry */ }
      if (st?.err) { this.activity.setStatus(sig, 'failed'); throw new Error('The swap failed on the network (usually the price moved past your slippage). Nothing was lost except the network fee.') }
      if (st && st.confirmationStatus !== 'processed') { this.activity.setStatus(sig, 'confirmed'); return sig }
      if (this.now() > deadline) { this.activity.setStatus(sig, 'unknown'); throw new Error('Still waiting for confirmation after 90 seconds. Check Activity before trying again.') }
      await new Promise(res => setTimeout(res, this.pollMs))
    }
  }
}
