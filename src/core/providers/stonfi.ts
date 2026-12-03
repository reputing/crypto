import { Address, Cell, TonClient } from '@ton/ton'
import { StonApiClient } from '@ston-fi/api'
import { dexFactory } from '@ston-fi/sdk'
import { pools } from './chains'

/**
 * STON.fi (TON DEX) quotes and swap messages. The quote service is untrusted: the message the SDK builds is decoded here and
 * checked against what the user reviewed (their own jetton wallet, exact amount, the router, minimum received, receiver).
 */
export const TON_NATIVE = 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c'   // STON.fi's id for the native coin
export const JETTON_TRANSFER_OP = 0xf8a7ea5
export const SWAP_OP_V2 = 0x6664de2a
export type SwapMode = 'j2t' | 't2j' | 'j2j'
export interface RouterInfo { address: string; majorVersion: number; minorVersion: number; ptonMasterAddress: string; ptonWalletAddress: string; ptonVersion: string; routerType: string; poolCreationEnabled: boolean }
export interface TonSim {
  routerAddress: string; router: RouterInfo; offerAddress: string; askAddress: string; offerUnits: string; askUnits: string; minAskUnits: string
  swapRate: string; priceImpact: string; feePercent: string; gasBudget: bigint
}
export interface TonAssetInfo { address: string; symbol: string; name: string; decimals: number; blacklisted: boolean; noLiquidity: boolean; lowLiquidity: boolean; popular: boolean }
export interface SwapMsg { to: string; value: bigint; body: Cell }

const api = () => new StonApiClient()
export async function assetInfo(address: string): Promise<TonAssetInfo> {
  const a: any = await api().getAsset(address).catch(() => { throw new Error('This token was not found on STON.fi') })
  const tags: string[] = a.tags ?? []
  return { address, symbol: String(a.symbol ?? '').slice(0, 20), name: String(a.displayName ?? a.symbol ?? '').slice(0, 48), decimals: Number(a.decimals ?? 9), blacklisted: tags.includes('blacklisted') || tags.includes('asset:blacklisted'),
    noLiquidity: tags.includes('no_liquidity') || tags.includes('asset:liquidity:no'), lowLiquidity: tags.includes('low_liquidity') || tags.includes('asset:liquidity:low'), popular: tags.includes('asset:popular') || tags.includes('asset:essential') }
}
export async function simulate(p: { offer: string; ask: string; units: bigint; slippageBps: number }): Promise<TonSim> {
  const s: any = await api().simulateSwap({ offerAddress: p.offer, askAddress: p.ask, offerUnits: p.units.toString(), slippageTolerance: (p.slippageBps / 10_000).toString(), dexV2: true })
    .catch(e => { throw new Error(/no\s*(pool|route|liquidity)/i.test(String(e?.message)) ? 'There is no pool with enough liquidity for this pair on STON.fi' : `STON.fi quotes are unavailable right now (${String(e?.message ?? e).slice(0, 80)})`) })
  if (!s?.routerAddress || !s.router) throw new Error('There is no pool with enough liquidity for this pair on STON.fi')
  return { routerAddress: s.routerAddress, router: s.router, offerAddress: s.offerAddress, askAddress: s.askAddress, offerUnits: s.offerUnits, askUnits: s.askUnits, minAskUnits: s.minAskUnits, swapRate: s.swapRate, priceImpact: s.priceImpact, feePercent: s.feePercent, gasBudget: BigInt(s.gasParams?.gasBudget ?? 300_000_000) }
}
export async function swapStatus(p: { routerAddress: string; owner: string; queryId: string }): Promise<'pending' | 'ok' | 'refunded'> {
  const r: any = await api().getSwapStatus({ routerAddress: p.routerAddress, ownerAddress: p.owner, queryId: p.queryId }).catch(() => null)
  if (!r || r['@type'] !== 'Found') return 'pending'
  return r.exitCode === 'swap_ok' || r.exitCode === 'swap_ok_ref' ? 'ok' : 'refunded'
}

