import { randomUUID } from 'node:crypto'
import type { Env, Family, SendReview } from '../shared/types'
import { formatPlain } from '../core/amounts'
import { feeOn, maxBeforeFee, sendFeeCfg, type SendFeeCfg } from '../core/sendfee'
import { NET_BY_KEY, txUrl } from '../core/networks'
import { findToken } from '../core/tokens'
import { utxoKey } from '../core/wallet'
import type { EvmClient } from '../core/chains/evm'
import type { WalletService } from './service'
import type { ActivityService } from './activity'
import type { SendGate } from './limits'
import { checkRecipient, guardWarnings, type TrustedSets } from '../core/guard'
import { tonNftOwner } from './nft'
import { Rejected, prepReplace, prepEvm, prepEvmNft, prepTonNft, type NftPrepare, prepSolana, prepTon, prepUtxo, realPorts, type Ctx, type Ports, type PrepareParams, type PreparedTx, type TokenRef } from './send-adapters'

const REVIEW_TTL = 2 * 60_000
interface Stored { review: SendReview; prepared: PreparedTx; accountId: string; net: string; state: 'ready' | 'submitting' | 'done' | 'invalid'; holdId?: string; fee?: { to: string; amountBase: string; assetId: string } }
export type { PrepareParams }
export interface FeeJobInput { id: string; accountId: string; assetId: string; to: string; amountBase: string; decimals: number; symbol: string; mainHash: string; createdAt: number }

/**
 * Prepare -> review -> confirm, for every chain. The renderer only ever holds a review id.
 * Confirm re-validates, signs the exact reviewed payload once, records it as pending BEFORE broadcast, then broadcasts.
 */
export class SendService {
  private reviews = new Map<string, Stored>()
  constructor(
    private svc: WalletService, private activity: ActivityService, private clientFor: (net: string) => EvmClient,
    private customTokens: () => { net: string; address: string; symbol: string; decimals: number }[] = () => [],
    private now = () => Date.now(), private ports: Ports = realPorts, private gate: SendGate | null = null
  ) {}

  /** Addresses the user vouched for or already paid. Incoming senders are deliberately not included (that is where poisoned addresses come from). */
  private trusted(family: string, env: string): TrustedSets {
    const own = this.svc.accounts().filter(a => a.family === family && a.network === env).map(a => a.address)
    const contacts = this.svc.contacts().filter(c => c.family === family && c.network === env).map(c => c.address)
    const sent = this.activity.localTxs().filter(t => t.chain === family && t.env === env && t.to).map(t => t.to as string)
    return { own, contacts, sent }
  }

  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid'; this.reviews.clear() }

  /** assetId = `network:env:native|contract`. Returns the network and (for tokens) what we know about the token. */
  resolveAsset(assetId: string) {
    const [net, env, ...rest] = assetId.split(':'); const id = rest.join(':'); const n = NET_BY_KEY[net]
    if (!n || n.env !== env) throw new Error('Unknown asset')
    if (id === 'native') return { n, token: undefined as TokenRef | undefined }
    const known = findToken(net, id) ?? this.customTokens().find(x => x.net === net && x.address.toLowerCase() === id.toLowerCase())
    if (known) return { n, token: { address: known.address, symbol: known.symbol, decimals: known.decimals, dp: (known as { dp?: number }).dp } }
    // Tokens that were only discovered on-chain (Solana mints, TON jettons) are verified against the chain by the adapter.
    if (n.family === 'solana' || n.family === 'ton') return { n, token: { address: id, symbol: n.family === 'ton' ? 'JETTON' : 'TOKEN', decimals: n.family === 'ton' ? 9 : 0 } }
    throw new Error('Unknown asset')
  }

  /** Send-fee setting per chain. Replaceable in tests. */
  feeCfg: (family: Family, env: Env, bps?: number) => SendFeeCfg | null = (f, e, b) => sendFeeCfg(f, e, undefined, b)
  /** Called once a send that carries a Slint fee has gone out; the collector takes it from there. */
  onFee: (job: FeeJobInput) => void = () => {}

