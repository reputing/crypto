import { decodeFunctionData, getAddress, isAddressEqual, parseAbi, type Hex } from 'viem'
import { postJson, getJson } from './pool'

/**
 * Velora (ParaSwap) quotes and calldata. The API is untrusted: every transaction it returns is decoded here and checked against
 * what the user reviewed (target contract, tokens, amounts, recipient) before anything is signed.
 */
export const PARASWAP_NETWORKS: Record<string, number> = { ethereum: 1, optimism: 10, bsc: 56, polygon: 137, base: 8453, arbitrum: 42161, avalanche: 43114 }
export const NATIVE_TOKEN = getAddress(`0x${'e'.repeat(40)}`)
/** Augustus v6.2: the only swap contract Slint will send funds to (same address on every supported chain). */
export const AUGUSTUS = getAddress('0x6a000f20005980200259b80c5102003040001068')
const ABI = parseAbi(['function swapExactAmountIn(address executor,(address srcToken,address destToken,uint256 fromAmount,uint256 toAmount,uint256 quotedAmount,bytes32 metadata,address beneficiary) swapData,uint256 partnerAndFee,bytes permit,bytes executorData) payable returns (uint256,uint256,uint256)'])

export interface PriceRoute { srcToken: string; destToken: string; srcAmount: string; destAmount: string; destAmountAfterFee?: string; contractAddress: string; tokenTransferProxy: string; gasCost?: string; network: number; contractMethod?: string; [k: string]: unknown }
export interface BuiltTx { from: string; to: string; value: string; data: string; chainId: number; gasPrice?: string }
export interface Quote { route: PriceRoute; expectedOut: bigint }

const base = () => 'https://api.paraswap.io'
export async function getPrice(p: { chainId: number; src: string; dest: string; amount: bigint; srcDecimals: number; destDecimals: number; user: string }): Promise<Quote> {
  const q = new URLSearchParams({ srcToken: p.src, destToken: p.dest, amount: p.amount.toString(), srcDecimals: String(p.srcDecimals), destDecimals: String(p.destDecimals), side: 'SELL', network: String(p.chainId), version: '6.2', userAddress: p.user, includeContractMethods: 'swapExactAmountIn' })
  const j = await getJson(`${base()}/prices?${q}`, AbortSignal.timeout(15_000)).catch(e => { throw new Error(/HTTP 400/.test(String(e.message)) ? 'No route was found for this pair and amount' : `Swap quotes are unavailable right now (${String(e.message).slice(0, 60)})`) })
  const r = j?.priceRoute as PriceRoute | undefined; if (!r?.destAmount) throw new Error(j?.error ? String(j.error).slice(0, 120) : 'No route was found for this pair and amount')
  return { route: r, expectedOut: BigInt(r.destAmount) }
}
export async function buildTx(p: { chainId: number; route: PriceRoute; user: string; slippageBps: number; deadline: number }): Promise<BuiltTx> {
  const j = await postJson(`${base()}/transactions/${p.chainId}?ignoreChecks=true`, { srcToken: p.route.srcToken, destToken: p.route.destToken, srcAmount: p.route.srcAmount, slippage: p.slippageBps, priceRoute: p.route, userAddress: p.user, deadline: p.deadline }, AbortSignal.timeout(15_000))
    .catch(e => { throw new Error(`Could not build the swap (${String(e.message).slice(0, 80)})`) })
  if (!j?.data || !j?.to) throw new Error('The swap service returned an incomplete transaction')
  return j as BuiltTx
}

export interface Expect { chainId: number; user: string; src: string; dest: string; fromAmount: bigint; minOut: bigint; srcIsNative: boolean }
/** Returns a list of problems; an empty list means the calldata does exactly what was reviewed. */
export function verifySwapTx(tx: BuiltTx, route: PriceRoute, e: Expect): string[] {
  const bad: string[] = []
  const same = (a: string, b: string) => { try { return isAddressEqual(a as Hex, b as Hex) } catch { return false } }
  if (Number(tx.chainId) !== e.chainId) bad.push('wrong chain')
  if (!same(tx.to, AUGUSTUS)) bad.push('target is not the expected swap contract')
  if (!same(route.contractAddress, AUGUSTUS)) bad.push('route contract is not the expected swap contract')
  if (!same(tx.from, e.user)) bad.push('sender mismatch')
  if (BigInt(tx.value) !== (e.srcIsNative ? e.fromAmount : 0n)) bad.push('attached value does not match the amount being sold')
  let d: ReturnType<typeof decodeFunctionData<typeof ABI>>
  try { d = decodeFunctionData({ abi: ABI, data: tx.data as Hex }) } catch { return [...bad, 'transaction data is not the expected swap call'] }
  const s = d.args![1]
  if (!same(s.srcToken, e.src)) bad.push('sell token mismatch')
  if (!same(s.destToken, e.dest)) bad.push('buy token mismatch')
  if (s.fromAmount !== e.fromAmount) bad.push('sell amount mismatch')
  if (s.toAmount < e.minOut) bad.push('minimum received is lower than the slippage you chose')
  if (!/^0x0{40}$/.test(s.beneficiary) && !same(s.beneficiary, e.user)) bad.push('proceeds would go to a different address')
  return bad
}
export const checksum = (a: string) => getAddress(a)

/** The minimum the contract itself will accept (decoded from the calldata, not taken from the API's summary). */
export function swapMinOut(tx: BuiltTx): bigint { return decodeFunctionData({ abi: ABI, data: tx.data as Hex }).args![1].toAmount }
