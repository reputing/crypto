import fs from 'node:fs'
import path from 'node:path'
import { NET_BY_KEY } from '../core/networks'
import { rateToken, type RiskRating } from '../core/providers/risk'

/** Optional token risk check. Off by default; informational only. Results are cached so each token is looked up once a day. */
export class RiskService {
  private cache: Record<string, RiskRating> = {}
  private settings = { riskScan: false }
  constructor(private dir: string, private rate: typeof rateToken = rateToken, private now = () => Date.now()) {
    try { this.cache = JSON.parse(fs.readFileSync(path.join(dir, 'risk-cache.json'), 'utf8')) } catch { /* none */ }
    try { this.settings = { ...this.settings, ...JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) } } catch { /* defaults */ }
  }
  get(): { riskScan: boolean } { return { ...this.settings } }
  set(s: { riskScan?: boolean }) { if (typeof s.riskScan === 'boolean') this.settings.riskScan = s.riskScan; fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, 'settings.json'), JSON.stringify(this.settings), { mode: 0o600 }); return this.get() }
  enabled() { return this.settings.riskScan }
  private save() { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, 'risk-cache.json'), JSON.stringify(this.cache), { mode: 0o600 }) } catch { /* ignore */ } }
  async rateOne(net: string, address: string): Promise<RiskRating | null> {
    if (!this.settings.riskScan) return null
    const n = NET_BY_KEY[net]; if (!n) return null
    const key = `${net}:${address.toLowerCase()}`; const hit = this.cache[key]
    const ttl = hit?.level === 'unknown' ? 3_600_000 : 86_400_000
    if (hit && this.now() - hit.checkedAt < ttl) return hit
    const r = await this.rate(n, address, this.now()); this.cache[key] = r; this.save(); return r
  }
  async rateMany(items: { net: string; address: string }[]): Promise<Record<string, RiskRating> | null> {
    if (!this.settings.riskScan) return null
    const out: Record<string, RiskRating> = {}
    for (const it of items.slice(0, 40)) { const r = await this.rateOne(it.net, it.address); if (r) out[`${it.net}:${it.address.toLowerCase()}`] = r }
    return out
  }
}
