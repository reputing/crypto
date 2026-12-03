import { randomUUID } from 'node:crypto'
import { Address } from '@ton/core'
import type { SwapReview, SwapStatus, SwapStepView, SwapToken } from '../shared/types'
import { FEES, MAX_SWAP_FEE_BPS } from '../shared/fees'
import { NET_BY_KEY, txUrl } from '../core/networks'
import { parseUnits } from '../core/amounts'
import { findToken, verifiedFor } from '../core/tokens'
import { tonKeyPair } from '../core/wallet'
import { JETTON_GAS, NATIVE_FEE_ESTIMATE, TonError, buildTonTransfer } from '../core/chains/ton'
import { TON_NATIVE, assetInfo, buildSwapMessage, simulate, swapStatus, verifySwapMessage, type SwapMode, type SwapMsg, type TonAssetInfo, type TonSim } from '../core/providers/stonfi'
import type { WalletService } from './service'
import type { ActivityService } from './activity'
import { realPorts, type Ports } from './send-adapters'

const QUOTE_TTL = 90_000
const SWAP_GAS_RESERVE = 350_000_000n      // 0.35 TON kept for the swap message; most of it comes back as excess
export interface TonSwapPorts { assetInfo: typeof assetInfo; simulate: typeof simulate; build: typeof buildSwapMessage; status: typeof swapStatus }
const realSwapPorts: TonSwapPorts = { assetInfo, simulate, build: buildSwapMessage, status: swapStatus }
export interface TonFeeCfg { bps: number; address: string }
export const configuredTonFee = (): TonFeeCfg => ({ bps: FEES.swapBps, address: FEES.tonAddress })
export function activeTonFee(c: TonFeeCfg): { bps: number; address: string } | null {
  if (!c.address.trim() || c.bps <= 0) return null
  if (c.bps > MAX_SWAP_FEE_BPS) throw new Error('The configured Slint fee is above the allowed maximum')
  try { return { bps: c.bps, address: Address.parse(c.address.trim()).toString({ bounceable: false }) } } catch { throw new Error('The configured Slint TON fee address is not a valid TON address') }
}
const norm = (a: string) => Address.parse(a).toString({ urlSafe: true, bounceable: true, testOnly: false })
const same = (a: string, b: string) => { try { return Address.parse(a).equals(Address.parse(b)) } catch { return a === b } }

interface Side { address: string; symbol: string; decimals: number; native: boolean; info: TonAssetInfo | null; wallet?: string; balance?: bigint; verified: boolean; contract?: string }
interface Plan {
  accountId: string; user: string; mode: SwapMode; sell: Side; buy: Side; sellAmount: bigint; swapAmount: bigint; feeAmount: bigint; feeTo: string | null
  sim: TonSim; msg: SwapMsg; minAsk: bigint; queryId: bigint; seqno: number
}
interface Stored { review: SwapReview; plan: Plan; state: 'ready' | 'running' | 'done' | 'invalid'; ok: boolean; at: number }

/** Swaps on TON through STON.fi (Toncoin <-> jettons, jetton <-> jetton). Same review/confirm discipline as the EVM swap. */
export class TonSwapService {
  private reviews = new Map<string, Stored>()
  constructor(
    private svc: WalletService, private activity: ActivityService, private ports: Ports = realPorts, private fee: () => TonFeeCfg = configuredTonFee,
    private sp: TonSwapPorts = realSwapPorts, private now = () => Date.now(), private pollMs = 3000
  ) {}

  has(id: string) { return this.reviews.has(id) }
  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid' }
  tokens(): SwapToken[] {
    const n = NET_BY_KEY.ton
    return [{ address: TON_NATIVE, symbol: n.native.symbol, name: n.native.name, decimals: 9, native: true, verified: true }, ...verifiedFor('ton').map(t => ({ address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, native: false, verified: true }))]
  }

