import { randomUUID } from 'node:crypto'
import type { BridgeAsset, BridgeReview, BridgeStatus, Family } from '../shared/types'
import { FEES, MAX_BRIDGE_FEE_BPS } from '../shared/fees'
import { NET_BY_KEY } from '../core/networks'
import { formatPlain, parseUnits } from '../core/amounts'
import { validateAddress } from '../core/address'
import { findToken } from '../core/tokens'
import { feeOn, sendFeeCfg } from '../core/sendfee'
import { INTENTS_CHAIN, bridgeProgress, bridgeTokens, findBridgeToken, requestQuote, type BridgeProgress, type BridgeToken, type QuoteReq, type QuoteRes } from '../core/providers/intents'
import type { WalletService } from './service'
import type { SendService } from './send'

const QUOTE_TTL = 120_000
const WATCH_MS = 45 * 60_000

export interface BridgePorts { tokens: () => Promise<BridgeToken[]>; quote: (q: QuoteReq) => Promise<QuoteRes>; progress: (deposit: string) => Promise<BridgeProgress> }
const livePorts: BridgePorts = { tokens: bridgeTokens, quote: requestQuote, progress: bridgeProgress }

interface Stored { review: BridgeReview; status: BridgeStatus; accountId: string; assetId: string; sellBase: bigint; state: 'ready' | 'running' | 'done' | 'invalid'; at: number }

/**
 * Cross-chain swaps. The provider names a one-time deposit address on the chain you sell from; this service sends the exact
 * amount there as an ordinary guarded send (spending limit, address checks, fee preview all apply) and then follows the
 * provider's status until the other chain has paid out, or the provider refunds to your own account.
 */
export class CrossChainService {
  private reviews = new Map<string, Stored>()
  constructor(private svc: WalletService, private send: SendService, private ports: BridgePorts = livePorts, private now = () => Date.now(), private pollMs = 5000) {}

  has(id: string) { return this.reviews.has(id) }
  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid' }

  async assets(): Promise<BridgeAsset[]> {
    return (await this.ports.tokens()).map(t => ({ id: t.id, net: t.net, networkLabel: NET_BY_KEY[t.net].label, symbol: t.symbol, name: t.name, decimals: t.decimals, native: t.native }))
      .sort((a, b) => Object.keys(INTENTS_CHAIN).indexOf(a.net) - Object.keys(INTENTS_CHAIN).indexOf(b.net) || Number(b.native) - Number(a.native) || a.symbol.localeCompare(b.symbol))
  }

  /** Slint's cross-chain fee for a sale on `family`: a separate transfer after the deposit confirms. null when none applies (0%, or no fee address for that chain). */
  private fee(family: Family, amount: bigint) {
    if (FEES.bridgeBps > MAX_BRIDGE_FEE_BPS) throw new Error('The configured Slint cross-chain fee is above the allowed maximum')
    const cfg = sendFeeCfg(family, 'mainnet', FEES, FEES.bridgeBps); if (!cfg) return null
    const amountBase = feeOn(amount, cfg.bps, family); return amountBase > 0n ? { bps: cfg.bps, amountBase, to: cfg.address } : null
  }

