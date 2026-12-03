import { Address } from '@ton/core'
import { normalize } from 'viem/ens'
import type { Family } from '../../shared/types'
import { validateAddress } from '../address'
import { getJson } from './pool'
import { createPublicClient, fallback, http } from 'viem'
import { mainnet } from 'viem/chains'
import { pools } from './chains'

/**
 * Name lookups: ENS (alice.eth), TON DNS (alice.ton) and Telegram usernames (@alice, which are alice.t.me on TON).
 * A name is only a convenience for typing. The lookup returns an ADDRESS and the send dialog shows it in full before you use it:
 * names can be re-pointed by their owner, so the review always shows the real address, never just the name.
 */
export type NameKind = 'ens' | 'ton' | 'tme'
export interface Resolved { input: string; name: string; kind: NameKind; family: Family; address: string; source: string }
export function classifyName(input: string): { kind: NameKind; name: string } | null {
  const s = input.trim().toLowerCase()
  if (!s || s.length > 100 || /\s/.test(s)) return null
  if (/^@[a-z][a-z0-9_]{3,31}$/.test(s)) return { kind: 'tme', name: `${s.slice(1)}.t.me` }
  if (/^[a-z][a-z0-9_]{3,31}\.t\.me$/.test(s)) return { kind: 'tme', name: s }
  if (/^([a-z0-9-]+\.)+eth$/.test(s)) return { kind: 'ens', name: s }
  if (/^([a-z0-9-]+\.)+ton$/.test(s)) return { kind: 'ton', name: s }
  return null
}
export const NAME_FAMILY: Record<NameKind, Family> = { ens: 'evm', ton: 'ton', tme: 'ton' }

export interface NamePorts { ens(name: string): Promise<string | null>; tonDns(name: string): Promise<string | null> }
export const livePorts: NamePorts = {
  // viem's own mainnet definition carries the ENS registry contracts; only the endpoints are ours (failover, custom RPC).
  ens: async name => (await createPublicClient({ chain: mainnet, transport: fallback(pools.get('ethereum').urls.map(u => http(u, { timeout: 9000, retryCount: 0 })), { rank: false }) }).getEnsAddress({ name: normalize(name) })) ?? null,
  tonDns: async name => {
    const r = await getJson(`https://tonapi.io/v2/dns/${encodeURIComponent(name)}/resolve`, AbortSignal.timeout(12_000)).catch((e: Error) => { if (/HTTP 404/.test(e.message)) return null; throw e })
    return typeof r?.wallet?.address === 'string' ? r.wallet.address : null
  }
}

export async function resolveName(input: string, ports: NamePorts = livePorts): Promise<Resolved> {
  const c = classifyName(input); if (!c) throw new Error('That is not a name Slint can look up (try alice.eth, alice.ton or @alice)')
  const family = NAME_FAMILY[c.kind]; let address: string | null
  try { address = c.kind === 'ens' ? await ports.ens(c.name) : await ports.tonDns(c.name) }
  catch (e) { throw new Error(`Could not look up ${c.name} right now (${String((e as Error).message).split('\n')[0].slice(0, 80)})`) }
  if (!address) throw new Error(c.kind === 'tme' ? `${c.name} has no wallet address linked. Ask them to add one in Telegram or Tonkeeper.` : `${c.name} does not point to an address.`)
  if (family === 'ton') { try { address = Address.parse(address).toString({ bounceable: false, urlSafe: true, testOnly: false }) } catch { throw new Error(`${c.name} returned an address Slint cannot read.`) } }
  if (!validateAddress(family, 'mainnet', address)) throw new Error(`${c.name} returned an invalid address.`)
  return { input, name: c.name, kind: c.kind, family, address, source: c.kind === 'ens' ? 'ENS' : 'TON DNS' }
}