  async quote(p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }): Promise<SwapReview> {
    const acct = this.svc._account(p.accountId)
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    if (acct.family !== 'ton' || acct.network !== 'mainnet') throw new Error('Select a TON account on the main network')
    const [fnet, fenv, ...fr] = p.from.split(':'), [tnet, , ...tr] = p.to.split(':'); const fromId = fr.join(':'), toId = tr.join(':')
    if (fnet !== 'ton' || tnet !== 'ton' || fenv !== 'mainnet') throw new Error('TON swaps run between two assets on the TON main network')
    if (fromId === toId) throw new Error('Choose two different assets')
    const slip = p.slippageBps ?? 100; if (!Number.isInteger(slip) || slip < 10 || slip > 1000) throw new Error('Slippage must be between 0.1% and 10%')
    const fee = activeTonFee(this.fee()); const n = NET_BY_KEY.ton

    const [info, held] = await Promise.all([this.ports.tonInfo('ton', acct.address), this.ports.tonBalances('ton', acct.address)])
    if (info.state === 'frozen') throw new TonError('This TON wallet is frozen and cannot send')
    const native = held.native
    const side = async (id: string, owned: boolean): Promise<Side> => {
      if (id === 'native') return { address: TON_NATIVE, symbol: n.native.symbol, decimals: 9, native: true, info: null, verified: true, balance: native }
      const master = norm(id); const known = findToken('ton', id)
      const h = held.jettons.find(j => same(j.masterFriendly, master) || same(j.master, master))
      if (owned && (!h || h.balance === 0n)) throw new TonError(`This wallet holds no ${known?.symbol ?? 'of that token'}`)
      const ai = await this.sp.assetInfo(master)
      if (ai.blacklisted) throw new TonError(`${ai.symbol || 'This token'} is flagged as a scam or blacklisted on STON.fi. Slint will not swap it.`)
      if (ai.noLiquidity) throw new TonError(`${ai.symbol || 'This token'} has no liquidity on STON.fi, so it cannot be swapped. If it is a look-alike token sent to you, it is probably worthless.`)
      return { address: master, symbol: h?.symbol ?? known?.symbol ?? ai.symbol ?? 'TOKEN', decimals: h?.decimals ?? known?.decimals ?? ai.decimals, native: false, info: ai, wallet: h?.walletAddress, balance: h?.balance, verified: !!known || ai.popular, contract: master }
    }
    const sell = await side(fromId, true), buy = await side(toId, false)
    const mode: SwapMode = sell.native ? 't2j' : buy.native ? 'j2t' : 'j2j'

    const feeGas = fee ? (sell.native ? NATIVE_FEE_ESTIMATE : JETTON_GAS) : 0n
    const reserve = SWAP_GAS_RESERVE + feeGas + 20_000_000n
    let sellAmount: bigint
    if (p.amount === 'max') sellAmount = sell.native ? native - reserve : sell.balance!; else sellAmount = parseUnits(p.amount, sell.decimals)
    if (sellAmount <= 0n) throw new TonError(sell.native ? 'The balance does not cover the network fees' : 'Amount must be greater than zero')
    if (sell.native ? sellAmount + reserve > native : sellAmount > sell.balance!) throw new TonError(sell.native ? 'Insufficient balance for the amount plus network fees' : 'Insufficient token balance')
    if (!sell.native && native < reserve) throw new TonError(`Swapping a token on TON needs about ${Number(reserve) / 1e9} TON for network fees (most of it is returned afterwards). This wallet has ${Number(native) / 1e9} TON. Send it some TON first.`)

    const feeAmount = fee ? (sellAmount * BigInt(fee.bps)) / 10_000n : 0n
    const swapAmount = sellAmount - feeAmount; if (swapAmount <= 0n) throw new TonError('Amount is too small')
    const sim = await this.sp.simulate({ offer: sell.address, ask: buy.address, units: swapAmount, slippageBps: slip })
    if (BigInt(sim.offerUnits) !== swapAmount) throw new Error('The quote does not match the request. Nothing was signed.')
    const minAsk = (BigInt(sim.askUnits) * BigInt(10_000 - slip)) / 10_000n
    const queryId = BigInt(Math.floor(Math.random() * 2 ** 48))
    const msg = await this.sp.build({ sim, mode, user: acct.address, offer: sell.address, ask: buy.address, units: swapAmount, minAsk, queryId })
    const problems = verifySwapMessage(msg, { mode, user: acct.address, router: sim.router.address, routerPtonWallet: sim.router.ptonWalletAddress, offerUnits: swapAmount, minAsk, userOfferWallet: sell.wallet, maxValue: (sell.native ? swapAmount : 0n) + sim.gasBudget + 100_000_000n })
    if (problems.length) throw new Error(`STON.fi returned a transaction that does not match your request (${problems.join('; ')}). Nothing was signed.`)

    const warnings: string[] = []
    if (Number(sim.priceImpact) > 0.03) warnings.push(`Price impact is ${(Number(sim.priceImpact) * 100).toFixed(1)}%: you would receive noticeably less than the market rate.`)
    if (buy.info?.lowLiquidity || sell.info?.lowLiquidity) warnings.push('This token has low liquidity on STON.fi. Prices can move quickly; keep the amount small.')
    if (!buy.verified) warnings.push(`${buy.symbol} is not on Slint's verified list. Check the token before swapping.`)
    if (info.state === 'uninitialized') warnings.push('This wallet has not been used yet. The first transfer also activates it.')
    warnings.push(`About ${Number(sim.gasBudget) / 1e9} TON is attached to cover the swap's network fees; whatever is not used is returned to you.`)
    const steps: SwapStepView[] = [{ key: 'swap', label: `Swap ${sell.symbol} for ${buy.symbol}`, state: 'todo' }, ...(fee && feeAmount > 0n ? [{ key: 'fee' as const, label: 'Slint service fee', state: 'todo' as const }] : [])]
    const review: SwapReview = {
      id: randomUUID(), expiresAt: this.now() + QUOTE_TTL, network: 'ton', networkLabel: n.label, chainId: 0,
      account: { id: acct.id, name: acct.name, address: acct.address },
      sell: { symbol: sell.symbol, decimals: sell.decimals, contract: sell.contract, amountBase: sellAmount.toString() },
      swapAmountBase: swapAmount.toString(),
      buy: { symbol: buy.symbol, decimals: buy.decimals, contract: buy.contract, expectedBase: sim.askUnits, minBase: minAsk.toString(), verified: buy.verified },
      fee: fee && feeAmount > 0n ? { bps: fee.bps, amountBase: feeAmount.toString(), to: fee.address } : null,
      slippageBps: slip, spender: sim.router.address, needsApproval: false,
      gas: { amountBase: reserve.toString(), symbol: n.native.symbol, note: 'Reserved for the swap and the fee transfer; most of the swap part is returned.' },
      steps, warnings
    }
    this.reviews.set(review.id, { review, plan: { accountId: acct.id, user: acct.address, mode, sell, buy, sellAmount, swapAmount, feeAmount, feeTo: fee && feeAmount > 0n ? fee.address : null, sim, msg, minAsk, queryId, seqno: info.seqno }, state: 'ready', ok: false, at: this.now() })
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
    void this.run(r)
    return { id }
  }

  private sleep = () => new Promise(res => setTimeout(res, this.pollMs))
  private setStep(r: Stored, key: SwapStepView['key'], patch: Partial<SwapStepView>) { const s = r.review.steps.find(x => x.key === key); if (s) Object.assign(s, patch) }

  private async run(r: Stored) {
    let swapped = false
    try {
      for (const step of r.review.steps) {
        this.setStep(r, step.key, { state: 'active' })
        try {
          const hash = step.key === 'swap' ? await this.doSwap(r) : await this.doFee(r)
          this.setStep(r, step.key, { state: 'done', hash, explorerUrl: txUrl(NET_BY_KEY.ton, hash) })
          if (step.key === 'swap') swapped = true
        } catch (e) {
          const msg = (e as Error).message.split('\n')[0]
          this.setStep(r, step.key, { state: 'failed', error: step.key === 'fee' && swapped ? `The swap went through, but the fee transfer did not: ${msg}` : msg })
          for (const s of r.review.steps) if (s.state === 'todo') s.state = 'skipped'
          r.ok = swapped; return
        }
      }
      r.ok = true
    } finally { r.state = 'done' }
  }

  /** Signs and sends one wallet message, then waits until the wallet transaction is on-chain. */
  private async send(r: Stored, build: (seqno: number, key: { publicKey: Uint8Array; secretKey: Uint8Array }) => ReturnType<typeof buildTonTransfer>, note: string, local: { to: string; symbol: string; contract?: string; amount: bigint; decimals: number }, seqnoWas?: number): Promise<string> {
    const p = r.plan; const acct = this.svc._account(p.accountId)
    let info = await this.ports.tonInfo('ton', acct.address)
    if (seqnoWas !== undefined) { // wait for the previous message to bump the sequence number
      for (let i = 0; i < 60 && info.seqno <= seqnoWas; i++) { await this.sleep(); info = await this.ports.tonInfo('ton', acct.address) }
      if (info.seqno <= seqnoWas) throw new Error('The previous step is not recorded by the wallet yet')
    } else if (info.seqno !== p.seqno) throw new Error('Account activity changed since review (sequence number). Get a new quote.')
    const seed = this.svc._privateKey(acct.id); const kp = tonKeyPair(seed); seed.fill(0)
    let built: ReturnType<typeof buildTonTransfer>
    try { built = build(info.seqno, kp) } finally { kp.secretKey.fill(0) }
    if (!same(built.from, acct.address)) throw new TonError('Key does not match the paying account')
    this.activity.addLocal({ hash: built.messageHash, accountId: acct.id, network: 'ton', chain: 'ton', env: 'mainnet', to: local.to, symbol: local.symbol, contract: local.contract, amountBase: local.amount.toString(), decimals: local.decimals, dp: 4, createdAt: this.now(), status: 'pending', note })
    try { await this.ports.tonSendBoc('ton', built.boc) }
    catch (e) {
      let s = 'notfound'; try { s = await this.ports.tonMessage('ton', built.messageHash) } catch { /* provider down */ }
      if (s === 'notfound') { this.activity.setStatus(built.messageHash, 'unknown'); throw new Error(`Broadcast result is unknown (${(e as Error).message.split('\n')[0].slice(0, 80)}). Check Activity before trying again.`) }
    }
    const deadline = this.now() + 3 * 60_000
    for (;;) {
      let s = 'notfound'; try { s = await this.ports.tonMessage('ton', built.messageHash) } catch { /* retry */ }
      if (s === 'confirmed') { this.activity.setStatus(built.messageHash, 'confirmed'); break }
      if (s === 'failed') { this.activity.setStatus(built.messageHash, 'failed'); throw new Error('The wallet transaction failed on the network') }
      if (this.now() > deadline) throw new Error('Still waiting for the network after 3 minutes. Check Activity; the fee has not been taken.')
      await this.sleep()
    }
    r.plan.seqno = info.seqno
    return built.messageHash
  }

  private async doSwap(r: Stored): Promise<string> {
    const p = r.plan; const acct = this.svc._account(p.accountId)
    const hash = await this.send(r, (seqno, kp) => buildTonTransfer({ variant: acct.variant ?? 'v4r2', env: 'mainnet', publicKey: kp.publicKey, secretKey: kp.secretKey, seqno, to: p.msg.to, amount: p.msg.value, raw: { to: p.msg.to, value: p.msg.value, body: p.msg.body, bounce: true } }),
      `Swap to ${p.buy.symbol}`, { to: p.msg.to, symbol: p.sell.symbol, contract: p.sell.contract, amount: p.swapAmount, decimals: p.sell.decimals })
    // the wallet message is only the start: the DEX settles in later messages. The fee is taken only once it reports success.
    const deadline = this.now() + 4 * 60_000
    for (;;) {
      let s: 'pending' | 'ok' | 'refunded' = 'pending'; try { s = await this.sp.status({ routerAddress: p.sim.router.address, owner: acct.address, queryId: p.queryId.toString() }) } catch { /* retry */ }
      if (s === 'ok') return hash
      if (s === 'refunded') throw new Error('The pool refunded your tokens (the price moved past your slippage, or the pool changed). Nothing was lost except network fees.')
      if (this.now() > deadline) throw new Error('The swap is still settling after 4 minutes. Check your balances and Activity; the fee has not been taken.')
      await this.sleep()
    }
  }

  private async doFee(r: Stored): Promise<string> {
    const p = r.plan; const acct = this.svc._account(p.accountId); const to = p.feeTo!
    return this.send(r, (seqno, kp) => buildTonTransfer({ variant: acct.variant ?? 'v4r2', env: 'mainnet', publicKey: kp.publicKey, secretKey: kp.secretKey, seqno, to, amount: p.feeAmount, jetton: p.sell.native ? undefined : { walletAddress: p.sell.wallet! } }),
      'Slint swap fee', { to, symbol: p.sell.symbol, contract: p.sell.contract, amount: p.feeAmount, decimals: p.sell.decimals }, p.seqno)
  }
}
