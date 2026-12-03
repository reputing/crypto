import { randomUUID } from 'node:crypto'
import { encodeFunctionData, getAddress, isAddress, parseAbi, type Hex } from 'viem'
import type { SwapReview, SwapStatus, SwapStepView, SwapToken } from '../shared/types'
import { FEES, MAX_SWAP_FEE_BPS } from '../shared/fees'
import { NET_BY_KEY, txUrl } from '../core/networks'
import { parseUnits } from '../core/amounts'
import { findToken, verifiedFor } from '../core/tokens'
import { receiptStatus, signEvm, type EvmClient, type UnsignedEvm } from '../core/chains/evm'
import { AUGUSTUS, NATIVE_TOKEN, PARASWAP_NETWORKS, buildTx, getPrice, verifySwapTx, swapMinOut, type BuiltTx, type PriceRoute } from '../core/providers/paraswap'
import type { WalletService } from './service'
import type { ActivityService } from './activity'

const ERC20 = parseAbi(['function approve(address spender, uint256 amount) returns (bool)', 'function transfer(address to, uint256 amount) returns (bool)', 'function allowance(address owner, address spender) view returns (uint256)', 'function balanceOf(address) view returns (uint256)'])
const QUOTE_TTL = 90_000
// Conservative gas budgets used to keep enough native coin for every step (approve, swap, fee transfer).
const GAS = { approve: 70_000n, swap: 500_000n, feeNative: 21_000n, feeToken: 75_000n }

export interface SwapPorts { price: typeof getPrice; build: typeof buildTx }
export interface SwapFee { bps: number; address: string }
type Cfg = () => SwapFee
export const configuredFee = (): SwapFee => ({ bps: FEES.swapBps, address: FEES.evmAddress })
/** Normalises and validates the fee config. Returns null (no fee) when no address is set; throws on an unsafe config. */
export function activeFee(c: SwapFee): { bps: number; address: string } | null {
  if (!c.address.trim() || c.bps <= 0) return null
  if (!isAddress(c.address.trim(), { strict: false })) throw new Error('The configured Slint fee address is not a valid EVM address')
  if (c.bps > MAX_SWAP_FEE_BPS) throw new Error('The configured Slint fee is above the allowed maximum')
  return { bps: c.bps, address: getAddress(c.address.trim()) }
}

interface TokenRef { address: string; symbol: string; decimals: number; native: boolean; dp: number; verified: boolean }
interface Plan {
  net: string; env: 'mainnet' | 'testnet'; chainId: number; accountId: string; from: string
  sell: TokenRef; buy: TokenRef; sellAmount: bigint; swapAmount: bigint; feeAmount: bigint; feeTo: string | null
  swapTx: BuiltTx; needsApproval: boolean; spender: string; minOut: bigint
}
interface Stored { review: SwapReview; plan: Plan; state: 'ready' | 'running' | 'done' | 'invalid'; ok: boolean; at: number }

export class SwapService {
  private reviews = new Map<string, Stored>()
  constructor(
    private svc: WalletService, private activity: ActivityService, private clientFor: (net: string) => EvmClient,
    private customTokens: () => { net: string; address: string; symbol: string; decimals: number }[] = () => [],
    private now = () => Date.now(), private fee: Cfg = configuredFee, private ports: SwapPorts = { price: getPrice, build: buildTx }, private pollMs = 3000
  ) {}

  has(id: string) { return this.reviews.has(id) }
  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid' }

