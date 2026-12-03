import fs from 'node:fs'
import path from 'node:path'
import type { Env } from '../shared/types'
import { fmtUnits } from '../shared/format'
import { NET_BY_KEY } from '../core/networks'
import type { PortfolioService } from './portfolio'
import type { ActivityService } from './activity'
import type { RiskService } from './risk'
import type { RiskRating } from '../core/providers/risk'

const trim = (x: string) => x.includes('.') ? x.replace(/0+$/, '').replace(/\.$/, '') : x
export interface IncomingEvent { risk?: RiskRating; assetId: string; network: string; networkLabel: string; symbol: string; name: string; amount: string; unverified: boolean; title: string; body: string }

/**
 * Watches balances while the wallet is open and reports money that arrives, on every network:
 * a balance that goes UP is an incoming deposit, whether or not an indexer lists it. The first reading is a
 * baseline (no notification). Stale or unavailable reads never trigger anything.
 */
export class NotifyService {
  private last: Record<string, string> = {}
  private timer: NodeJS.Timeout | null = null
  private running = false
  onIncoming: (e: IncomingEvent) => void = () => {}
  constructor(private dir: string, private portfolio: PortfolioService, private activity: ActivityService, private risk: RiskService | null = null, private everyMs = 45_000, private now = () => Date.now()) {
    try { this.last = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { this.last = {} }
  }
  private get file() { return path.join(this.dir, 'notify-state.json') }
  private save() { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.last), { mode: 0o600 }) } catch { /* ignore */ } }
  start() { this.stop(); void this.tick(); this.timer = setInterval(() => void this.tick(), this.everyMs) }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }

  async tick(envs: Env[] = ['mainnet', 'testnet']) {
    if (this.running) return; this.running = true
    try {
      for (const env of envs) {
        await this.portfolio.refresh(env)
        this.compare(env)
      }
      this.save()
    } catch { /* provider trouble: try again next tick */ } finally { this.running = false }
  }

  /** Exposed for tests: compare the current (non-stale) balances with the previous reading. */
  compare(env: Env) {
    const view = this.portfolio.assemble(env, 'USD')
    // Each network gets its own baseline the first time it loads successfully (so a network that was down at startup
    // does not report its whole existing balance as "received" later). After that, anything that grows or appears is a deposit.
    const baselineNets = new Set<string>()
    for (const [key, n] of Object.entries(view.nets)) if (n.status === 'ok' && this.last[`__net:${key}`] === undefined) { baselineNets.add(key); this.last[`__net:${key}`] = '1' }
    for (const a of view.assets) {
      if (a.balanceBase === null || a.stale || view.nets[a.network]?.status !== 'ok') continue
      const key = `${a.id}`; const prev = this.last[key]; this.last[key] = a.balanceBase
      if (baselineNets.has(a.network)) continue
      const delta = BigInt(a.balanceBase) - BigInt(prev ?? '0')
      if (delta <= 0n) continue
      const net = NET_BY_KEY[a.network]; const unverified = !a.listed
      const amount = `${trim(fmtUnits(delta, a.decimals, Math.min(a.decimals, 8)))} ${a.symbol}`
      // networks with no transaction indexer: keep a record so the deposit shows up in Activity
      if (net.family === 'evm' && !net.indexer && (a.native || (a.source !== 'registry' && a.source !== 'custom'))) {
        this.activity.addDetected({ id: `${a.id}:${this.now()}`, network: a.network, accountId: a.accountIds[0], symbol: a.symbol, amountBase: delta.toString(), decimals: a.decimals, dp: Math.min(a.dp, 8), at: this.now(), source: 'balance' })
      }
      const base = { assetId: a.id, network: a.network, networkLabel: net.label, symbol: a.symbol, name: a.name, amount, unverified, title: `Received ${amount}` }
      const plain = `${net.label}${unverified ? ' · unverified token (not checked by Slint)' : ''}`
      if (unverified && a.contract && this.risk?.enabled()) {
        // optional, informational: what the public security data says about this token
        void this.risk.rateOne(a.network, a.contract).then(r => { const word = r ? { high: 'HIGH risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Risk unknown' }[r.level] : ''; this.onIncoming({ ...base, risk: r ?? undefined, body: `${net.label} · unverified token${r ? ` · chain rating: ${word}${r.reasons[0] ? ` (${r.reasons[0]})` : ''}` : ''}` }) }).catch(() => this.onIncoming({ ...base, body: plain }))
      } else this.onIncoming({ ...base, body: plain })
    }
  }
}
