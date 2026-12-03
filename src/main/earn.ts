import { getJson } from '../core/providers/pool'

/**
 * Staking, the simple way: liquid staking tokens. You swap SOL for JitoSOL (or ETH for stETH) with the swap you already have;
 * the token grows in value as the staking reward accrues, and you swap back whenever you like. No lock-up, no validator to pick,
 * and Slint never holds anything. Rates come from DefiLlama and are indicative, not a promise.
 */
export interface EarnOption { id: string; coin: string; token: string; provider: string; network: string; networkLabel: string; from: string; to: string; apy: number | null; tvlUsd: number | null; about: string }
const OPTIONS: Omit<EarnOption, 'apy' | 'tvlUsd'>[] = [
  { id: 'lido', coin: 'ETH', token: 'stETH', provider: 'Lido', network: 'ethereum', networkLabel: 'Ethereum', from: 'ethereum:mainnet:native', to: 'ethereum:mainnet:0xae7ab96520de3a18e5e111b5eaab095312d7fe84', about: 'The largest liquid staking token on Ethereum. Rewards raise your stETH balance daily.' },
  { id: 'rocketpool', coin: 'ETH', token: 'rETH', provider: 'Rocket Pool', network: 'ethereum', networkLabel: 'Ethereum', from: 'ethereum:mainnet:native', to: 'ethereum:mainnet:0xae78736cd615f374d3085123a210448e74fc6393', about: 'Decentralised staking. Each rETH slowly becomes worth more ETH.' },
  { id: 'jito', coin: 'SOL', token: 'JitoSOL', provider: 'Jito', network: 'solana', networkLabel: 'Solana', from: 'solana:mainnet:native', to: 'solana:mainnet:J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', about: 'Staked SOL that also earns validator MEV tips. Each JitoSOL slowly becomes worth more SOL.' },
  { id: 'marinade', coin: 'SOL', token: 'mSOL', provider: 'Marinade', network: 'solana', networkLabel: 'Solana', from: 'solana:mainnet:native', to: 'solana:mainnet:mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', about: 'Stake spread across many validators. Each mSOL slowly becomes worth more SOL.' }
]
const POOLS: Record<string, { project: string; symbol: string; chain: string }> = {
  lido: { project: 'lido', symbol: 'STETH', chain: 'Ethereum' }, rocketpool: { project: 'rocket-pool', symbol: 'RETH', chain: 'Ethereum' },
  jito: { project: 'jito-liquid-staking', symbol: 'JITOSOL', chain: 'Solana' }, marinade: { project: 'marinade-liquid-staking', symbol: 'MSOL', chain: 'Solana' }
}
let cache: { at: number; rows: { project: string; symbol: string; chain: string; apy: number; tvlUsd: number }[] } | null = null

export async function earnOptions(fetchPools: () => Promise<{ data: any[] }> = () => getJson('https://yields.llama.fi/pools', AbortSignal.timeout(20_000))): Promise<EarnOption[]> {
  if (!cache || Date.now() - cache.at > 30 * 60_000) {
    try { cache = { at: Date.now(), rows: (await fetchPools()).data.map((x: any) => ({ project: x.project, symbol: String(x.symbol).toUpperCase(), chain: x.chain, apy: x.apy, tvlUsd: x.tvlUsd })) } } catch { /* rates unavailable: still list the options */ }
  }
  return OPTIONS.map(o => {
    const w = POOLS[o.id]; const hit = cache?.rows.filter(r => r.project === w.project && r.symbol === w.symbol && r.chain === w.chain).sort((a, b) => b.tvlUsd - a.tvlUsd)[0]
    const apy = hit && Number.isFinite(hit.apy) && hit.apy >= 0 && hit.apy < 100 ? hit.apy : null
    return { ...o, apy, tvlUsd: hit && Number.isFinite(hit.tvlUsd) ? hit.tvlUsd : null }
  })
}