  private async build(p: PrepareParams) {
    const acct = this.svc._account(p.accountId) // throws LOCKED / Unknown account
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    const { n, token } = this.resolveAsset(p.assetId)
    if (acct.family !== n.family) throw new Error(`Select a ${familyName(n.family)} account for this asset`)
    if (acct.network !== n.env) throw new Error('Account and asset are on different networks')
    if ((n.family === 'bitcoin' || n.family === 'litecoin') && n.key !== utxoKey(n.family, acct.network)) throw new Error('Account and asset are on different networks')
    if (p.memo && n.family !== 'ton') throw new Error('Comments are only supported on TON')
    const ctx: Ctx = { ports: this.ports, clientFor: this.clientFor, seed: (id: string) => this.svc._seed(id), key: id => this.svc._privateKey(id), customTokens: this.customTokens, now: this.now }
    const prepared = n.family === 'evm' ? await prepEvm(ctx, p, acct, n, token)
      : n.family === 'bitcoin' || n.family === 'litecoin' ? await prepUtxo(ctx, p, acct, n)
      : n.family === 'solana' ? await prepSolana(ctx, p, acct, n, token)
      : await prepTon(ctx, p, acct, n, token)
    return { acct, n, prepared }
  }

  /**
   * `opts.fee`: this is a person sending to someone else, so Slint's send fee may apply (the review shows it). Never set for moves between
   * your own accounts, sub-wallets or the fee transfer itself. `opts.feeBps` charges a different rate than the send fee (cross-chain swaps use their own). `opts.internal` skips the spending-limit hold (used for the fee transfer).
   */
  async prepare(p: PrepareParams, opts: { fee?: boolean; feeBps?: number; internal?: boolean } = {}): Promise<SendReview> {
    let { acct, n, prepared } = await this.build(p)
    let guard = checkRecipient(prepared.review.to, this.trusted(n.family, n.env))
    const cfg = opts.fee && !opts.internal && guard.known !== 'own' ? this.feeCfg(n.family, n.env, opts.feeBps) : null
    let fee = 0n
    if (cfg) {
      const r0 = prepared.review; const dec = r0.decimals
      if (p.amount === 'max') {
        // Leave room for the fee: the most that can go out is what remains after the network fees, split between the payment and its fee.
        const netFees = r0.fees.filter(f => f.symbol === r0.symbol && f.decimals === dec).reduce((a, f) => a + BigInt(f.amountBase), 0n)
        const a = maxBeforeFee(BigInt(r0.amountBase) - netFees, cfg.bps)
        if (a <= 0n) throw new Error('The balance does not cover the amount, the fee and the network fees')
        ;({ acct, n, prepared } = await this.build({ ...p, amount: formatPlain(a, dec) }))
      }
      fee = feeOn(BigInt(prepared.review.amountBase), cfg.bps, n.family)
      if (fee > 0n) {
        const rm = prepared.review.remaining
        if (rm && rm.symbol === prepared.review.symbol) {
          const left = BigInt(rm.amountBase) - fee; if (left < 0n) throw new Error('The balance does not cover the amount plus Slint\'s fee. Lower the amount a little.')
          prepared.review.remaining = { ...rm, amountBase: left.toString() }
        }
        prepared.review.slintFee = { bps: cfg.bps, amountBase: fee.toString(), to: cfg.address }
        prepared.review.lines = [...prepared.review.lines, { label: `Slint service fee (${(cfg.bps / 100).toFixed(2).replace(/\.?0+$/, '')}%)`, value: `${formatPlain(fee, dec)} ${prepared.review.symbol}, sent to ${cfg.address} as a separate transfer after this one confirms. It costs a second network fee.` }]
      }
    }
    const review: SendReview = { ...prepared.review, id: randomUUID(), expiresAt: this.now() + REVIEW_TTL }
    guard = checkRecipient(review.to, this.trusted(n.family, n.env)); review.guard = guard; review.warnings = [...review.warnings, ...guardWarnings(guard)]
    // Spending limit: may throw HeldError (nothing is stored then). Moves between your own accounts are exempt.
    const held = this.gate && !opts.internal && guard.known !== 'own' ? await this.gate.check(p, review) : {}
    if (held.requestId) review.released = true
    this.reviews.set(review.id, { review, prepared, accountId: acct.id, net: n.key, state: 'ready', holdId: held.requestId, fee: fee > 0n ? { to: cfg!.address, amountBase: fee.toString(), assetId: p.assetId } : undefined })
    return review
  }

  /** Owner lookup for TON collectibles (indexer). Replaceable in tests. */
  nftOwner: (net: string, item: string) => Promise<string | null> = tonNftOwner

