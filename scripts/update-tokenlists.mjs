// Refreshes the bundled UNVERIFIED token snapshots from public lists (no keys).
//  - EVM: Uniswap default token list (tokens.uniswap.org), filtered to networks Slint reads
//  - Solana: Jupiter verified-tag list, the 600 most-held mints
// Tokens from these lists are shown as "unverified": they are a convenience for recognising what you hold, not an endorsement.
import fs from 'node:fs'
const CHAINS = [1, 10, 56, 137, 8453, 42161, 43114, 11155111, 84532]
const uni = await (await fetch('https://tokens.uniswap.org')).json()
const evm = {}
for (const t of uni.tokens) if (CHAINS.includes(t.chainId) && /^0x[0-9a-fA-F]{40}$/.test(t.address) && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36)
  (evm[t.chainId] ??= []).push([t.address, String(t.symbol).slice(0, 20), String(t.name).slice(0, 48), t.decimals])
fs.writeFileSync(new URL('../src/core/tokenlists/evm.json', import.meta.url), JSON.stringify(evm))
const jup = await (await fetch('https://lite-api.jup.ag/tokens/v2/tag?query=verified')).json()
const sol = jup.filter(t => Number.isInteger(t.decimals)).sort((a, b) => (b.holderCount ?? 0) - (a.holderCount ?? 0)).slice(0, 600).map(t => [t.id, String(t.symbol).slice(0, 20), String(t.name).slice(0, 48), t.decimals, t.tokenProgram])
fs.writeFileSync(new URL('../src/core/tokenlists/solana.json', import.meta.url), JSON.stringify(sol))
console.log('evm chains', Object.fromEntries(Object.entries(evm).map(([k, v]) => [k, v.length])), 'solana', sol.length)
