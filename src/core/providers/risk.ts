import type { NetDef } from '../networks'
import { findToken } from '../tokens'
import { getJson } from './pool'

/**
 * Informational token risk rating. It reports what public security data sources say about a token; it NEVER blocks
 * anything and is not advice. Only the token's contract/mint address is ever sent to those services, never your
 * addresses or balances. Each source is optional: if one cannot be reached the others still count.
 */
export type RiskLevel = 'low' | 'medium' | 'high' | 'unknown'
export interface Signal { level: 'low' | 'medium' | 'high'; text: string }   // 'low' = reassuring signal
export interface RiskRating { level: RiskLevel; reasons: string[]; good: string[]; sources: string[]; checkedAt: number }

const flag = (v: unknown) => v === '1' || v === 1 || v === true
const num = (v: unknown) => { const n = parseFloat(String(v)); return Number.isFinite(n) ? n : 0 }

export function goplusEvm(r: Record<string, any>): Signal[] {
  const s: Signal[] = []
  if (flag(r.is_honeypot)) s.push({ level: 'high', text: 'Honeypot: holders may be unable to sell this token' })
  if (flag(r.honeypot_with_same_creator)) s.push({ level: 'high', text: 'Its creator has deployed honeypot tokens before' })
  if (flag(r.selfdestruct)) s.push({ level: 'high', text: 'The contract can destroy itself' })
  if (flag(r.owner_change_balance)) s.push({ level: 'high', text: 'The owner can change token balances' })
  if (flag(r.is_airdrop_scam) || flag(r.fake_token)) s.push({ level: 'high', text: 'Flagged as an airdrop scam or fake token' })
  for (const [k, label] of [['sell_tax', 'Sell'], ['buy_tax', 'Buy'], ['transfer_tax', 'Transfer']] as const) { const t = num(r[k]); if (t >= 0.5) s.push({ level: 'high', text: `${label} tax is ${(t * 100).toFixed(0)}%` }); else if (t >= 0.1) s.push({ level: 'medium', text: `${label} tax is ${(t * 100).toFixed(0)}%` }) }
  if (flag(r.cannot_buy)) s.push({ level: 'medium', text: 'The token cannot be bought' })
  if (flag(r.cannot_sell_all)) s.push({ level: 'high', text: 'You may not be able to sell your whole balance' })
  if (flag(r.is_blacklisted)) s.push({ level: 'medium', text: 'The contract can block specific addresses' })
  if (flag(r.is_whitelisted)) s.push({ level: 'medium', text: 'Only approved addresses may trade it' })
  if (flag(r.transfer_pausable)) s.push({ level: 'medium', text: 'Transfers can be paused by the owner' })
  if (flag(r.is_mintable)) s.push({ level: 'medium', text: 'The owner can create more tokens' })
  if (flag(r.hidden_owner) || flag(r.can_take_back_ownership)) s.push({ level: 'medium', text: 'The contract has a hidden owner or can take ownership back' })
  if (r.is_open_source === '0' || r.is_open_source === 0) s.push({ level: 'medium', text: 'The contract code is not published' })
  if (r.is_in_dex === '0' || r.is_in_dex === 0) s.push({ level: 'medium', text: 'Not found trading on any decentralised exchange' })
  const holders = parseInt(String(r.holder_count ?? ''), 10)
  if (Number.isFinite(holders)) { if (holders < 50) s.push({ level: 'medium', text: `Very few holders (${holders})` }); else if (holders >= 1000) s.push({ level: 'low', text: `Widely held (${holders.toLocaleString('en-US')} holders)` }) }
  if (flag(r.trust_list)) s.push({ level: 'low', text: 'Listed on a trusted-token list' })
  return s
}
export function goplusSolana(r: Record<string, any>): Signal[] {
  const s: Signal[] = []
  if (r.trusted_token === 1 || r.trusted_token === '1') s.push({ level: 'low', text: 'Listed on a trusted-token list' })
  if (flag(r.non_transferable)) s.push({ level: 'high', text: 'The token cannot be transferred' })
  if (flag(r.balance_mutable_authority?.status)) s.push({ level: 'high', text: 'The issuer can change token balances' })
  if (flag(r.closable?.status)) s.push({ level: 'medium', text: 'The issuer can close token accounts' })
  if (flag(r.mintable?.status)) s.push({ level: 'medium', text: 'The issuer can create more tokens' })
  if (flag(r.freezable?.status)) s.push({ level: 'medium', text: 'The issuer can freeze token accounts' })
  if (r.transfer_fee && Object.keys(r.transfer_fee).length) s.push({ level: 'medium', text: 'Charges a fee on every transfer' })
  if (r.transfer_hook && Array.isArray(r.transfer_hook) ? r.transfer_hook.length : r.transfer_hook && Object.keys(r.transfer_hook).length) s.push({ level: 'medium', text: 'Runs extra code on every transfer' })
  const holders = parseInt(String(r.holder_count ?? ''), 10)
  if (Number.isFinite(holders) && holders < 50) s.push({ level: 'medium', text: `Very few holders (${holders})` })
  return s
}
export function rugcheck(r: Record<string, any>): Signal[] {
  const s: Signal[] = []
  for (const k of r.risks ?? []) { const t = `${k.name}${k.description ? `: ${k.description}` : ''}`; if (k.level === 'danger') s.push({ level: 'high', text: t }); else if (k.level === 'warn') s.push({ level: 'medium', text: t }) }
  if (!(r.risks ?? []).length && typeof r.score_normalised === 'number') s.push({ level: 'low', text: 'RugCheck found no risk flags' })
  return s
}
export function tonapi(r: Record<string, any>): Signal[] {
  const s: Signal[] = []
  if (r.verification === 'blacklist') s.push({ level: 'high', text: 'Flagged as a scam by the TON indexer' })
  else if (r.verification === 'whitelist') s.push({ level: 'low', text: 'Verified in the TON token list' })
  if (r.admin?.is_scam) s.push({ level: 'high', text: 'The issuer address is flagged as a scam' })
  if (r.mintable && r.admin) s.push({ level: 'medium', text: 'The issuer can create more tokens' })
  const holders = Number(r.holders_count); if (Number.isFinite(holders) && holders > 0 && holders < 50) s.push({ level: 'medium', text: `Very few holders (${holders})` })
  return s
}
export function blockscoutToken(r: Record<string, any>): Signal[] {
  const s: Signal[] = []
  if (r.reputation === 'scam' || r.is_scam === true) s.push({ level: 'high', text: 'Flagged as a scam by the block explorer' })
  else if (r.reputation === 'ok' || r.reputation === 'trusted') s.push({ level: 'low', text: 'Block explorer reputation: ok' })
  return s
}

