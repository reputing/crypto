import { randomUUID } from 'node:crypto'
import type { HeldSend, SendReview } from '../shared/types'
import { fmtUnits } from '../shared/format'
import type { PrepareParams } from './send-adapters'
import type { WalletService } from './service'

/** How long a released send stays usable. After that the request lapses and must be made again. */
const RELEASE_WINDOW_MS = 24 * 60 * 60_000

/** Thrown from prepare() when a send is above the spending limit and still waiting. The message is what the user reads. */
export class HeldError extends Error {
  constructor(public held: HeldSend, created: boolean) {
    const at = new Date(held.releaseAt).toLocaleString([], { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' })
    super(`${created ? 'This send is above your spending limit, so it is on hold' : 'This send is still on hold'} until ${at}. You can cancel it any time under Security > Sends on hold. After that time, review it again and confirm.`)
    this.name = 'HeldError'
  }
}

type GateSvc = Pick<WalletService, 'security' | 'held' | 'addHeld' | 'removeHeld'>

/**
 * Spending limit with a time delay. A send worth at least the limit is not signed straight away: it is put on hold for N
 * minutes and can be cancelled meanwhile. This is for the day someone else gets into your unlocked computer: they can
 * start a big send, but they cannot finish it before you see the notification and cancel.
 *
 * Fails closed: if the value of the send cannot be priced, it is treated as above the limit.
 * Sends to your own accounts are exempt (moving between your own wallets is not what this protects against).
 */
export class SendGate {
  constructor(private svc: GateSvc, private usdOf: (r: SendReview) => Promise<number | null>, private now = () => Date.now(), public onHeld: (h: HeldSend) => void = () => {}) {}

  private same(h: HeldSend, p: PrepareParams) { return h.accountId === p.accountId && h.assetId === p.assetId && h.amount === p.amount && h.to.trim().toLowerCase() === p.to.trim().toLowerCase() }

  /** Returns {} when the send may proceed, {requestId} when it proceeds because a hold has been released. Throws HeldError otherwise. */
  async check(p: PrepareParams, review: SendReview): Promise<{ requestId?: string }> {
    const { enabled, usd: limit, delayMinutes } = this.svc.security().sendLimit
    if (!enabled) return {}
    const usd = await this.usdOf(review).catch(() => null)
    if (usd !== null && usd < limit) return {}
    const t = this.now(); const hit = this.svc.held(t).find(h => this.same(h, p))
    if (hit) { if (t >= hit.releaseAt) return { requestId: hit.id }; throw new HeldError(hit, false) }
    const amt = review.amountBase === '0' ? p.amount : fmtUnits(review.amountBase, review.decimals, Math.min(review.decimals, 8))
    const h: HeldSend = { id: randomUUID(), createdAt: t, releaseAt: t + delayMinutes * 60_000, expiresAt: t + delayMinutes * 60_000 + RELEASE_WINDOW_MS,
      accountId: p.accountId, assetId: p.assetId, to: p.to.trim(), amount: p.amount, speed: p.speed, memo: p.memo,
      label: `${amt} ${review.symbol} on ${review.networkLabel} to ${review.to.slice(0, 10)}…${review.to.slice(-6)}`, usd }
    this.svc.addHeld(h); this.onHeld(h); throw new HeldError(h, true)
  }
  /** Called after the released send actually went out, so the same hold cannot be used twice. */
  consume(id: string | undefined) { if (id) this.svc.removeHeld(id) }
}