  networks() { return Object.keys(PARASWAP_NETWORKS).map(k => ({ key: k, label: NET_BY_KEY[k].label })) }
  tokens(net: string): SwapToken[] {
    const n = NET_BY_KEY[net]; if (!n || n.family !== 'evm' || !PARASWAP_NETWORKS[net]) return []
    const verified = verifiedFor(net).map(t => ({ address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, native: false, verified: true }))
    const custom = this.customTokens().filter(t => t.net === net).map(t => ({ address: t.address, symbol: t.symbol, name: t.symbol, decimals: t.decimals, native: false, verified: false }))
    return [{ address: NATIVE_TOKEN, symbol: n.native.symbol, name: n.native.name, decimals: 18, native: true, verified: true }, ...verified, ...custom]
  }
  private ref(net: string, id: string): TokenRef {
    const n = NET_BY_KEY[net]
    if (id === 'native') return { address: NATIVE_TOKEN, symbol: n.native.symbol, decimals: 18, native: true, dp: 8, verified: true }
    const t = findToken(net, id); if (t) return { address: getAddress(t.address), symbol: t.symbol, decimals: t.decimals, native: false, dp: t.dp, verified: t.verified }
    const c = this.customTokens().find(x => x.net === net && x.address.toLowerCase() === id.toLowerCase()); if (c) return { address: getAddress(c.address), symbol: c.symbol, decimals: c.decimals, native: false, dp: 4, verified: false }
    throw new Error('Unknown asset')
  }

