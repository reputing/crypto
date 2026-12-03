import { NET_BY_KEY } from '../networks'
import { validateAddress } from '../address'

/**
 * Cross-chain swaps through NEAR Intents (the 1Click API). One provider reaches TON, Bitcoin, Litecoin, Solana and the EVM
 * chains with no key: you ask for a quote, it names a one-time DEPOSIT ADDRESS on the chain you are selling from, you send
 * the exact amount there, and the solvers pay out on the destination chain (or refund you to the address you gave).
 *
 * The API is untrusted. Everything it returns is checked here against what was asked before anything is signed: the quote must
 * echo our assets, amount, recipient and refund address, and the deposit address must be a valid address on the sell chain.
 */
const BASE = 'https://1click.chaindefuser.com/v0'

/** Slint network key -> the provider's blockchain id. Only mainnets (the provider has no test networks). */
export const INTENTS_CHAIN: Record<string, string> = { ethereum: 'eth', base: 'base', optimism: 'op', arbitrum: 'arb', polygon: 'pol', bsc: 'bsc', avalanche: 'avax', solana: 'sol', bitcoin: 'btc', litecoin: 'ltc', ton: 'ton' }
const NET_OF = Object.fromEntries(Object.entries(INTENTS_CHAIN).map(([k, v]) => [v, k])) as Record<string, string>

export interface RawToken { assetId: string; decimals: number; blockchain: string; symbol: string; price?: number; contractAddress?: string }
export interface BridgeToken { /** Slint asset id: `network:mainnet:native` or `network:mainnet:<contract>` */ id: string; net: string; symbol: string; name: string; decimals: number; native: boolean; assetId: string; price: number | null }

let cache: { at: number; list: BridgeToken[] } | null = null

/** Turns the provider's list into Slint asset ids. Native coins have no contract; "(DEPRECATED)" and "(OMNI)" duplicates are dropped. */
export function toBridgeTokens(raw: RawToken[]): BridgeToken[] {
  const out: BridgeToken[] = []
  for (const t of raw) {
    const net = NET_OF[t.blockchain]; if (!net || /\(/.test(t.symbol)) continue
    const n = NET_BY_KEY[net]; if (!n || n.env !== 'mainnet') continue
    // TON's native coin is listed as GRAM. Every other native coin carries its own symbol and no contract address.
    const native = !t.contractAddress && (n.family === 'ton' ? t.symbol === 'GRAM' : t.symbol === n.native.symbol)
    if (!native && !t.contractAddress) continue
    const contract = t.contractAddress ?? ''
    const id = native ? `${net}:mainnet:native` : `${net}:mainnet:${n.family === 'evm' ? contract.toLowerCase() : contract}`
    out.push({ id, net, symbol: native ? n.native.symbol : t.symbol, name: native ? n.native.name : t.symbol, decimals: t.decimals, native, assetId: t.assetId, price: typeof t.price === 'number' ? t.price : null })
  }
  // one row per asset id (the provider sometimes lists a token twice)
  return [...new Map(out.map(t => [t.id, t])).values()]
}

export async function bridgeTokens(): Promise<BridgeToken[]> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.list
  const r = await fetch(`${BASE}/tokens`, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error('Cross-chain swaps are unavailable right now')
  const list = toBridgeTokens((await r.json()) as RawToken[])
  cache = { at: Date.now(), list }; return list
}
/** Looks an asset up by Slint id. EVM contracts compare case-insensitively. */
export function findBridgeToken(list: BridgeToken[], id: string): BridgeToken | undefined {
  const [net, env, ...rest] = id.split(':'); const key = rest.join(':'); const fam = NET_BY_KEY[net]?.family
  return list.find(t => t.net === net && env === 'mainnet' && (fam === 'evm' ? t.id.toLowerCase() === `${net}:mainnet:${key}`.toLowerCase() : t.id === `${net}:mainnet:${key}`))
}

export interface QuoteReq { origin: BridgeToken; dest: BridgeToken; amount: bigint; refundTo: string; recipient: string; slippageBps: number; deadlineMs: number; feeBps?: number; feeRecipient?: string; dry?: boolean }
export interface QuoteRes {
  depositAddress: string; amountIn: bigint; amountOut: bigint; minAmountOut: bigint; timeEstimateSec: number | null; deadline: string | null
  amountInUsd: number | null; amountOutUsd: number | null
}
const big = (v: unknown) => { try { return BigInt(String(v)) } catch { return null } }

export async function requestQuote(q: QuoteReq): Promise<QuoteRes> {
  const body = {
    dry: !!q.dry, swapType: 'EXACT_INPUT', slippageTolerance: q.slippageBps, originAsset: q.origin.assetId, depositType: 'ORIGIN_CHAIN', destinationAsset: q.dest.assetId,
    amount: q.amount.toString(), refundTo: q.refundTo, refundType: 'ORIGIN_CHAIN', recipient: q.recipient, recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(q.deadlineMs).toISOString(), ...(q.feeBps && q.feeRecipient ? { appFees: [{ recipient: q.feeRecipient, fee: q.feeBps }] } : {})
  }
  const r = await fetch(`${BASE}/quote`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) })
  const j = await r.json().catch(() => null) as any
  if (!r.ok || !j?.quote) throw new Error(friendly(j?.message, r.status))
  return parseQuote(j, q)
}

