import fs from 'node:fs'
import path from 'node:path'
import type { ActivityItem, ActivityView, Env, Family, TxStatus } from '../shared/types'
import { ALL_TOKENS } from '../core/tokens'
import { EXPLORER, fetchJson, RPC, solRpc } from '../core/providers/chains'
import { receiptStatus, type EvmClient } from '../core/chains/evm'
import type { AccountMeta } from './service'

export interface LocalTx {
  hash: string; accountId: string; chain: 'evm'; env: Env; to: string; symbol: string; contract?: string
  amountBase: string; decimals: number; dp: number; createdAt: number; status: TxStatus; nonce: number
}
const explorerTx = (chain: Family, env: Env, hash: string) =>
  chain === 'evm' ? `${EXPLORER.evm[env]}/tx/${hash}` : chain === 'bitcoin' ? `${EXPLORER.btc[env]}/tx/${hash}` : `${EXPLORER.solana.mainnet}/tx/${hash}${env === 'testnet' ? '?cluster=devnet' : ''}`

export class ActivityService {
  constructor(private dir: string, private getAccounts: () => AccountMeta[], private clientFor: (env: Env) => EvmClient, private now = () => Date.now()) {}
  private get file() { return path.join(this.dir, 'activity.json') }
  private read(): LocalTx[] { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { return [] } }
  private write(rows: LocalTx[]) {
    fs.mkdirSync(this.dir, { recursive: true })
    const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 }); fs.renameSync(tmp, this.file)
  }
  addLocal(tx: LocalTx) { const r = this.read().filter(x => x.hash !== tx.hash); r.push(tx); this.write(r) }
  setStatus(hash: string, status: TxStatus) { const r = this.read(); const t = r.find(x => x.hash === hash); if (t && t.status !== status) { t.status = status; this.write(r) } }
  pendingCount() { return this.read().filter(t => t.status === 'pending' || t.status === 'unknown').length }

  /** Reconcile submitted transactions by hash. A missing tx is "unknown", never silently dropped or resent. */
  async reconcile() {
    for (const t of this.read().filter(x => x.status === 'pending' || x.status === 'unknown')) {
      try {
        const s = await receiptStatus(this.clientFor(t.env), t.hash as `0x${string}`)
        if (s === 'confirmed' || s === 'failed') this.setStatus(t.hash, s)
        else if (s === 'pending') this.setStatus(t.hash, 'pending')
        else if (this.now() - t.createdAt > 15 * 60_000) this.setStatus(t.hash, 'unknown')
      } catch { /* provider down: keep state */ }
    }
  }

  async list(env: Env, limit = 50): Promise<ActivityView> {
    const accounts = this.getAccounts().filter(a => a.network === env)
    const notes: string[] = []
    const items: ActivityItem[] = this.read().filter(t => t.env === env).map(t => ({
      id: `local:${t.hash}`, accountId: t.accountId, chain: 'evm', env, direction: 'out', symbol: t.symbol, amountBase: t.amountBase, decimals: t.decimals, dp: t.dp,
      fiat: null, at: t.createdAt, status: t.status, hash: t.hash, explorerUrl: explorerTx('evm', env, t.hash), counterparty: t.to, origin: 'local'
    }))
    if (accounts.some(a => a.family === 'evm')) notes.push('Ethereum: incoming history needs an indexer, which is not configured. Transactions sent from Slint are listed.')
    await Promise.all(accounts.map(async a => {
      try {
        if (a.family === 'bitcoin') items.push(...await this.btc(env, a))
        else if (a.family === 'solana') items.push(...await this.sol(env, a))
      } catch { notes.push(`${a.family === 'bitcoin' ? 'Bitcoin' : 'Solana'} history is unavailable right now.`) }
    }))
    const seen = new Set<string>()
    const out = items.filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true))).sort((x, y) => y.at - x.at).slice(0, limit)
    return { items: out, notes: [...new Set(notes)] }
  }

  private async btc(env: Env, a: AccountMeta): Promise<ActivityItem[]> {
    const txs: any[] = await fetchJson(`${RPC.btc[env]}/address/${a.address}/txs`)
    return txs.slice(0, 25).flatMap(tx => {
      const recv: bigint = tx.vout.filter((o: any) => o.scriptpubkey_address === a.address).reduce((s: bigint, o: any) => s + BigInt(o.value), 0n)
      const sent: bigint = tx.vin.filter((i: any) => i.prevout?.scriptpubkey_address === a.address).reduce((s: bigint, i: any) => s + BigInt(i.prevout.value), 0n)
      const net: bigint = recv - sent
      if (net === 0n) return []
      return [{
        id: `btc:${tx.txid}:${a.id}`, accountId: a.id, chain: 'bitcoin' as const, env, direction: net > 0n ? 'in' as const : 'out' as const, symbol: 'BTC',
        amountBase: (net > 0n ? net : -net).toString(), decimals: 8, dp: 8, fiat: null, at: (tx.status.block_time ?? Math.floor(this.now() / 1000)) * 1000,
        status: tx.status.confirmed ? 'confirmed' as const : 'pending' as const, hash: tx.txid, explorerUrl: explorerTx('bitcoin', env, tx.txid), origin: 'chain' as const
      }]
    })
  }

  private async sol(env: Env, a: AccountMeta): Promise<ActivityItem[]> {
    const sigs: any[] = await solRpc(env, 'getSignaturesForAddress', [a.address, { limit: 8 }])
    const out: ActivityItem[] = []
    for (const s of sigs) {
      const tx = await solRpc(env, 'getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]).catch(() => null)
      if (!tx?.meta) continue
      const keys: string[] = tx.transaction.message.accountKeys.map((k: any) => (typeof k === 'string' ? k : k.pubkey))
      const i = keys.indexOf(a.address)
      const status: TxStatus = tx.meta.err ? 'failed' : 'confirmed'
      const at = (tx.blockTime ?? Math.floor(this.now() / 1000)) * 1000
      if (i >= 0) {
        let d = BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i])
        if (i === 0) d += BigInt(tx.meta.fee) // fee is paid by the first signer; show the transfer itself
        if (d !== 0n) out.push({ id: `sol:${s.signature}:sol`, accountId: a.id, chain: 'solana', env, direction: d > 0n ? 'in' : 'out', symbol: 'SOL', amountBase: (d > 0n ? d : -d).toString(), decimals: 9, dp: 8, fiat: null, at, status, hash: s.signature, explorerUrl: explorerTx('solana', env, s.signature), origin: 'chain' })
      }
      const sum = (arr: any[] | undefined) => { const m: Record<string, bigint> = {}; for (const b of arr ?? []) if (b.owner === a.address) m[b.mint] = (m[b.mint] ?? 0n) + BigInt(b.uiTokenAmount.amount); return m }
      const pre = sum(tx.meta.preTokenBalances), post = sum(tx.meta.postTokenBalances)
      for (const mint of new Set([...Object.keys(pre), ...Object.keys(post)])) {
        const d = (post[mint] ?? 0n) - (pre[mint] ?? 0n); if (d === 0n) continue
        const t = ALL_TOKENS.find(x => x.chain === 'solana' && x.address === mint && x.network === env); if (!t) continue
        out.push({ id: `sol:${s.signature}:${mint}`, accountId: a.id, chain: 'solana', env, direction: d > 0n ? 'in' : 'out', symbol: t.symbol, amountBase: (d > 0n ? d : -d).toString(), decimals: t.decimals, dp: t.dp, fiat: null, at, status, hash: s.signature, explorerUrl: explorerTx('solana', env, s.signature), origin: 'chain' })
      }
    }
    return out
  }
}
