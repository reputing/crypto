/**
 * Endpoint failover with health tracking. A request tries the healthiest endpoint first, moves on when one
 * fails or times out, puts failing endpoints on an exponential cool-down, and only gives up when every
 * endpoint has failed. One flaky public node therefore never blanks a balance.
 */
export interface EndpointHealth { fails: number; cooldownUntil: number; lastOk: number; latencyMs: number }
const now = () => Date.now()

export class EndpointPool {
  private health = new Map<string, EndpointHealth>()
  constructor(public urls: string[], private clock: () => number = now) { for (const u of urls) this.health.set(u, { fails: 0, cooldownUntil: 0, lastOk: 0, latencyMs: 0 }) }
  setUrls(urls: string[]) { this.urls = urls; for (const u of urls) if (!this.health.has(u)) this.health.set(u, { fails: 0, cooldownUntil: 0, lastOk: 0, latencyMs: 0 }) }
  snapshot() { return this.urls.map(u => ({ url: u, ...this.health.get(u)! })) }
  /** Healthy endpoints first (fewest recent failures, then fastest); endpoints in cool-down are tried last, not never. */
  private order(): string[] {
    const t = this.clock()
    return [...this.urls].sort((a, b) => {
      const ha = this.health.get(a)!, hb = this.health.get(b)!
      const ca = ha.cooldownUntil > t ? 1 : 0, cb = hb.cooldownUntil > t ? 1 : 0
      return ca - cb || ha.fails - hb.fails || (ha.latencyMs || 9e9) - (hb.latencyMs || 9e9)
    })
  }
  async run<T>(fn: (url: string, signal: AbortSignal) => Promise<T>, o: { timeoutMs?: number; deadlineMs?: number } = {}): Promise<T> {
    const timeout = o.timeoutMs ?? 9000, deadline = this.clock() + (o.deadlineMs ?? timeout * Math.min(this.urls.length, 3) + 1000)
    let last: unknown = new Error('No endpoint configured')
    for (const url of this.order()) {
      if (this.clock() > deadline) break
      const h = this.health.get(url)!, t0 = this.clock(), ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeout)
      try {
        const v = await fn(url, ac.signal)
        h.fails = 0; h.cooldownUntil = 0; h.lastOk = this.clock(); h.latencyMs = Math.max(1, this.clock() - t0)
        return v
      } catch (e) {
        last = ac.signal.aborted ? new Error(`timeout after ${timeout}ms`) : e
        // A 4xx usually means the request itself is wrong (stop, another endpoint would say the same). But 401, 403, 408 and 429 are
        // the ENDPOINT refusing us (key required, method blocked, rate limit): try the next one. This was the "Solana does not work"
        // bug: publicnode answers 403 to getTokenAccountsByOwner, and that single 403 used to end the whole call.
        const status = (e as { status?: number }).status
        const requestFault = !!status && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status)
        if (requestFault) throw e
        h.fails++; h.cooldownUntil = this.clock() + Math.min(60_000, 1000 * 2 ** Math.min(h.fails, 6))
      } finally { clearTimeout(timer) }
    }
    throw last instanceof Error ? last : new Error(String(last))
  }
}

/** Keyless public APIs with strict rate limits are paced so we never trigger their 429s ourselves. */
const SPACING: Record<string, number> = { 'toncenter.com': 1150, 'testnet.toncenter.com': 1150, 'tonapi.io': 1150, 'testnet.tonapi.io': 1150, 'api.gopluslabs.io': 1300, 'api.rugcheck.xyz': 1100 }
const lastAt = new Map<string, number>(); const lanes = new Map<string, Promise<void>>()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function pace(url: string) {
  const host = new URL(url).host; const gap = SPACING[host]; if (!gap) return
  const prev = lanes.get(host) ?? Promise.resolve()
  const mine = prev.then(async () => { const wait = (lastAt.get(host) ?? 0) + gap - Date.now(); if (wait > 0) await sleep(wait); lastAt.set(host, Date.now()) })
  lanes.set(host, mine.catch(() => {})); await mine
}
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg) } }
export async function getJson(url: string, signal?: AbortSignal, init?: RequestInit): Promise<any> {
  await pace(url)
  let r = await fetch(url, { ...init, signal, headers: { accept: 'application/json', ...(init?.headers as object) } })
  if (r.status === 429) { await sleep(1500); await pace(url); r = await fetch(url, { ...init, signal, headers: { accept: 'application/json', ...(init?.headers as object) } }) }
  // Keep the start of the body: providers say WHY in it ("cannot apply external message to current state"), and without it every failure reads as a bare status.
  if (!r.ok) { const body = (await r.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160); throw new HttpError(r.status, `HTTP ${r.status} from ${new URL(url).host}${body ? `: ${body}` : ''}`) }
  return r.json()
}
export async function postJson(url: string, body: unknown, signal?: AbortSignal): Promise<any> {
  return getJson(url, signal, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
export async function postText(url: string, text: string, signal?: AbortSignal): Promise<string> {
  const r = await fetch(url, { method: 'POST', body: text, signal })
  const t = await r.text(); if (!r.ok) throw new HttpError(r.status, t.slice(0, 200) || `HTTP ${r.status}`); return t
}

/** Registry of pools by network key; custom endpoints (Settings) replace the defaults for that network. */
export class Pools {
  private pools = new Map<string, EndpointPool>()
  constructor(private defaults: Record<string, string[]>, private custom: () => Record<string, string> = () => ({})) {}
  get(key: string): EndpointPool {
    const c = this.custom()[key]; const urls = c ? [c, ...this.defaults[key].filter(u => u !== c)] : this.defaults[key]
    let p = this.pools.get(key); if (!p) { p = new EndpointPool(urls); this.pools.set(key, p) } else if (p.urls.join() !== urls.join()) p.setUrls(urls)
    return p
  }
  health() { return Object.fromEntries([...this.pools].map(([k, p]) => [k, p.snapshot()])) }
}
