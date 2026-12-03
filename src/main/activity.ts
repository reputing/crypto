import fs from 'node:fs'
import path from 'node:path'
import { getAddress, hexToBigInt, padHex, type Hex } from 'viem'
import type { ActivityItem, ActivityView, Env, Family, TxStatus } from '../shared/types'
import { NETS, NET_BY_KEY, txUrl, type NetDef } from '../core/networks'
import { findToken } from '../core/tokens'
import { esplora, evmClient, solRpc, tonV3, pools } from '../core/providers/chains'
import { getJson } from '../core/providers/pool'
import { receiptStatus, type EvmClient } from '../core/chains/evm'
import type { AccountMeta, CustomToken } from './service'

export interface LocalTx {
  hash: string; accountId: string; network: string; chain: Family; env: Env; to: string; symbol: string; contract?: string
  amountBase: string; decimals: number; dp: number; createdAt: number; status: TxStatus; nonce?: number; note?: string
  /** kept so a stuck EVM transaction can be sped up or cancelled with the same nonce */
  params?: { to: string; value: string; data: string; gas: string; maxFeePerGas: string; maxPriorityFeePerGas: string }
}
export interface DetectedItem { id: string; network: string; accountId: string; symbol: string; amountBase: string; decimals: number; dp: number; at: number; source: 'balance' }
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

const item = (n: NetDef, p: Omit<ActivityItem, 'chain' | 'network' | 'env' | 'explorerUrl'> & { explorerUrl?: string | null }): ActivityItem => ({ chain: n.family, network: n.key, env: n.env, explorerUrl: p.hash ? txUrl(n, p.hash) : null, ...p })