/** Verifies the answer matches the request. Throws (nothing signed) on any mismatch. */
export function parseQuote(j: any, q: QuoteReq): QuoteRes {
  const qq = j?.quote, rq = j?.quoteRequest
  const bad = (why: string) => new Error(`The swap service returned a quote that does not match your request (${why}). Nothing was sent.`)
  if (!qq || !rq) throw bad('no quote')
  if (rq.originAsset !== q.origin.assetId || rq.destinationAsset !== q.dest.assetId) throw bad('different assets')
  if (String(rq.amount) !== q.amount.toString()) throw bad('different amount')
  if (String(rq.recipient) !== q.recipient) throw bad('different recipient')
  if (String(rq.refundTo) !== q.refundTo) throw bad('different refund address')
  const amountIn = big(qq.amountIn), amountOut = big(qq.amountOut), minOut = big(qq.minAmountOut)
  if (amountIn === null || amountOut === null || minOut === null) throw bad('missing amounts')
  if (amountIn !== q.amount) throw bad('different amount in')
  if (minOut > amountOut || minOut <= 0n) throw bad('bad minimum')
  const n = NET_BY_KEY[q.origin.net]
  let deposit = ''
  if (!q.dry) {
    deposit = String(qq.depositAddress ?? '')
    if (!deposit || !validateAddress(n.family, 'mainnet', deposit)) throw bad('no valid deposit address')
    if (deposit === q.recipient || deposit === q.refundTo) throw bad('deposit address equals one of your own')
  }
  const usd = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null }
  return { depositAddress: deposit, amountIn, amountOut, minAmountOut: minOut, timeEstimateSec: Number.isFinite(Number(qq.timeEstimate)) ? Number(qq.timeEstimate) : null, deadline: qq.deadline ?? null, amountInUsd: usd(qq.amountInUsd), amountOutUsd: usd(qq.amountOutUsd) }
}

function friendly(msg: unknown, status: number): string {
  const m = typeof msg === 'string' ? msg : ''
  if (/amount is too low|below|minimum/i.test(m)) return `That amount is too small to swap across chains (${m.slice(0, 120)}). Try a larger amount.`
  if (/valid/i.test(m)) return `The swap service rejected an address (${m.slice(0, 100)}).`
  if (/Failed to get quote|no route|liquidity/i.test(m) || status === 400) return 'No cross-chain route was found for this pair and amount. Try a larger amount or a different asset.'
  return `Cross-chain quotes are unavailable right now (${(m || `HTTP ${status}`).slice(0, 80)})`
}

export type BridgeState = 'PENDING_DEPOSIT' | 'KNOWN_DEPOSIT_TX' | 'PROCESSING' | 'SUCCESS' | 'REFUNDED' | 'FAILED' | 'INCOMPLETE_DEPOSIT' | 'UNKNOWN'
export interface BridgeProgress { state: BridgeState; outHash?: string; outUrl?: string; refunded?: string }
export async function bridgeProgress(depositAddress: string): Promise<BridgeProgress> {
  const r = await fetch(`${BASE}/status?depositAddress=${encodeURIComponent(depositAddress)}`, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } })
  if (!r.ok) return { state: 'UNKNOWN' }
  const j = await r.json() as any
  const known: BridgeState[] = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED', 'INCOMPLETE_DEPOSIT']
  const state = (known as string[]).includes(j?.status) ? (j.status as BridgeState) : 'UNKNOWN'
  const out = j?.swapDetails?.destinationChainTxHashes?.[0]
  return { state, outHash: typeof out?.hash === 'string' ? out.hash : undefined, outUrl: typeof out?.explorerUrl === 'string' && /^https:\/\//.test(out.explorerUrl) ? out.explorerUrl : undefined, refunded: j?.swapDetails?.refundedAmountFormatted }
}