  async quote(p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }): Promise<SwapReview> {
    const acct = this.svc._account(p.accountId)
    if (acct.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    const [net, env, ...r1] = p.from.split(':'); const [net2, , ...r2] = p.to.split(':')
    const n = NET_BY_KEY[net]
    if (!n || n.family !== 'evm') throw new Error('Swaps work on Ethereum-compatible networks')
    if (net !== net2) throw new Error('Choose two assets on the same network. Swaps never cross networks.')
    const chainId = PARASWAP_NETWORKS[net]; if (!chainId || n.env !== 'mainnet' || env !== 'mainnet') throw new Error('Swaps are available on Ethereum, Base, Optimism, Arbitrum, Polygon, BNB Chain and Avalanche (main networks only)')
    if (acct.family !== 'evm' || acct.network !== 'mainnet') throw new Error('Select an Ethereum-network account on the main network')
    const sell = this.ref(net, r1.join(':')), buy = this.ref(net, r2.join(':'))
    if (sell.address === buy.address) throw new Error('Choose two different assets')
    const slip = p.slippageBps ?? 100; if (!Number.isInteger(slip) || slip < 10 || slip > 1000) throw new Error('Slippage must be between 0.1% and 10%')
    const fee = activeFee(this.fee()); const client = this.clientFor(net); const user = getAddress(acct.address)

    const [nativeBal, fees] = await Promise.all([client.getBalance({ address: user }), client.estimateFeesPerGas()])
    const maxFeePerGas = fees.maxFeePerGas ?? (fees as { gasPrice?: bigint }).gasPrice; if (!maxFeePerGas) throw new Error('Fee estimate unavailable')
    const feeGas = sell.native ? GAS.feeNative : GAS.feeToken
    const allowance = async (spender: string) => sell.native ? 0n : (await client.readContract({ address: sell.address as Hex, abi: ERC20, functionName: 'allowance', args: [user, spender as Hex] })) as bigint
    const tokenBal = sell.native ? 0n : (await client.readContract({ address: sell.address as Hex, abi: ERC20, functionName: 'balanceOf', args: [user] })) as bigint
    const reserve = (GAS.swap + (fee ? feeGas : 0n) + (sell.native ? 0n : GAS.approve)) * maxFeePerGas // native coin kept for gas on every step
    let sellAmount: bigint
    if (p.amount === 'max') sellAmount = sell.native ? nativeBal - reserve : tokenBal; else sellAmount = parseUnits(p.amount, sell.decimals)
    if (sellAmount <= 0n) throw new Error(sell.native ? 'The balance does not cover the network fees' : 'Amount must be greater than zero')
    if (sell.native ? sellAmount + reserve > nativeBal : sellAmount > tokenBal) throw new Error(sell.native ? 'Insufficient balance for the amount plus network fees' : 'Insufficient token balance')
    if (!sell.native && nativeBal < reserve) throw new Error(`Not enough ${n.native.symbol} to pay network fees for this swap`)

    const feeAmount = fee ? (sellAmount * BigInt(fee.bps)) / 10_000n : 0n
    const swapAmount = sellAmount - feeAmount
    if (swapAmount <= 0n) throw new Error('Amount is too small')
    const q = await this.ports.price({ chainId, src: sell.address, dest: buy.address, amount: swapAmount, srcDecimals: sell.decimals, destDecimals: buy.decimals, user })
    const route = q.route as PriceRoute
    if (route.srcToken.toLowerCase() !== sell.address.toLowerCase() || route.destToken.toLowerCase() !== buy.address.toLowerCase() || BigInt(route.srcAmount) !== swapAmount) throw new Error('The quote does not match the request. Nothing was signed.')
    if (route.contractAddress.toLowerCase() !== AUGUSTUS.toLowerCase() || route.tokenTransferProxy.toLowerCase() !== AUGUSTUS.toLowerCase()) throw new Error('The quote names an unexpected contract. Nothing was signed.')
    const minOut = (q.expectedOut * BigInt(10_000 - slip)) / 10_000n
    const swapTx = await this.ports.build({ chainId, route, user, slippageBps: slip, deadline: Math.floor(this.now() / 1000) + 15 * 60 })
    const problems = verifySwapTx(swapTx, route, { chainId, user, src: sell.address, dest: buy.address, fromAmount: swapAmount, minOut: minOut - 1n, srcIsNative: sell.native })
    if (problems.length) throw new Error(`The swap service returned a transaction that does not match your request (${problems.join('; ')}). Nothing was signed.`)
    const onChainMin = swapMinOut(swapTx)

    const have = await allowance(AUGUSTUS); const needsApproval = !sell.native && have < swapAmount
    const gasUnits = (needsApproval ? GAS.approve : 0n) + BigInt(Math.max(Number(route.gasCost ?? 0) * 1.4, 250_000) | 0) + (fee ? feeGas : 0n)
    const warnings: string[] = []
    if (!buy.verified) warnings.push(`${buy.symbol} is not on Slint's verified list. Check the contract before swapping.`)
    if (slip > 300) warnings.push('High slippage: you could receive noticeably less than quoted.')
    const srcUsd = Number(route.srcUSD ?? 0), dstUsd = Number(route.destUSD ?? 0)
    if (srcUsd > 0 && dstUsd > 0 && (srcUsd - dstUsd) / srcUsd > 0.03) warnings.push(`This quote returns about ${(((srcUsd - dstUsd) / srcUsd) * 100).toFixed(1)}% less value than you sell (price impact and fees). Check it is acceptable.`)
    if (!sell.native && needsApproval) warnings.push(`First you approve the swap contract to move exactly this amount of ${sell.symbol} (not unlimited).`)

    const steps: SwapStepView[] = [
      ...(needsApproval ? [{ key: 'approve' as const, label: `Approve ${sell.symbol}`, state: 'todo' as const }] : []),
      { key: 'swap', label: `Swap ${sell.symbol} for ${buy.symbol}`, state: 'todo' },
      ...(fee && feeAmount > 0n ? [{ key: 'fee' as const, label: 'Slint service fee', state: 'todo' as const }] : [])
    ]
    const review: SwapReview = {
      id: randomUUID(), expiresAt: this.now() + QUOTE_TTL, network: net, networkLabel: n.label, chainId,
      account: { id: acct.id, name: acct.name, address: acct.address },
      sell: { symbol: sell.symbol, decimals: sell.decimals, contract: sell.native ? undefined : sell.address, amountBase: sellAmount.toString() },
      swapAmountBase: swapAmount.toString(),
      buy: { symbol: buy.symbol, decimals: buy.decimals, contract: buy.native ? undefined : buy.address, expectedBase: q.expectedOut.toString(), minBase: onChainMin.toString(), verified: buy.verified },
      fee: fee && feeAmount > 0n ? { bps: fee.bps, amountBase: feeAmount.toString(), to: fee.address } : null,
      slippageBps: slip, spender: AUGUSTUS, needsApproval,
      gas: { amountBase: (gasUnits * maxFeePerGas).toString(), symbol: n.native.symbol, note: 'Estimate for all steps; the fee transfer and swap run after each other.' },
      steps, warnings
    }
    const plan: Plan = { net, env: 'mainnet', chainId, accountId: acct.id, from: user, sell, buy, sellAmount, swapAmount, feeAmount, feeTo: fee && feeAmount > 0n ? fee.address : null, swapTx, needsApproval, spender: AUGUSTUS, minOut: onChainMin }
    this.reviews.set(review.id, { review, plan, state: 'ready', ok: false, at: this.now() })
    this.gc()
    return review
  }

  cancel(id: string) { const r = this.reviews.get(id); if (r && r.state === 'ready') { r.state = 'invalid'; this.reviews.delete(id) } }
  status(id: string): SwapStatus {
    const r = this.reviews.get(id); if (!r) throw new Error('Unknown swap')
    return { id, steps: r.review.steps.map(s => ({ ...s })), finished: r.state === 'done' || r.state === 'invalid', ok: r.ok }
  }

  /** Starts execution and returns immediately; the renderer follows progress with status(). Each step is signed only when its turn comes. */
  confirm(id: string): { id: string } {
    const r = this.reviews.get(id)
    if (!r) throw new Error('This quote is no longer valid. Get a new quote.')
    if (r.state !== 'ready') throw new Error(r.state === 'running' || r.state === 'done' ? 'This swap was already started' : 'This quote is no longer valid')
    r.state = 'running' // synchronous flip: a second confirm can never start a second run
    if (this.now() > r.review.expiresAt) { r.state = 'invalid'; throw new Error('Quote expired. Get a new quote.') }
    this.svc._account(r.plan.accountId) // throws LOCKED
    void this.run(r)
    return { id }
  }

  private setStep(r: Stored, key: SwapStepView['key'], patch: Partial<SwapStepView>) { const s = r.review.steps.find(x => x.key === key); if (s) Object.assign(s, patch) }

  private async run(r: Stored) {
    const p = r.plan; let swapped = false
    try {
      for (const step of r.review.steps) {
        this.setStep(r, step.key, { state: 'active' })
        try {
          const hash = await this.execute(r, step.key)
          this.setStep(r, step.key, { state: 'done', hash, explorerUrl: txUrl(NET_BY_KEY[p.net], hash) })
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

  private async execute(r: Stored, key: SwapStepView['key']): Promise<string> {
    const p = r.plan; const client = this.clientFor(p.net)
    if (this.now() > r.review.expiresAt + 10 * 60_000) throw new Error('This swap sat too long. Start over with a new quote.')
    let to: string, value = 0n, data: Hex = '0x', note: string, amount = 0n, contract: string | undefined = p.sell.native ? undefined : p.sell.address
    if (key === 'approve') { to = p.sell.address; data = encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [p.spender as Hex, p.swapAmount] }); note = `Approval for swap (${p.sell.symbol})` }
    else if (key === 'swap') { to = p.swapTx.to; value = BigInt(p.swapTx.value); data = p.swapTx.data as Hex; note = `Swap to ${p.buy.symbol}`; amount = p.swapAmount }
    else if (p.sell.native) { to = p.feeTo!; value = p.feeAmount; note = 'Slint swap fee'; amount = p.feeAmount }
    else { to = p.sell.address; data = encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [p.feeTo as Hex, p.feeAmount] }); note = 'Slint swap fee'; amount = p.feeAmount }

    const acct = this.svc._account(p.accountId) // LOCKED if the session ended
    if (key === 'swap' && !p.sell.native) { // the approval must be on-chain before the swap is signed
      const have = (await client.readContract({ address: p.sell.address as Hex, abi: ERC20, functionName: 'allowance', args: [p.from as Hex, p.spender as Hex] })) as bigint
      if (have < p.swapAmount) throw new Error('The approval is not recorded on the network')
    }
    const [nonce, fees, bal] = await Promise.all([client.getTransactionCount({ address: p.from as Hex, blockTag: 'pending' }), client.estimateFeesPerGas(), client.getBalance({ address: p.from as Hex })])
    const maxFeePerGas = fees.maxFeePerGas ?? (fees as { gasPrice?: bigint }).gasPrice; if (!maxFeePerGas) throw new Error('Fee estimate unavailable')
    let gas: bigint
    try { gas = ((await client.estimateGas({ account: p.from as Hex, to: to as Hex, value, data })) * 12n) / 10n }
    catch (e) { throw new Error(key === 'swap' ? `The network says this swap would fail right now (${(e as Error).message.split('\n')[0].slice(0, 120)}). Nothing was sent.` : `Could not estimate the transaction: ${(e as Error).message.split('\n')[0].slice(0, 120)}`) }
    if (bal < value + gas * maxFeePerGas) throw new Error('Balance no longer covers this step and its network fee')
    const unsigned: UnsignedEvm = { chainId: p.chainId, from: p.from, to, value, data, nonce, gas, maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas ?? 0n }
    const k = this.svc._privateKey(acct.id)
    let signed: { raw: Hex; hash: Hex }
    try { signed = await signEvm(k, unsigned) } finally { k.fill(0) }
    this.activity.addLocal({ hash: signed.hash, accountId: acct.id, network: p.net, chain: 'evm', env: p.env, to, symbol: p.sell.symbol, contract, amountBase: amount.toString(), decimals: p.sell.decimals, dp: p.sell.dp, createdAt: this.now(), status: 'pending', nonce, note,
      params: { to, value: value.toString(), data, gas: gas.toString(), maxFeePerGas: maxFeePerGas.toString(), maxPriorityFeePerGas: unsigned.maxPriorityFeePerGas.toString() } })
    try { await client.sendRawTransaction({ serializedTransaction: signed.raw }) }
    catch (e) {
      let s: string = 'notfound'; try { s = await receiptStatus(client, signed.hash) } catch { /* provider still down */ }
      if (s === 'notfound') { this.activity.setStatus(signed.hash, 'unknown'); throw new Error(`Broadcast result is unknown (${(e as Error).message.split('\n')[0].slice(0, 80)}). Check Activity before trying again.`) }
    }
    await this.waitFor(client, signed.hash)
    return signed.hash
  }

  private async waitFor(client: EvmClient, hash: Hex) {
    const deadline = this.now() + 5 * 60_000
    for (;;) {
      let s: string = 'pending'; try { s = await receiptStatus(client, hash) } catch { /* retry */ }
      if (s === 'confirmed') { this.activity.setStatus(hash, 'confirmed'); return }
      if (s === 'failed') { this.activity.setStatus(hash, 'failed'); throw new Error('The transaction failed on the network') }
      if (this.now() > deadline) throw new Error('Still waiting for the network after 5 minutes. Later steps were not sent. Check Activity.')
      await new Promise(res => setTimeout(res, this.pollMs))
    }
  }

  private gc() { for (const [id, r] of this.reviews) if (r.state !== 'running' && this.now() - r.at > 30 * 60_000) this.reviews.delete(id) }
}