/** Combine signals. The worst signal sets the level; with no signals at all the honest answer is "unknown". */
export function combine(signals: Signal[], sources: string[], now = Date.now()): RiskRating {
  const reasons = signals.filter(x => x.level !== 'low').sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1)).map(x => x.text)
  const good = signals.filter(x => x.level === 'low').map(x => x.text)
  const level: RiskLevel = signals.some(x => x.level === 'high') ? 'high' : signals.some(x => x.level === 'medium') ? 'medium' : good.length ? 'low' : 'unknown'
  return { level, reasons: [...new Set(reasons)], good: [...new Set(good)], sources, checkedAt: now }
}

const unknown = (why: string, now: number): RiskRating => ({ level: 'unknown', reasons: [], good: [why], sources: [], checkedAt: now })
/** Rate one token. Network lookups are individually optional. */
export async function rateToken(net: NetDef, address: string, now = Date.now()): Promise<RiskRating> {
  const known = findToken(net.key, address)
  if (known?.verified) return { level: 'low', reasons: [], good: ["Verified in Slint's token registry"], sources: ['Slint registry'], checkedAt: now }
  if (net.env === 'testnet') return unknown('Test network tokens have no real value and are not rated', now)
  if (net.utxo) return unknown('Bitcoin and Litecoin have no tokens', now)
  const signals: Signal[] = []; const sources: string[] = []
  const tryGet = async (name: string, url: string, pick: (j: any) => Signal[]) => { try { const j = await getJson(url, AbortSignal.timeout(12_000)); const s = pick(j); sources.push(name); signals.push(...s) } catch { /* source unavailable */ } }
  if (net.family === 'evm') {
    await Promise.all([
      tryGet('GoPlus', `https://api.gopluslabs.io/api/v1/token_security/${net.chainId}?contract_addresses=${address}`, j => { const r = j?.result?.[address.toLowerCase()]; if (!r) throw new Error('not covered'); return goplusEvm(r) }),
      net.indexer ? tryGet('Block explorer', `${net.indexer.url}/api/v2/tokens/${address}`, blockscoutToken) : Promise.resolve()
    ])
  } else if (net.family === 'solana') {
    await Promise.all([
      tryGet('GoPlus', `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${address}`, j => { const r = j?.result?.[address]; if (!r) throw new Error('not covered'); return goplusSolana(r) }),
      tryGet('RugCheck', `https://api.rugcheck.xyz/v1/tokens/${address}/report/summary`, rugcheck)
    ])
    if (known && !known.verified) signals.push({ level: 'low', text: 'Listed on the Jupiter verified token list' })
  } else if (net.family === 'ton') {
    await tryGet('TON indexer', `https://tonapi.io/v2/jettons/${encodeURIComponent(address)}`, tonapi)
  }
  if (!sources.length) return { ...unknown('Could not reach the security services', now), sources: [] }
  return combine(signals, sources, now)
}
