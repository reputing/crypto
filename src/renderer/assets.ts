import type { AssetView, Env } from '../shared/types'

/** The same asset on several networks (ETH on Ethereum/Base/Optimism/Arbitrum, USDC on seven networks) is ONE row with a network breakdown. */
export interface AssetGroup {
  key: string; symbol: string; name: string; color: string
  icon: AssetView; members: AssetView[]
  balance: { base: bigint; decimals: number } | null
  partial: boolean            // some network could not be read, so the shown total is a lower bound
  fiat: number | null; allocation: number | null; price: number | null
  verified: boolean; stale: boolean; native: boolean; dp: number
}
export const PRIMARY: Record<Env, string[]> = { mainnet: ['bitcoin', 'ethereum', 'solana', 'litecoin', 'ton'], testnet: ['bitcoin-testnet', 'sepolia', 'solana-devnet', 'litecoin-testnet', 'ton-testnet'] }
const bigOf = (a: AssetView) => (a.balanceBase === null ? null : BigInt(a.balanceBase))

export function groupAssets(assets: AssetView[], env: Env): { groups: AssetGroup[]; unverified: AssetView[] } {
  const verified = assets.filter(a => a.listed); const unverified = assets.filter(a => !a.listed && a.balanceBase !== null && a.balanceBase !== '0')
  const byKey = new Map<string, AssetView[]>()
  for (const a of verified) { const k = a.group ?? a.id; byKey.set(k, [...(byKey.get(k) ?? []), a]) }
  const groups: AssetGroup[] = []
  for (const [key, members] of byKey) {
    const held = members.some(m => m.balanceBase !== null && m.balanceBase !== '0'); const primary = members.some(m => m.native && PRIMARY[env].includes(m.network))
    if (!held && !primary) continue
    const rep = members.find(m => m.native && PRIMARY[env].includes(m.network)) ?? members.find(m => m.balanceBase && m.balanceBase !== '0') ?? members[0]
    const known = members.filter(m => m.balanceBase !== null); const decimals = Math.max(...members.map(m => m.decimals))
    const base = known.reduce((s, m) => s + BigInt(m.balanceBase!) * 10n ** BigInt(decimals - m.decimals), 0n)
    const priced = members.filter(m => m.fiat !== null)
    groups.push({ key, symbol: rep.symbol, name: rep.native ? rep.name : rep.name.replace(/\s*\((Sepolia|Devnet|Base Sepolia|TON)\)/, ''), color: rep.color, icon: rep, members, balance: known.length ? { base, decimals } : null, partial: known.length !== members.length,
      fiat: priced.length ? priced.reduce((s, m) => s + (m.fiat as number), 0) : null, allocation: priced.length ? priced.reduce((s, m) => s + (m.allocation ?? 0), 0) : null, price: rep.price, verified: true,
      stale: members.some(m => m.stale), native: rep.native, dp: Math.max(...members.map(m => m.dp)) })
  }
  groups.sort((a, b) => (b.fiat ?? -1) - (a.fiat ?? -1) || Number((b.balance?.base ?? 0n) * 10n ** 0n > (a.balance?.base ?? 0n)) - Number((a.balance?.base ?? 0n) > (b.balance?.base ?? 0n)) || Number(PRIMARY[env].includes(b.icon.network)) - Number(PRIMARY[env].includes(a.icon.network)))
  void bigOf
  return { groups, unverified }
}
export const groupOf = (assets: AssetView[], env: Env, key: string) => groupAssets(assets, env).groups.find(g => g.key === key) ?? null
export const unverifiedAsGroup = (a: AssetView): AssetGroup => ({ key: a.id, symbol: a.symbol, name: a.name, color: a.color, icon: a, members: [a], balance: a.balanceBase === null ? null : { base: BigInt(a.balanceBase), decimals: a.decimals }, partial: false, fiat: null, allocation: null, price: null, verified: false, stale: !!a.stale, native: false, dp: a.dp })