/** One entry point for the renderer: EVM swaps (Velora) and TON swaps (STON.fi). */
export class SwapFacade {
  constructor(private evm: SwapService, private ton: import('./tonswap').TonSwapService, private sol: import('./solswap').SolSwapService) {}
  networks() { return [...this.evm.networks(), { key: 'ton', label: NET_BY_KEY.ton.label }, { key: 'solana', label: NET_BY_KEY.solana.label }] }
  tokens(net: string): SwapToken[] { return net === 'ton' ? this.ton.tokens() : net === 'solana' ? this.sol.tokens() : this.evm.tokens(net) }
  quote(p: { accountId: string; from: string; to: string; amount: string; slippageBps?: number }) { return p.from.startsWith('ton:') ? this.ton.quote(p) : p.from.startsWith('solana:') ? this.sol.quote(p) : this.evm.quote(p) }
  private by(id: string) { return this.ton.has(id) ? this.ton : this.sol.has(id) ? this.sol : this.evm }
  confirm(id: string) { return this.by(id).confirm(id) }
  status(id: string) { return this.by(id).status(id) }
  cancel(id: string) { this.by(id).cancel(id) }
  invalidateAll() { this.evm.invalidateAll(); this.ton.invalidateAll(); this.sol.invalidateAll() }
}