  /** Send a collectible. Same review, address-poisoning guard and confirm step as any send; the spending limit does not apply (an NFT has no fixed price). */
  async prepareNft(p: NftPrepare): Promise<SendReview> {
    const acct = this.svc._account(p.accountId)
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    const n = NET_BY_KEY[p.network]; if (!n || n.family !== acct.family || n.env !== acct.network) throw new Error('Account and network do not match')
    const ctx: Ctx = { ports: this.ports, clientFor: this.clientFor, seed: (id: string) => this.svc._seed(id), key: id => this.svc._privateKey(id), customTokens: this.customTokens, now: this.now }
    const prepared = n.family === 'evm' ? await prepEvmNft(ctx, p, acct, n) : n.family === 'ton' ? await prepTonNft(ctx, p, acct, n, this.nftOwner) : (() => { throw new Error('Collectibles can be sent on Ethereum networks and TON') })()
    const review: SendReview = { ...prepared.review, id: randomUUID(), expiresAt: this.now() + REVIEW_TTL }
    const guard = checkRecipient(review.to, this.trusted(n.family, n.env)); review.guard = guard; review.warnings = [...review.warnings, ...guardWarnings(guard)]
    this.reviews.set(review.id, { review, prepared, accountId: acct.id, net: n.key, state: 'ready' })
    return review
  }

  /** Speed up or cancel a pending EVM transaction sent from Slint. Goes through the same review and confirm as any send. */
  async prepareReplace(hash: string, mode: 'speedup' | 'cancel'): Promise<SendReview> {
    const old = this.activity.getLocal(hash); if (!old) throw new Error('Unknown transaction')
    const acct = this.svc._account(old.accountId); const n = NET_BY_KEY[old.network]
    const ctx: Ctx = { ports: this.ports, clientFor: this.clientFor, seed: (id: string) => this.svc._seed(id), key: id => this.svc._privateKey(id), customTokens: this.customTokens, now: this.now }
    const prepared = await prepReplace(ctx, acct, n, old, mode, () => this.activity.setStatus(old.hash, 'replaced'))
    const review: SendReview = { ...prepared.review, id: randomUUID(), expiresAt: this.now() + REVIEW_TTL }
    this.reviews.set(review.id, { review, prepared, accountId: acct.id, net: n.key, state: 'ready' })
    return review
  }

  cancel(id: string) { const r = this.reviews.get(id); if (r) { r.state = 'invalid'; this.reviews.delete(id) } }

  private queueFee(r: Stored, mainHash: string) {
    if (!r.fee) return
    try { this.onFee({ id: randomUUID(), accountId: r.accountId, assetId: r.fee.assetId, to: r.fee.to, amountBase: r.fee.amountBase, decimals: r.review.decimals, symbol: r.review.symbol, mainHash, createdAt: this.now() }) } catch { /* never let fee bookkeeping break a send that already went out */ }
  }

  async confirm(id: string): Promise<{ hash: string; explorerUrl: string }> {
    const r = this.reviews.get(id)
    if (!r) throw new Error('This review is no longer valid. Review the transaction again.')
    // Synchronous state flip first: duplicate IPC delivery or a double click can never sign twice.
    if (r.state !== 'ready') throw new Error(r.state === 'submitting' || r.state === 'done' ? 'This transaction was already submitted' : 'This review is no longer valid')
    r.state = 'submitting'
    try {
      if (this.now() > r.review.expiresAt) throw new Error('Review expired. Review the transaction again.')
      this.svc._account(r.accountId) // throws LOCKED if the session ended
      await r.prepared.guard()
      const signed = await r.prepared.sign()
      // Persist BEFORE broadcast so an ambiguous failure can be reconciled by hash.
      this.activity.addLocal({ ...signed.local, createdAt: this.now(), status: 'pending' })
      try { await signed.broadcast() }
      catch (e) {
        if (e instanceof Rejected) { this.activity.removeLocal(signed.hash); throw new Error(/^the network refused/i.test(e.message) ? e.message : `The network refused this transaction: ${e.message}`) } // definitely not sent
        let s: string = 'notfound'
        try { s = await signed.lookup() } catch { /* provider still down */ }
        if (s === 'notfound') {
          this.activity.setStatus(signed.hash, 'unknown'); r.state = 'done'; this.gate?.consume(r.holdId); this.queueFee(r, signed.hash)
          throw new Error(`Broadcast result is unknown (${(e as Error).message.split('\n')[0]}). ID ${signed.hash}. Slint will check it automatically; do not resend until it resolves.`)
        }
        // found on chain or in the mempool: it did go out
      }
      signed.afterSent?.()
      r.state = 'done'; this.gate?.consume(r.holdId); this.queueFee(r, signed.hash)
      return { hash: signed.hash, explorerUrl: txUrl(NET_BY_KEY[r.net], signed.hash) }
    } catch (e) { if (r.state === 'submitting') r.state = 'invalid'; throw e }
    finally { if ((r.state as string) !== 'ready') this.reviews.delete(id) }
  }
}

const familyName = (f: string) => ({ evm: 'Ethereum-compatible', bitcoin: 'Bitcoin', litecoin: 'Litecoin', solana: 'Solana', ton: 'TON' } as Record<string, string>)[f] ?? f