// ---- pure parsers (unit-tested with captured fixtures)
export function parseBlockscout(n: NetDef, addr: string, accountId: string, txs: any[], internal: any[], transfers: any[]): ActivityItem[] {
  const me = addr.toLowerCase(), out: ActivityItem[] = []
  const hash = (x: any) => String(x?.hash ?? x?.address_hash ?? '').toLowerCase()
  for (const t of txs) {
    const v = BigInt(t.value ?? '0'); if (v === 0n) continue
    const incoming = hash(t.to) === me, outgoing = hash(t.from) === me; if (!incoming && !outgoing) continue
    out.push(item(n, { id: `${n.key}:${t.hash}:n`, accountId, direction: incoming && !outgoing ? 'in' : 'out', symbol: n.native.symbol, amountBase: v.toString(), decimals: 18, dp: 8, fiat: null,
      at: Date.parse(t.timestamp) || 0, status: t.status === 'ok' ? 'confirmed' : t.result === 'pending' || t.status == null ? 'pending' : 'failed', hash: t.transaction_hash ?? t.hash, counterparty: getAddress(incoming ? t.from.hash : t.to?.hash ?? t.from.hash), origin: 'chain' }))
  }
  for (const t of internal) {
    const v = BigInt(t.value ?? '0'); if (v === 0n || t.success === false) continue
    const incoming = hash(t.to) === me; if (!incoming && hash(t.from) !== me) continue
    out.push(item(n, { id: `${n.key}:${t.transaction_hash}:i:${t.index ?? 0}`, accountId, direction: incoming ? 'in' : 'out', symbol: n.native.symbol, amountBase: v.toString(), decimals: 18, dp: 8, fiat: null,
      at: Date.parse(t.timestamp) || 0, status: 'confirmed', hash: t.transaction_hash, counterparty: t.from?.hash ? getAddress(incoming ? t.from.hash : t.to.hash) : undefined, origin: 'chain' }))
  }
  for (const t of transfers) {
    const incoming = hash(t.to) === me; if (!incoming && hash(t.from) !== me) continue
    const tok = t.token ?? {}; const dec = Number(t.total?.decimals ?? tok.decimals ?? 18); const val = t.total?.value; if (val === undefined || val === null) continue
    const known = tok.address_hash ? findToken(n.key, tok.address_hash) : undefined
    out.push(item(n, { id: `${n.key}:${t.transaction_hash}:t:${t.log_index ?? 0}`, accountId, direction: incoming ? 'in' : 'out', symbol: String(known?.symbol ?? tok.symbol ?? 'TOKEN').slice(0, 20) + (known?.verified ? '' : ' (unverified)'),
      amountBase: String(val), decimals: dec, dp: Math.min(dec, 4), fiat: null, at: Date.parse(t.timestamp) || 0, status: 'confirmed', hash: t.transaction_hash, counterparty: getAddress(incoming ? t.from.hash : t.to.hash), origin: 'chain' }))
  }
  return out
}
export function parseEsplora(n: NetDef, addr: string, accountId: string, txs: any[], nowMs: number): ActivityItem[] {
  return txs.slice(0, 25).flatMap(tx => {
    const recv: bigint = tx.vout.filter((o: any) => o.scriptpubkey_address === addr).reduce((s: bigint, o: any) => s + BigInt(o.value), 0n)
    const sent: bigint = tx.vin.filter((i: any) => i.prevout?.scriptpubkey_address === addr).reduce((s: bigint, i: any) => s + BigInt(i.prevout.value), 0n)
    const net: bigint = recv - sent; if (net === 0n) return []
    return [item(n, { id: `${n.key}:${tx.txid}:${accountId}`, accountId, direction: net > 0n ? 'in' : 'out', symbol: n.native.symbol, amountBase: (net > 0n ? net : -net).toString(), decimals: 8, dp: 8, fiat: null,
      at: (tx.status.block_time ?? Math.floor(nowMs / 1000)) * 1000, status: tx.status.confirmed ? 'confirmed' : 'pending', hash: tx.txid, origin: 'chain' })]
  })
}
export function parseTonActions(n: NetDef, addr: string, accountId: string, actions: any[], book: Record<string, any>, meta: Record<string, any>): ActivityItem[] {
  const me = addr.toLowerCase(), fr = (raw: string) => String(book?.[raw]?.user_friendly ?? raw)
  const mine = (raw: string) => (book?.[raw]?.user_friendly ?? raw).toLowerCase() === me
  const out: ActivityItem[] = []
  for (const a of actions) {
    const d = a.details ?? {}; const at = (a.start_utime ?? 0) * 1000; const status: TxStatus = a.success === false ? 'failed' : 'confirmed'; const id = `${n.key}:${a.trace_id}:${a.type}`
    if (a.type === 'ton_transfer') { const inc = mine(d.destination); if (!inc && !mine(d.source)) continue
      out.push(item(n, { id, accountId, direction: inc ? 'in' : 'out', symbol: 'TON', amountBase: String(d.value ?? '0'), decimals: 9, dp: 8, fiat: null, at, status, hash: a.trace_id ?? '', counterparty: fr(inc ? d.source : d.destination), origin: 'chain', explorerUrl: `${n.explorer}/transaction/${encodeURIComponent(a.transactions?.[0] ?? '')}` })) }
    else if (a.type === 'jetton_transfer') { const inc = mine(d.receiver); if (!inc && !mine(d.sender)) continue
      const ti = meta?.[d.asset]?.token_info?.find((t: any) => t.type === 'jetton_masters') ?? {}; const dec = Number(ti.extra?.decimals ?? ti.decimals ?? 9) || 9
      const friendly = fr(d.asset); const reg = findToken(n.key, friendly)
      out.push(item(n, { id, accountId, direction: inc ? 'in' : 'out', symbol: String(reg?.symbol ?? ti.symbol ?? 'JETTON').slice(0, 20) + (reg?.verified ? '' : ' (unverified)'), amountBase: String(d.amount ?? '0'), decimals: reg?.decimals ?? dec, dp: Math.min(reg?.decimals ?? dec, 4), fiat: null, at, status, hash: a.trace_id ?? '', counterparty: fr(inc ? d.sender : d.receiver), origin: 'chain',
        explorerUrl: `${n.explorer}/transaction/${encodeURIComponent(a.transactions?.[0] ?? '')}` })) }
  }
  return out
}

