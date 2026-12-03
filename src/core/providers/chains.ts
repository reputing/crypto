import { createPublicClient, http, parseAbi, getAddress, type Hex } from 'viem'
import { mainnet, sepolia } from 'viem/chains'
import type { Env } from '../../shared/types'
import type { TokenDef } from '../tokens'

export const RPC = {
  evm: { mainnet: 'https://ethereum-rpc.publicnode.com', testnet: 'https://ethereum-sepolia-rpc.publicnode.com' },
  solana: { mainnet: 'https://api.mainnet-beta.solana.com', testnet: 'https://api.devnet.solana.com' },
  btc: { mainnet: 'https://mempool.space/api', testnet: 'https://mempool.space/testnet4/api' }
} as const
export const EXPLORER = {
  evm: { mainnet: 'https://etherscan.io', testnet: 'https://sepolia.etherscan.io' },
  solana: { mainnet: 'https://explorer.solana.com', testnet: 'https://explorer.solana.com' },
  btc: { mainnet: 'https://mempool.space', testnet: 'https://mempool.space/testnet4' }
} as const

async function fetchJson(url: string, init?: RequestInit, ms = 12_000): Promise<any> {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms)
  try {
    const r = await fetch(url, { ...init, signal: ac.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally { clearTimeout(t) }
}

// ---------- EVM
const ERC20_BAL = parseAbi(['function balanceOf(address) view returns (uint256)'])
export async function evmBalances(env: Env, address: string, tokens: TokenDef[]) {
  const client = createPublicClient({ chain: env === 'mainnet' ? mainnet : sepolia, transport: http(RPC.evm[env], { timeout: 12_000, retryCount: 1 }) })
  const addr = getAddress(address)
  const [native, tok] = await Promise.all([
    client.getBalance({ address: addr }),
    tokens.length
      ? client.multicall({ allowFailure: true, contracts: tokens.map(t => ({ address: t.address as Hex, abi: ERC20_BAL, functionName: 'balanceOf' as const, args: [addr] as const })) })
      : Promise.resolve([])
  ])
  const out: Record<string, bigint | null> = {}
  tokens.forEach((t, i) => { const r = (tok as any[])[i]; out[t.address] = r && r.status === 'success' ? (r.result as bigint) : null })
  return { native, tokens: out }
}

// ---------- Bitcoin (esplora-compatible API)
export async function btcBalance(env: Env, address: string): Promise<bigint> {
  const j = await fetchJson(`${RPC.btc[env]}/address/${address}`)
  const c = j.chain_stats, m = j.mempool_stats
  return BigInt(c.funded_txo_sum) - BigInt(c.spent_txo_sum) + BigInt(m.funded_txo_sum) - BigInt(m.spent_txo_sum)
}

// ---------- Solana
async function solRpc(env: Env, method: string, params: unknown[]) {
  const j = await fetchJson(RPC.solana[env], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (j.error) throw new Error(j.error.message)
  return j.result
}
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export async function solBalances(env: Env, owner: string) {
  const [bal, a, b] = await Promise.all([
    solRpc(env, 'getBalance', [owner, { commitment: 'confirmed' }]),
    solRpc(env, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    solRpc(env, 'getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }])
  ])
  const mints: Record<string, { amount: bigint; decimals: number }> = {}
  for (const acc of [...a.value, ...b.value]) {
    const info = acc.account.data.parsed.info
    const cur = mints[info.mint]?.amount ?? 0n
    mints[info.mint] = { amount: cur + BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals }
  }
  return { native: BigInt(bal.value), mints }
}
export { fetchJson, solRpc }