/** Retries transient failures (rate limits, timeouts, 5xx) with growing pauses. Real refusals (other 4xx) are not retried. */
export async function withRetry<T>(fn: () => Promise<T>, tries = 6, pauseMs = 1300, sleep = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<T> {
  let last: unknown
  for (let i = 0; i < tries; i++) {
    try { return await fn() } catch (e) {
      last = e; const m = String((e as Error)?.message ?? e)
      if (/\b4(0[0-8]|1\d|2[0-8])\b/.test(m) && !/429|408/.test(m)) break   // a definite refusal: do not hammer
      if (i < tries - 1) await sleep(pauseMs * (i + 1))
    }
  }
  throw last
}
/** Builds the unsigned wallet message with the SDK, over a healthy toncenter endpoint (the SDK reads jetton wallet addresses on-chain). */
export async function buildSwapMessage(p: { sim: TonSim; mode: SwapMode; user: string; offer: string; ask: string; units: bigint; minAsk: bigint; queryId: bigint }): Promise<SwapMsg> {
  return withRetry(() => pools.get('ton').run(async url => {
    const client = new TonClient({ endpoint: `${url}/v2/jsonRPC` })
    const dex = dexFactory(p.sim.router as never) as any
    const router = client.open(dex.Router.create(p.sim.router.address))
    const proxyTon = dex.pTON.create(p.sim.router.ptonMasterAddress)
    const common = { userWalletAddress: p.user, minAskAmount: p.minAsk, queryId: p.queryId, proxyTon }
    const tx = p.mode === 'j2t' ? await router.getSwapJettonToTonTxParams({ ...common, offerJettonAddress: p.offer, offerAmount: p.units })
      : p.mode === 't2j' ? await router.getSwapTonToJettonTxParams({ ...common, askJettonAddress: p.ask, offerAmount: p.units })
      : await router.getSwapJettonToJettonTxParams({ ...common, offerJettonAddress: p.offer, askJettonAddress: p.ask, offerAmount: p.units })
    return { to: tx.to.toString(), value: BigInt(tx.value), body: tx.body as Cell }
  }, { timeoutMs: 20_000 }))
}

const same = (a: Address | null | undefined, b: string) => { try { return !!a && a.equals(Address.parse(b)) } catch { return false } }
export interface TonExpect { mode: SwapMode; user: string; router: string; routerPtonWallet: string; offerUnits: bigint; minAsk: bigint; userOfferWallet?: string; maxValue: bigint }
/** Returns problems; empty means the message does exactly what was reviewed. */
export function verifySwapMessage(m: SwapMsg, e: TonExpect): string[] {
  const bad: string[] = []
  if (m.value > e.maxValue) bad.push('attaches more TON than the swap needs')
  try {
    if (e.mode === 't2j') {
      if (!same(Address.parse(m.to), e.routerPtonWallet)) bad.push('target is not the router\'s TON proxy wallet')
      if (m.value < e.offerUnits) bad.push('attached TON is less than the amount being sold')
      return bad // the proxy-TON body layout is checked by its on-chain contract; value and target are what can move funds
    }
    if (!e.userOfferWallet || !same(Address.parse(m.to), e.userOfferWallet)) bad.push('target is not your own jetton wallet')
    const s = m.body.beginParse()
    if (s.loadUint(32) !== JETTON_TRANSFER_OP) return [...bad, 'not a jetton transfer']
    s.loadUint(64)
    if (s.loadCoins() !== e.offerUnits) bad.push('token amount mismatch')
    if (!same(s.loadAddress(), e.router)) bad.push('tokens would go somewhere other than the router')
    if (!same(s.loadMaybeAddress(), e.user)) bad.push('refunds would go to a different address')
    if (s.loadBit()) bad.push('unexpected custom payload')
    s.loadCoins()
    const payload = s.loadBit() ? s.loadRef().beginParse() : s
    if (payload.loadUint(32) !== SWAP_OP_V2) { bad.push('payload is not a swap'); return bad }
    payload.loadAddress()                                   // ask jetton wallet (router side)
    if (!same(payload.loadAddress(), e.user)) bad.push('swap refund address is not yours')
    if (!same(payload.loadMaybeAddress(), e.user)) bad.push('swap leftovers would go to a different address')
    payload.loadUint(64)                                    // deadline
    const cross = payload.loadRef().beginParse()
    if (cross.loadCoins() < e.minAsk) bad.push('minimum received is lower than the slippage you chose')
    if (!same(cross.loadAddress(), e.user)) bad.push('proceeds would go to a different address')
  } catch { bad.push('message layout is not the expected swap') }
  return bad
}
