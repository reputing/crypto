import dns from 'node:dns/promises'
import { NET_BY_KEY } from '../core/networks'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, imageUrl, inlineImage, isPrivateIp, parseBlockscoutNfts, parseTonNfts, parseToncenterNfts, type NftItem } from '../core/nft'
import { getJson } from '../core/providers/pool'
import type { WalletService } from './service'

export interface NftList { items: NftItem[]; errors: string[]; sendable: Record<string, string> }  // sendable: item id -> account id that can send it
type Json = (url: string, signal?: AbortSignal) => Promise<any>
const TONAPI = (net: string) => (net === 'ton' ? 'https://tonapi.io/v2' : 'https://testnet.tonapi.io/v2')
const TONCENTER = (net: string) => (net === 'ton' ? 'https://toncenter.com/api/v3' : 'https://testnet.toncenter.com/api/v3')
/** A network failure says only "fetch failed"; the cause (DNS, reset, blocked) is what tells you why. */
const why = (e: unknown) => { const m = (e as Error).message.split('\n')[0]; const c = (e as { cause?: { code?: string; message?: string } }).cause; return c?.code || c?.message ? `${m} (${c.code ?? c.message})` : m }

/** The owner of a TON NFT according to the indexer. Used to double-check before a transfer is built. */
export async function tonNftOwner(net: string, item: string, json: Json = getJson): Promise<string | null> {
  try { const j = await json(`${TONAPI(net)}/nfts/${encodeURIComponent(item)}`, AbortSignal.timeout(12_000)); return typeof j?.owner?.address === 'string' ? j.owner.address : null }
  catch (first) {
    try { const j = await json(`${TONCENTER(net)}/nft/items?${new URLSearchParams({ address: item, limit: '1' })}`, AbortSignal.timeout(12_000)); const o = j?.nft_items?.[0]?.owner_address; return typeof o === 'string' ? o : null }
    catch { throw first }
  }
}

export class NftService {
  constructor(private svc: WalletService, private json: Json = getJson, private resolveHost: (h: string) => Promise<string[]> = async h => (await dns.lookup(h, { all: true })).map(a => a.address), private fetchImg: typeof fetch = fetch) {}

  /** Everything held by your accounts on the chosen environment. A network that fails is reported, not hidden, and does not stop the rest. */
  async list(env: 'mainnet' | 'testnet'): Promise<NftList> {
    const accts = this.svc.accounts().filter(a => a.network === env && (a.family === 'evm' || a.family === 'ton'))
    const jobs: { run: () => Promise<NftItem[]>; label: string; acct: (typeof accts)[number] }[] = []
    const seen = new Set<string>()
    for (const a of accts) {
      if (a.family === 'evm') {
        const key = a.address.toLowerCase(); if (seen.has(key)) continue; seen.add(key) // the same address is the same account on every EVM network
        for (const n of Object.values(NET_BY_KEY)) if (n.family === 'evm' && n.env === env && n.indexer) jobs.push({ acct: a, label: n.label, run: () => this.evm(n.key, n.indexer!.url, a.address) })
      } else { const key = a.address; if (seen.has(key)) continue; seen.add(key); const net = env === 'mainnet' ? 'ton' : 'ton-testnet'; if (NET_BY_KEY[net]) jobs.push({ acct: a, label: NET_BY_KEY[net].label, run: async () => {
          try { return parseTonNfts(await this.json(`${TONAPI(net)}/accounts/${encodeURIComponent(a.address)}/nfts?limit=100&indirect_ownership=false`, AbortSignal.timeout(15_000)), net, a.address, env === 'testnet') }
          catch (first) { // tonapi unreachable from some networks: toncenter answers the same question
            try { return parseToncenterNfts(await this.json(`${TONCENTER(net)}/nft/items?${new URLSearchParams({ owner_address: a.address, limit: '100' })}`, AbortSignal.timeout(15_000)), net, a.address, env === 'testnet') }
            catch (second) { throw new Error(`${why(first)}; fallback: ${why(second)}`) }
          }
        } }) }
    }
    const res = await Promise.allSettled(jobs.map(j => j.run()))
    const items: NftItem[] = [], errors: string[] = [], sendable: Record<string, string> = {}
    res.forEach((r, i) => {
      if (r.status === 'rejected') { const m = `${jobs[i].label}: ${why(r.reason)}`; if (!errors.includes(m)) errors.push(m); return }
      for (const it of r.value) { items.push(it); if (jobs[i].acct.kind !== 'watch') sendable[it.id] = jobs[i].acct.id }
    })
    return { items, errors, sendable }
  }
  private async evm(net: string, base: string, address: string): Promise<NftItem[]> {
    const out: NftItem[] = []; let next = ''
    for (let page = 0; page < 3; page++) {
      const j = await this.json(`${base}/api/v2/addresses/${address}/nft?type=ERC-721,ERC-1155${next}`, AbortSignal.timeout(15_000))
      out.push(...parseBlockscoutNfts(j, net, address)); const np = j?.next_page_params
      if (!np || typeof np !== 'object') break
      next = '&' + Object.entries(np).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
    }
    return out
  }

  /**
   * A picture for the page, as a data URL (the page itself may not load anything from the internet). The address comes from untrusted
   * NFT metadata, so: https only, no redirects, the host must resolve to a public address, only real image types, size capped.
   */
  async image(raw: string): Promise<string | null> {
    const inline = inlineImage(raw); if (inline) return inline
    const u = imageUrl(raw); if (!u) return null
    try {
      const host = new URL(u).hostname.replace(/^\[|\]$/g, '')
      const ips = /^[\d.]+$|:/.test(host) ? [host] : await this.resolveHost(host)
      if (!ips.length || ips.some(isPrivateIp)) return null
      const r = await this.fetchImg(u, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { accept: IMAGE_TYPES.join(',') } })
      const type = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      if (!r.ok || !IMAGE_TYPES.includes(type)) return null
      const len = Number(r.headers.get('content-length') ?? 0); if (len > MAX_IMAGE_BYTES) return null
      const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX_IMAGE_BYTES) return null
      return `data:${type};base64,${buf.toString('base64')}`
    } catch { return null }
  }
}
