import { createPublicClient, defineChain, fallback, http, parseAbi, getAddress, type Hex, type PublicClient } from 'viem'
import type { NetDef } from '../networks'
import { NET_BY_KEY } from '../networks'
import { Address } from '@ton/core'
import { EndpointPool, getJson, Pools, postJson, postText, HttpError } from './pool'

/**
 * Chain readers. Every call goes through an EndpointPool, so a failing public node fails over to the next one
 * instead of blanking a balance. Custom endpoints (Settings) are tried first when set.
 */
export const pools = new Pools({ ...Object.fromEntries(Object.values(NET_BY_KEY).map(n => [n.key, n.rpcs])), 'ton-v3': ['https://toncenter.com/api'], 'ton-testnet-v3': ['https://testnet.toncenter.com/api'] }, () => customRpc)
let customRpc: Record<string, string> = {}
export const setCustomRpc = (m: Record<string, string>) => { customRpc = { ...m } }
const net = (key: string): NetDef => { const n = NET_BY_KEY[key]; if (!n) throw new Error(`Unknown network ${key}`); return n }

// ---------------------------------------------------------------- EVM
const clients = new Map<string, { urls: string; c: PublicClient }>()
/** viem client over a ranked fallback transport (several endpoints, automatic failover). */
export function evmClient(key: string): PublicClient {
  const n = net(key); const urls = pools.get(key).urls
  const hit = clients.get(key); if (hit && hit.urls === urls.join()) return hit.c
  const chain = defineChain({ id: n.chainId!, name: n.label, nativeCurrency: { name: n.native.name, symbol: n.native.symbol, decimals: n.native.decimals }, rpcUrls: { default: { http: urls } }, contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } })
  const c = createPublicClient({ chain, transport: fallback(urls.map(u => http(u, { timeout: 9000, retryCount: 0 })), { rank: false, retryCount: 1 }), batch: { multicall: true } }) as PublicClient
  void n; clients.set(key, { urls: urls.join(), c }); return c
}
const ERC20_BAL = parseAbi(['function balanceOf(address) view returns (uint256)'])
export async function evmBalances(key: string, address: string, tokens: { address: string }[]) {
  const c = evmClient(key); const addr = getAddress(address)
  const native = await c.getBalance({ address: addr })
  const out: Record<string, bigint | null> = {}
  // chunk big lists so one oversized multicall cannot fail everything
  for (let i = 0; i < tokens.length; i += 150) {
    const part = tokens.slice(i, i + 150)
    const r = await c.multicall({ allowFailure: true, contracts: part.map(t => ({ address: t.address as Hex, abi: ERC20_BAL, functionName: 'balanceOf' as const, args: [addr] as const })) })
    part.forEach((t, j) => { const x = r[j]; out[t.address] = x && x.status === 'success' ? (x.result as bigint) : null })
  }
  return { native, tokens: out }
}

// ---------------------------------------------------------------- UTXO (esplora-compatible: bitcoin, litecoin)
export const esplora = <T>(key: string, path: string): Promise<T> => pools.get(key).run((u, s) => getJson(`${u}${path}`, s))
export async function utxoBalance(key: string, address: string): Promise<bigint> {
  const j = await esplora<any>(key, `/address/${address}`)
  const c = j.chain_stats, m = j.mempool_stats
  return BigInt(c.funded_txo_sum) - BigInt(c.spent_txo_sum) + BigInt(m.funded_txo_sum) - BigInt(m.spent_txo_sum)
}

// ---------------------------------------------------------------- Solana
export class RpcFailure extends Error { status?: number; constructor(public code: number, msg: string) { super(msg); if (code === 429) this.status = 429 } }
export const solRpc = (key: string, method: string, params: unknown[]) => pools.get(key).run(async (u, s) => {
  const j = await postJson(u, { jsonrpc: '2.0', id: 1, method, params }, s)
  if (j.error) throw new RpcFailure(j.error.code, j.error.message)
  return j.result
})
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
/**
 * SOL itself comes from any node. Token accounts are an "indexed" request that most free public nodes refuse (publicnode wants a
 * token), so they can fail while the SOL balance is fine. In that case the SOL balance is still returned, with `tokensOk: false`,
 * and the caller keeps the last known token balances instead of blanking the whole network.
 */
export async function solBalances(key: string, owner: string) {
  const [bal, a, b] = await Promise.all([
    solRpc(key, 'getBalance', [owner, { commitment: 'confirmed' }]),
    solRpc(key, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null),
    solRpc(key, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null)
  ])
  const tokensOk = !!a && !!b
  const mints: Record<string, { amount: bigint; decimals: number }> = {}
  for (const acc of [...(a?.value ?? []), ...(b?.value ?? [])]) {
    const info = acc.account.data.parsed.info
    const cur = mints[info.mint]?.amount ?? 0n
    mints[info.mint] = { amount: cur + BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals }
  }
  return { native: BigInt(bal.value), mints, tokensOk }
}