export class ActivityService {
  constructor(private dir: string, private getAccounts: () => AccountMeta[], private clientFor: (net: string) => EvmClient, private getCustom: () => CustomToken[] = () => [], private now = () => Date.now()) {}
  private get file() { return path.join(this.dir, 'activity.json') }
  private get detectedFile() { return path.join(this.dir, 'detected.json') }
  private read(): LocalTx[] { try { return (JSON.parse(fs.readFileSync(this.file, 'utf8')) as LocalTx[]).map(t => ({ ...t, network: t.network ?? (t.env === 'mainnet' ? 'ethereum' : 'sepolia') })) } catch { return [] } }
  private write(rows: LocalTx[]) { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 }); fs.renameSync(tmp, this.file) }
  addLocal(tx: LocalTx) { const r = this.read().filter(x => x.hash !== tx.hash); r.push(tx); this.write(r) }
  setStatus(hash: string, status: TxStatus) { const r = this.read(); const t = r.find(x => x.hash === hash); if (t && t.status !== status) { t.status = status; this.write(r) } }
  removeLocal(hash: string) { this.write(this.read().filter(x => x.hash !== hash)) }
  getLocal(hash: string) { return this.read().find(x => x.hash === hash) }
  localTxs() { return this.read() }
  pendingCount() { return this.read().filter(t => t.status === 'pending' || t.status === 'unknown').length }
  readDetected(): DetectedItem[] { try { return JSON.parse(fs.readFileSync(this.detectedFile, 'utf8')) } catch { return [] } }
  addDetected(d: DetectedItem) { const all = this.readDetected().filter(x => x.id !== d.id); all.push(d); fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.detectedFile, JSON.stringify(all.slice(-300)), { mode: 0o600 }) }

  /** Reconcile submitted transactions by hash. A missing tx is "unknown", never silently dropped or resent. */
  async reconcile() {
    for (const t of this.read().filter(x => x.status === 'pending' || x.status === 'unknown')) {
      try {
        if (t.chain === 'evm') {
          const s = await receiptStatus(this.clientFor(t.network), t.hash as Hex)
          if (s === 'confirmed' || s === 'failed') this.setStatus(t.hash, s); else if (s === 'pending') this.setStatus(t.hash, 'pending'); else if (this.now() - t.createdAt > 15 * 60_000) this.setStatus(t.hash, 'unknown')
        } else if (t.chain === 'bitcoin' || t.chain === 'litecoin') {
          const st: any = await esplora(t.network, `/tx/${t.hash}/status`).catch(() => null)
          if (st?.confirmed) this.setStatus(t.hash, 'confirmed'); else if (!st && this.now() - t.createdAt > 30 * 60_000) this.setStatus(t.hash, 'unknown')
        } else if (t.chain === 'solana') {
          const r = await solRpc(t.network, 'getSignatureStatuses', [[t.hash], { searchTransactionHistory: true }])
          const s = r.value?.[0]; if (s) this.setStatus(t.hash, s.err ? 'failed' : s.confirmationStatus === 'processed' ? 'pending' : 'confirmed'); else if (this.now() - t.createdAt > 3 * 60_000) this.setStatus(t.hash, 'unknown')
        } else if (t.chain === 'ton') {
          const r: any = await tonV3(t.network, 'transactionsByMessage', { msg_hash: t.hash, direction: 'in', limit: '1' }).catch(() => null)
          const tx = r?.transactions?.[0]; if (tx) this.setStatus(t.hash, tx.description?.aborted || tx.description?.compute_ph?.success === false ? 'failed' : 'confirmed'); else if (this.now() - t.createdAt > 10 * 60_000) this.setStatus(t.hash, 'unknown')
        }
      } catch { /* provider down: keep state */ }
    }
  }

  /** Who recently sent this account something? Used to attach a sender to a freshly detected deposit. */
  async recentIncoming(network: string, accountId: string): Promise<ActivityItem[]> {
    const net = NET_BY_KEY[network]; const a = this.getAccounts().find(x => x.id === accountId); if (!net || !a) return []
    return (await this.history(net, a)).filter(i => i.direction === 'in')
  }
  /** Live details for one transaction sent from Slint: status, confirmations and the fee actually paid (best effort per chain). */
  async detail(hash: string): Promise<{ status: TxStatus; confirmations: number | null; block: number | null; feePaid: { amountBase: string; decimals: number; symbol: string } | null }> {
    await this.reconcile().catch(() => {})
    const t = this.getLocal(hash); if (!t) throw new Error('Unknown transaction')
    const out = { status: t.status, confirmations: null as number | null, block: null as number | null, feePaid: null as { amountBase: string; decimals: number; symbol: string } | null }
    const n = NET_BY_KEY[t.network]
    try {
      if (t.chain === 'evm') {
        const c: any = this.clientFor(t.network); const r = await c.getTransactionReceipt({ hash: hash as Hex })
        out.block = Number(r.blockNumber); const tip = Number(await c.getBlockNumber()); out.confirmations = Math.max(1, tip - out.block + 1)
        if (r.gasUsed !== undefined && r.effectiveGasPrice !== undefined) out.feePaid = { amountBase: (r.gasUsed * r.effectiveGasPrice).toString(), decimals: 18, symbol: n.native.symbol }
      } else if (t.chain === 'bitcoin' || t.chain === 'litecoin') {
        const st: any = await esplora(t.network, `/tx/${hash}/status`)
        if (st?.confirmed) { out.block = Number(st.block_height); const tip = Number(await esplora(t.network, '/blocks/tip/height')); out.confirmations = Math.max(1, tip - out.block + 1) } else out.confirmations = 0
        const tx: any = await esplora(t.network, `/tx/${hash}`).catch(() => null); if (tx?.fee !== undefined) out.feePaid = { amountBase: String(tx.fee), decimals: 8, symbol: n.native.symbol }
      } else if (t.chain === 'solana') {
        const r = await solRpc(t.network, 'getSignatureStatuses', [[hash], { searchTransactionHistory: true }]); const s = r.value?.[0]
        if (s) { out.confirmations = s.confirmationStatus === 'finalized' ? 32 : (s.confirmations ?? 0); out.block = s.slot ?? null }
        const tx: any = await solRpc(t.network, 'getTransaction', [hash, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]).catch(() => null); if (tx?.meta?.fee !== undefined) out.feePaid = { amountBase: String(tx.meta.fee), decimals: 9, symbol: n.native.symbol }
      }
    } catch { /* not indexed yet: status alone is shown */ }
    return out
  }

  async list(env: Env, limit = 60): Promise<ActivityView> {
    const accounts = this.getAccounts().filter(a => a.network === env)
    const notes: string[] = []
    const items: ActivityItem[] = this.read().filter(t => t.env === env).map(t => { const n = NET_BY_KEY[t.network]
      return { id: `local:${t.hash}`, accountId: t.accountId, chain: t.chain, network: t.network, env, direction: 'out' as const, symbol: t.symbol, amountBase: t.amountBase, decimals: t.decimals, dp: t.dp, fiat: null, at: t.createdAt, status: t.status, hash: t.hash, explorerUrl: n ? txUrl(n, t.hash) : null, counterparty: t.to, origin: 'local' as const, note: t.note } })
    const jobs: Promise<void>[] = []
    for (const net of NETS.filter(n => n.env === env)) {
      const mine = [...new Map(accounts.filter(a => a.family === net.family).map(a => [a.address, a])).values()]
      for (const a of mine) jobs.push((async () => {
        try { items.push(...await this.history(net, a)) }
        catch { notes.push(`${net.label} history is unavailable right now; showing what Slint has already seen.`) }
      })())
    }
    await Promise.all(jobs)
    for (const d of this.readDetected()) { const n = NET_BY_KEY[d.network]; if (!n || n.env !== env) continue
      items.push({ id: `detected:${d.id}`, accountId: d.accountId, chain: n.family, network: n.key, env, direction: 'in', symbol: d.symbol, amountBase: d.amountBase, decimals: d.decimals, dp: d.dp, fiat: null, at: d.at, status: 'confirmed', hash: '', explorerUrl: null, origin: 'chain', counterparty: undefined, note: 'Detected from a balance increase (no transaction details available on this network)' } as ActivityItem) }
    const seen = new Set<string>()
    // chain history supersedes a local record with the same hash
    const chainHashes = new Set(items.filter(i => i.origin === 'chain' && i.hash).map(i => i.hash.toLowerCase()))
    const out = items.filter(i => !(i.origin === 'local' && chainHashes.has(i.hash.toLowerCase()) && i.status !== 'pending')).filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true))).sort((x, y) => y.at - x.at).slice(0, limit)
    return { items: out, notes: [...new Set(notes)] }
  }

  private async history(net: NetDef, a: AccountMeta): Promise<ActivityItem[]> {
    if (net.utxo) return parseEsplora(net, a.address, a.id, await esplora<any[]>(net.key, `/address/${a.address}/txs`), this.now())
    if (net.family === 'evm') return net.indexer ? this.blockscout(net, a) : this.evmLogs(net, a)
    if (net.family === 'solana') return this.solana(net, a)
    if (net.family === 'ton') { const r = await tonV3<any>(net.key, 'actions', { account: a.address, limit: '30', sort: 'desc' }); return parseTonActions(net, a.address, a.id, r.actions ?? [], r.address_book ?? {}, r.metadata ?? {}) }
    return []
  }
  private async blockscout(net: NetDef, a: AccountMeta): Promise<ActivityItem[]> {
    const base = `${net.indexer!.url}/api/v2/addresses/${a.address}`
    const get = (p: string) => getJson(`${base}${p}`, AbortSignal.timeout(12_000)).then(j => (j.items ?? []).slice(0, 40)).catch(() => [])
    const [txs, internal, transfers] = await Promise.all([getJson(`${base}/transactions`, AbortSignal.timeout(12_000)).then(j => (j.items ?? []).slice(0, 40)), get('/internal-transactions'), get('/token-transfers?type=ERC-20')])
    return parseBlockscout(net, a.address, a.id, txs, internal, transfers)
  }
  /** Networks without a usable indexer: ERC-20 transfers to/from the address from RPC logs (recent window). Native deposits come from balance-change detection. */
  private async evmLogs(net: NetDef, a: AccountMeta): Promise<ActivityItem[]> {
    const c = evmClient(net.key); const head = await c.getBlockNumber(); const from = head > 40_000n ? head - 40_000n : 0n; const me = padHex(getAddress(a.address).toLowerCase() as Hex, { size: 32 })
    const out: ActivityItem[] = []
    for (const [dir, topics] of [['in', [TRANSFER_TOPIC, null, me]], ['out', [TRANSFER_TOPIC, me]]] as const) {
      const logs = await c.request({ method: 'eth_getLogs', params: [{ fromBlock: ('0x' + from.toString(16)) as Hex, toBlock: 'latest', topics: topics as never }] } as never).catch(() => [] as any[]) as any[]
      for (const l of logs.slice(-60)) {
        if (l.topics.length !== 3) continue // ERC-721 Transfer has 4 topics
        const known = findToken(net.key, l.address) ?? this.getCustom().find(t => t.net === net.key && t.address.toLowerCase() === l.address.toLowerCase())
        if (!known) continue // unknown decimals: do not guess
        out.push(item(net, { id: `${net.key}:${l.transactionHash}:${l.logIndex}`, accountId: a.id, direction: dir, symbol: String(known.symbol).slice(0, 20) + (('verified' in known && known.verified) ? '' : ' (unverified)'), amountBase: hexToBigInt(l.data as Hex).toString(), decimals: known.decimals, dp: Math.min(known.decimals, 4), fiat: null,
          at: 0, status: 'confirmed', hash: l.transactionHash, counterparty: getAddress('0x' + l.topics[dir === 'in' ? 1 : 2].slice(26)), origin: 'chain' }))
      }
    }
    // block timestamps for the few items found
    const blocks = new Map<string, number>()
    await Promise.all(out.slice(0, 40).map(async i => { try { const r = await c.getTransactionReceipt({ hash: i.hash as Hex }); const k = r.blockNumber.toString(); if (!blocks.has(k)) blocks.set(k, Number((await c.getBlock({ blockNumber: r.blockNumber })).timestamp) * 1000); i.at = blocks.get(k)! } catch { i.at = this.now() } }))
    return out
  }
  private async solana(net: NetDef, a: AccountMeta): Promise<ActivityItem[]> {
    const sigs: any[] = await solRpc(net.key, 'getSignaturesForAddress', [a.address, { limit: 8 }]); const out: ActivityItem[] = []
    for (const s of sigs) {
      const tx = await solRpc(net.key, 'getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]).catch(() => null)
      if (!tx?.meta) continue
      const keys: string[] = tx.transaction.message.accountKeys.map((k: any) => (typeof k === 'string' ? k : k.pubkey)); const i = keys.indexOf(a.address)
      const status: TxStatus = tx.meta.err ? 'failed' : 'confirmed'; const at = (tx.blockTime ?? Math.floor(this.now() / 1000)) * 1000
      if (i >= 0) { let d = BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]); if (i === 0) d += BigInt(tx.meta.fee)
        if (d !== 0n) out.push(item(net, { id: `${net.key}:${s.signature}:sol`, accountId: a.id, direction: d > 0n ? 'in' : 'out', symbol: 'SOL', amountBase: (d > 0n ? d : -d).toString(), decimals: 9, dp: 8, fiat: null, at, status, hash: s.signature, origin: 'chain' })) }
      const sum = (arr: any[] | undefined) => { const m: Record<string, bigint> = {}; for (const b of arr ?? []) if (b.owner === a.address) m[b.mint] = (m[b.mint] ?? 0n) + BigInt(b.uiTokenAmount.amount); return m }
      const pre = sum(tx.meta.preTokenBalances), post = sum(tx.meta.postTokenBalances)
      for (const mint of new Set([...Object.keys(pre), ...Object.keys(post)])) { const d = (post[mint] ?? 0n) - (pre[mint] ?? 0n); if (d === 0n) continue
        const t = findToken(net.key, mint); const dec = t?.decimals ?? (tx.meta.postTokenBalances ?? tx.meta.preTokenBalances)?.find((b: any) => b.mint === mint)?.uiTokenAmount.decimals ?? 0
        out.push(item(net, { id: `${net.key}:${s.signature}:${mint}`, accountId: a.id, direction: d > 0n ? 'in' : 'out', symbol: (t?.symbol ?? `${mint.slice(0, 4)}…`) + (t?.verified ? '' : ' (unverified)'), amountBase: (d > 0n ? d : -d).toString(), decimals: dec, dp: Math.min(dec, 4), fiat: null, at, status, hash: s.signature, origin: 'chain' })) }
    }
    return out
  }
}
void pools