  async quote(p: { accountId: string; from: string; to: string; amount: string; recipient?: string; slippageBps?: number }): Promise<BridgeReview> {
    const acct = this.svc._account(p.accountId)
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    if (acct.network !== 'mainnet') throw new Error('Cross-chain swaps run on main networks only (test networks have no liquidity)')
    const list = await this.ports.tokens()
    const origin = findBridgeToken(list, p.from), dest = findBridgeToken(list, p.to)
    if (!origin || !dest) throw new Error('That asset is not available for cross-chain swaps')
    if (origin.id === dest.id) throw new Error('Choose two different assets')
    const on = NET_BY_KEY[origin.net], dn = NET_BY_KEY[dest.net]
    if (acct.family !== on.family) throw new Error(`Select a ${on.label}-compatible account to sell from`)
    let amount: bigint; try { amount = parseUnits(p.amount, origin.decimals) } catch { throw new Error('Enter a valid amount') }
    if (amount <= 0n) throw new Error('Amount must be greater than zero')
    const slip = p.slippageBps ?? 100; if (!Number.isInteger(slip) || slip < 10 || slip > 1000) throw new Error('Slippage must be between 0.1% and 10%')

    const mine = this.svc.accounts().find(a => a.family === dn.family && a.network === 'mainnet' && a.kind !== 'watch')
    const recipient = (p.recipient ?? '').trim() || mine?.address || ''
    if (!recipient) throw new Error(`Add a ${dn.label}-compatible account first, or paste an address to receive at`)
    if (!validateAddress(dn.family, 'mainnet', recipient)) throw new Error(`That is not a valid ${dn.label} address`)
    const own = this.svc.accounts().some(a => a.family === dn.family && a.network === 'mainnet' && a.address.toLowerCase() === recipient.toLowerCase())

    const fee = this.fee(on.family, amount)
    const q = await this.ports.quote({ origin, dest, amount, refundTo: acct.address, recipient, slippageBps: slip, deadlineMs: this.now() + 30 * 60_000 })
    // Dry-run the deposit transfer NOW, so a balance that cannot cover the amount plus its network fee is reported before anyone confirms
    // (the provider's quote does not know about the fee, and the failure used to appear only after pressing confirm). Nothing is signed or held.
    try { const pre = await this.send.prepare({ accountId: acct.id, assetId: origin.id, to: q.depositAddress, amount: formatPlain(amount + (fee?.amountBase ?? 0n), origin.decimals) }, { internal: true }); this.send.cancel(pre.id) }
    catch (e) {
      const m = (e as Error).message.split('\n')[0]
      throw new Error(/insufficient|not enough|does not cover|balance/i.test(m) ? `${m}. Sell a little less so the network fee fits (for example leave about 0.1 ${origin.symbol} on a native coin).` : m)
    }
    const warnings: string[] = []
    if (!own) warnings.push('You are sending to an address that is not one of your accounts. Check every character: a cross-chain swap cannot be undone.')
    if (slip > 300) warnings.push('High slippage: you could receive noticeably less than quoted.')
    if (q.amountInUsd && q.amountOutUsd && (q.amountInUsd - q.amountOutUsd) / q.amountInUsd > 0.03) warnings.push(`This route returns about ${(((q.amountInUsd - q.amountOutUsd) / q.amountInUsd) * 100).toFixed(1)}% less value than you sell (fees and price impact). Check it is acceptable.`)
    if (!dest.native && dn.family === 'evm' && !findToken(dest.net, dest.id.split(':').slice(2).join(':'))) warnings.push(`${dest.symbol} on ${dn.label} is not on Slint's verified list. Check the contract before swapping.`)
    warnings.push('The swap is paid by a third-party service. If it cannot complete, it refunds to your account on the chain you sold from, minus network fees. Keep this window open or check Activity.')

    const review: BridgeReview = {
      id: randomUUID(), expiresAt: this.now() + QUOTE_TTL, account: { id: acct.id, name: acct.name, address: acct.address },
      sell: { symbol: origin.symbol, decimals: origin.decimals, amountBase: amount.toString(), networkLabel: on.label },
      buy: { symbol: dest.symbol, decimals: dest.decimals, expectedBase: q.amountOut.toString(), minBase: q.minAmountOut.toString(), networkLabel: dn.label },
      recipient, recipientIsOwn: own, depositAddress: q.depositAddress, timeEstimateSec: q.timeEstimateSec, slippageBps: slip, fee: fee ? { bps: fee.bps, amountBase: fee.amountBase.toString(), to: fee.to } : null, usdIn: q.amountInUsd, usdOut: q.amountOutUsd, warnings
    }
    this.reviews.set(review.id, { review, status: { id: review.id, send: 'todo', provider: 'WAITING', finished: false, ok: false }, accountId: acct.id, assetId: origin.id, sellBase: amount, state: 'ready', at: this.now() })
    this.gc(); return review
  }

  cancel(id: string) { const r = this.reviews.get(id); if (r && r.state === 'ready') { r.state = 'invalid'; this.reviews.delete(id) } }
  status(id: string): BridgeStatus { const r = this.reviews.get(id); if (!r) throw new Error('Unknown swap'); return { ...r.status } }

  confirm(id: string): { id: string } {
    const r = this.reviews.get(id)
    if (!r) throw new Error('This quote is no longer valid. Get a new quote.')
    if (r.state !== 'ready') throw new Error(r.state === 'running' || r.state === 'done' ? 'This swap was already started' : 'This quote is no longer valid')
    r.state = 'running' // synchronous flip: a second confirm can never start a second run
    if (this.now() > r.review.expiresAt) { r.state = 'invalid'; throw new Error('Quote expired. Get a new quote.') }
    this.svc._account(r.accountId) // throws LOCKED
    void this.run(r); return { id }
  }

  private async run(r: Stored) {
    const dep = r.review.depositAddress
    try {
      r.status.send = 'active'
      const amountText = formatPlain(r.sellBase, r.review.sell.decimals)
      const rv = await this.send.prepare({ accountId: r.accountId, assetId: r.assetId, to: dep, amount: amountText }, { fee: true, feeBps: FEES.bridgeBps })
      if (rv.to.toLowerCase() !== dep.toLowerCase() || BigInt(rv.amountBase) !== r.sellBase) { this.send.cancel(rv.id); throw new Error('The prepared transfer does not match the quote. Nothing was sent.') }
      const done = await this.send.confirm(rv.id)
      r.status.send = 'done'; r.status.sendHash = done.hash; r.status.sendUrl = done.explorerUrl
    } catch (e) {
      r.status.send = 'failed'; r.status.error = (e as Error).message.split('\n')[0]; r.status.finished = true; r.state = 'done'; return
    }
    const until = this.now() + WATCH_MS
    for (;;) {
      let p: BridgeProgress = { state: 'UNKNOWN' }; try { p = await this.ports.progress(dep) } catch { /* keep watching */ }
      r.status.provider = p.state; if (p.outHash) { r.status.outHash = p.outHash; r.status.outUrl = p.outUrl }
      if (p.state === 'SUCCESS') { r.status.ok = true; break }
      if (p.state === 'REFUNDED') { r.status.error = 'The swap could not complete and was refunded to your account.'; break }
      if (p.state === 'FAILED') { r.status.error = 'The swap failed. Funds already sent are refunded by the provider; check your account in a few minutes.'; break }
      if (this.now() > until) { r.status.error = 'Still waiting after 45 minutes. The provider keeps working; check Activity and the destination account later.'; break }
      await new Promise(res => setTimeout(res, this.pollMs))
    }
    r.status.finished = true; r.state = 'done'
  }

  private gc() { for (const [id, r] of this.reviews) if (r.state !== 'running' && this.now() - r.at > 60 * 60_000) this.reviews.delete(id) }
}
