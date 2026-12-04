import fs from 'node:fs'
import path from 'node:path'
import { formatPlain } from '../core/amounts'
import type { FeeJobInput } from './send'
import type { PrepareParams } from './send-adapters'

export interface FeeJob extends FeeJobInput { attempts: number; lastError?: string }
export interface FeeRecord { id: string; at: number; symbol: string; amountBase: string; decimals: number; to: string; status: 'paid' | 'dropped'; hash?: string; reason?: string }
interface Port {
  prepare(p: PrepareParams, opts: { internal: true }): Promise<{ id: string }>
  confirm(id: string): Promise<{ hash: string }>
}
interface Acts { getLocal(hash: string): { status: string } | undefined; reconcile(): Promise<unknown> }

const MAX_ATTEMPTS = 5
const GIVE_UP_MS = 48 * 3_600_000

/**
 * Slint's send fee is a second transfer of the same asset, sent only AFTER the person's own send has confirmed (so a failed send never
 * costs a fee, and chains that track a sequence number cannot collide two transfers). The jobs are saved to disk: if the app is closed or
 * the wallet is locked when the first send confirms, the fee goes out the next time it is open and unlocked. The amount and destination
 * were shown in the review the person confirmed; nothing about them is decided here.
 */
export class FeeCollector {
  private jobs: FeeJob[] = []; private done: FeeRecord[] = []
  private timer: NodeJS.Timeout | null = null; private busy = false
  constructor(private dir: string, private send: Port, private activity: Acts, private ready: () => boolean, private now = () => Date.now()) {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (Array.isArray(j.jobs)) this.jobs = j.jobs; if (Array.isArray(j.done)) this.done = j.done } catch { /* first run */ }
  }
  private get file() { return path.join(this.dir, 'fee-queue.json') }
  private save() { fs.mkdirSync(this.dir, { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify({ jobs: this.jobs, done: this.done.slice(-300) }), { mode: 0o600 }); fs.renameSync(t, this.file) }
  add(j: FeeJobInput) { this.jobs.push({ ...j, attempts: 0 }); this.save() }
  pending() { return this.jobs.map(j => ({ ...j })) }
  history() { return this.done.map(d => ({ ...d })) }
  private finish(j: FeeJob, status: FeeRecord['status'], extra: { hash?: string; reason?: string }) {
    this.jobs = this.jobs.filter(x => x.id !== j.id)
    this.done.push({ id: j.id, at: this.now(), symbol: j.symbol, amountBase: j.amountBase, decimals: j.decimals, to: j.to, status, ...extra }); this.save()
  }

  /** One pass over the queue. Safe to call often; never runs two at once. */
  async tick(): Promise<void> {
    if (this.busy || !this.jobs.length || !this.ready()) return
    this.busy = true
    try {
      await this.activity.reconcile().catch(() => {})
      for (const j of [...this.jobs]) {
        const main = this.activity.getLocal(j.mainHash)
        if (!main || main.status === 'failed' || main.status === 'replaced') { this.finish(j, 'dropped', { reason: 'the original send did not go through' }); continue }
        if (main.status !== 'confirmed') { if (this.now() - j.createdAt > GIVE_UP_MS) this.finish(j, 'dropped', { reason: 'the original send never confirmed' }); continue }
        try {
          const r = await this.send.prepare({ accountId: j.accountId, assetId: j.assetId, to: j.to, amount: formatPlain(BigInt(j.amountBase), j.decimals) }, { internal: true })
          const out = await this.send.confirm(r.id); this.finish(j, 'paid', { hash: out.hash })
        } catch (e) {
          if ((e as Error).message === 'LOCKED') break // locked mid-pass: try again after the next unlock
          j.attempts++; j.lastError = (e as Error).message.slice(0, 200)
          if (j.attempts >= MAX_ATTEMPTS) this.finish(j, 'dropped', { reason: j.lastError }); else this.save()
        }
      }
    } finally { this.busy = false }
  }
  start(everyMs = 30_000) { this.stop(); this.timer = setInterval(() => void this.tick(), everyMs) }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }
}