// ---------------------------------------------------------------- TON (toncenter v2/v3 style APIs)
export const tonV2 = <T>(key: string, method: string, params: Record<string, string> = {}): Promise<T> =>
  pools.get(key).run(async (u, s) => { const j = await getJson(`${u}/v2/${method}?${new URLSearchParams(params)}`, s); if (j.ok === false) throw new Error(j.error ?? 'TON API error'); return j.result })
export const tonV3 = <T>(key: string, path: string, params: Record<string, string> = {}): Promise<T> =>
  pools.get(key === 'ton' ? 'ton-v3' : 'ton-testnet-v3').run((u, s) => getJson(`${u}/v3/${path}?${new URLSearchParams(params)}`, s))
export interface JettonHolding { master: string; masterFriendly: string; walletAddress: string; balance: bigint; symbol: string; name: string; decimals: number; scam: boolean }
const TONAPI = (key: string) => (key === 'ton' ? 'https://tonapi.io/v2' : 'https://testnet.tonapi.io/v2')
async function tonapiBalances(key: string, owner: string) {
  const [acc, jet] = await Promise.all([getJson(`${TONAPI(key)}/accounts/${encodeURIComponent(owner)}`, AbortSignal.timeout(10_000)).catch(() => null), getJson(`${TONAPI(key)}/accounts/${encodeURIComponent(owner)}/jettons`, AbortSignal.timeout(10_000))])
  const jettons: JettonHolding[] = (jet.balances ?? []).map((b: any) => ({ master: b.jetton.address, masterFriendly: Address.parseRaw(b.jetton.address).toString({ bounceable: true, testOnly: key !== 'ton' }), walletAddress: b.wallet_address?.address ?? '', balance: BigInt(b.balance),
    symbol: String(b.jetton.symbol ?? '').slice(0, 20) || 'JETTON', name: String(b.jetton.name ?? 'Unknown jetton').slice(0, 48), decimals: Number(b.jetton.decimals ?? 9), scam: b.jetton.verification === 'blacklist' }))
  return { native: acc ? BigInt(acc.balance ?? 0) : null, jettons }
}
export async function tonBalances(key: string, owner: string) {
  // primary: toncenter (balance + indexer). Fallback: tonapi.io, which has its own limits and its own uptime.
  try {
    const native = BigInt(await tonV2<string>(key, 'getAddressBalance', { address: owner }).catch(async e => { if (/uninit|not.*exist/i.test(String(e.message))) return '0'; throw e }))
    const jettons: JettonHolding[] = []
    const r = await tonV3<any>(key, 'jetton/wallets', { owner_address: owner, limit: '100', offset: '0' })
    const meta = r.metadata ?? {}, book = r.address_book ?? {}
    for (const w of r.jetton_wallets ?? []) {
      const m = meta[w.jetton]?.token_info?.find((t: any) => t.type === 'jetton_masters') ?? {}
      jettons.push({ master: w.jetton, masterFriendly: book[w.jetton]?.user_friendly ?? w.jetton, walletAddress: book[w.address]?.user_friendly ?? w.address, balance: BigInt(w.balance),
        symbol: String(m.symbol ?? '').slice(0, 20) || 'JETTON', name: String(m.name ?? 'Unknown jetton').slice(0, 48), decimals: Number(m.extra?.decimals ?? m.decimals ?? 9) || 9, scam: !!m.is_scam })
    }
    return { native, jettons }
  } catch (primary) {
    const r = await tonapiBalances(key, owner).catch(() => { throw primary })
    if (r.native === null) throw primary
    return { native: r.native, jettons: r.jettons }
  }
}
/**
 * Broadcast through toncenter, then tonapi.io. The second route matters: toncenter without a key is rate limited and has outages, and a single
 * provider hiccup used to fail a send that tonapi would have accepted. If both refuse, the FIRST answer is reported, because the fallback's
 * answer ("not found", "cannot apply...") is usually a consequence of it, and a dead fallback must never replace the real reason.
 */
export const tonSendBoc = async (key: string, boc: string) => {
  try { return await pools.get(key).run((u, s) => postJson(`${u}/v2/sendBoc`, { boc }, s)) } catch (first) {
    try { return await postJson(`${TONAPI(key)}/blockchain/message`, { boc }) } catch { throw first }
  }
}
export { postText }
