import fs from 'node:fs'
import path from 'node:path'
import { formatPlain } from '../core/amounts'
import { NET_BY_KEY } from '../core/networks'
import type { SwapReview, SwapStatus, SwapToken } from '../shared/types'

export interface ConvertCfg { enabled: boolean; minUsd: number; keepNativeUsd: number; payout: Record<'evm' | 'solana' | 'ton', string> }
export interface FeeAddrs { evm?: string; solana?: string; ton?: string }
export interface ConvertRecord { at: number; net: string; sold: string; amount: string; got?: string; status: 'done' | 'failed' | 'skipped'; note?: string }
export interface SwapPort {
  networks(): { key: string }[]
  tokens(net: string): SwapToken[]
  quote(p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }): Promise<SwapReview>
  confirm(id: string): { id: string }
  status(id: string): SwapStatus
}
export interface FolioPort {
  balanceOf(net: string, address: string, contract?: string): bigint | null
  heldTokens(net: string, address: string): { address: string; balance: string; decimals: number }[]
  usdValue(net: string, contract: string | undefined, amountBase: string, decimals: number): Promise<number | null>
}
interface AcctPort { accounts(): { id: string; family: string; network: string; kind: string; address: string }[] }

const RETRY_AFTER_MS = 6 * 3_600_000
const sameAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Turns the fees that pile up at the owner's fee addresses into one payout stablecoin per chain. It only acts when a configured fee address
 * is a signing account in THIS wallet and the owner switched it on, so on every other install it does nothing.
 * Safety: only registry-verified tokens with a price are touched (an airdropped scam token is never swapped), the quote must go to the
 * payout asset, any price-impact warning cancels the attempt, and a failure backs off for hours instead of retrying in a loop.
 * These swaps use a swap engine configured with no Slint fee, so the owner does not pay a fee to themselves.
 */
export class FeeConverter {
  private log: ConvertRecord[] = []; private cooldown = new Map<string, number>(); private busy = false; private timer: NodeJS.Timeout | null = null
  constructor(private dir: string, private svc: AcctPort, private swap: SwapPort, private folio: FolioPort, private cfg: () => ConvertCfg, private addrs: () => FeeAddrs, private now = () => Date.now(), private pollMs = 3000) {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (Array.isArray(j.log)) this.log = j.log } catch { /* first run */ }
  }
  private get file() { return path.join(this.dir, 'fee-convert.json') }
  private save() { fs.mkdirSync(this.dir, { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify({ log: this.log.slice(-300) }), { mode: 0o600 }); fs.renameSync(t, this.file) }
  history() { return this.log.map(l => ({ ...l })) }
  private note(r: ConvertRecord) { this.log.push(r); this.save() }

  /** One pass: at most one swap, so a problem can never fan out into many. Returns true if a swap was attempted. */
  async tick(): Promise<boolean> {
    const c = this.cfg(); if (!c.enabled || this.busy) return false
    let accts: ReturnType<AcctPort['accounts']>; try { accts = this.svc.accounts() } catch { return false } // locked
    this.busy = true
    try {
      const a = this.addrs()
      for (const fam of ['evm', 'solana', 'ton'] as const) {
        const addr = a[fam]?.trim(); if (!addr) continue
        const acct = accts.find(x => x.family === fam && x.network === 'mainnet' && x.kind !== 'watch' && sameAddr(x.address, addr)); if (!acct) continue
        const nets = fam === 'evm' ? this.swap.networks().map(n => n.key).filter(k => NET_BY_KEY[k]?.family === 'evm') : [fam]
        for (const net of nets) { if (await this.net(c, fam, net, acct.id, addr)) return true }
      }
      return false
    } finally { this.busy = false }
  }

  private async net(c: ConvertCfg, fam: 'evm' | 'solana' | 'ton', net: string, accountId: string, addr: string): Promise<boolean> {
    const tokens = this.swap.tokens(net); const want = c.payout[fam]
    const payout = tokens.find(t => !t.native && t.verified && t.symbol === want); if (!payout) return false
    const cands: { t: SwapToken; bal: bigint }[] = []
    const nat = tokens.find(t => t.native); const nb = this.folio.balanceOf(net, addr); if (nat && nb && nb > 0n) cands.push({ t: nat, bal: nb })
    for (const h of this.folio.heldTokens(net, addr)) { const t = tokens.find(x => !x.native && x.verified && x.address.toLowerCase() === h.address.toLowerCase()); if (t && t.symbol !== want && BigInt(h.balance) > 0n) cands.push({ t, bal: BigInt(h.balance) }) }
    for (const { t, bal } of cands) {
      const key = `${net}|${t.address}`; if ((this.cooldown.get(key) ?? 0) > this.now()) continue
      const usd = await this.folio.usdValue(net, t.native ? undefined : t.address, bal.toString(), t.decimals).catch(() => null)
      if (usd === null || usd <= 0) continue // unpriced: leave it alone
      let sell = bal
      if (t.native) { const per = usd / Number(formatPlain(bal, t.decimals)); const keep = BigInt(Math.floor((c.keepNativeUsd / per) * 10 ** t.decimals)); sell = bal - keep }
      const sellUsd = usd * (Number(sell) / Number(bal)); if (sell <= 0n || sellUsd < c.minUsd) continue
      return await this.run(net, accountId, t, payout, sell, key)
    }
    return false
  }

  private async run(net: string, accountId: string, sell: SwapToken, payout: SwapToken, amount: bigint, key: string): Promise<boolean> {
    const id = (t: SwapToken) => `${net}:mainnet:${t.native ? 'native' : t.address}`
    const rec: ConvertRecord = { at: this.now(), net, sold: sell.symbol, amount: formatPlain(amount, sell.decimals), status: 'failed' }
    const fail = (note: string, status: ConvertRecord['status'] = 'failed') => { this.cooldown.set(key, this.now() + RETRY_AFTER_MS); this.note({ ...rec, status, note }); return true }
    try {
      const r = await this.swap.quote({ accountId, from: id(sell), to: id(payout), amount: rec.amount, slippageBps: 100 })
      if (r.buy.symbol !== payout.symbol || !r.buy.verified) return fail('the quote did not go to the payout asset', 'skipped')
      if (r.warnings.length) return fail(`the quote carried a warning: ${r.warnings[0].slice(0, 120)}`, 'skipped')
      if (r.fee) return fail('a Slint fee was attached to an owner conversion', 'skipped') // the owner's own engine must have no fee
      this.swap.confirm(r.id)
      for (let i = 0; i < 400; i++) { const s = this.swap.status(r.id); if (s.finished) { if (!s.ok) return fail('the swap did not complete'); this.note({ ...rec, status: 'done', got: `about ${formatPlain(BigInt(r.buy.expectedBase), r.buy.decimals)} ${payout.symbol}` }); return true } await new Promise(res => setTimeout(res, this.pollMs)) }
      return fail('the swap did not finish in time')
    } catch (e) { return fail((e as Error).message.split('\n')[0].slice(0, 160)) }
  }
  start(everyMs = 15 * 60_000) { this.stop(); this.timer = setInterval(() => void this.tick().catch(() => {}), everyMs) }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }
}
