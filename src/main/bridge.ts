import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import type { DappService } from './dapp'
import { RpcError } from './dapp'

/**
 * Loopback bridge between the Slint browser extension and the desktop app.
 *  - binds 127.0.0.1 only
 *  - the browser must present an extension Origin (a web page's Origin is its own site, so it is refused)
 *  - the extension must present the pairing token (stored here only as a SHA-256 hash)
 *  - no keys ever cross this channel: it carries JSON-RPC requests and results
 */
const DEFAULT_PORT = 17673
const sha = (s: string) => createHash('sha256').update(s).digest()

export class Bridge {
  private wss: WebSocketServer | null = null
  private client: WebSocket | null = null
  port = 0
  private fails: number[] = []
  onStatus: () => void = () => {}
  constructor(private dir: string, private dapp: DappService, private tryPort = DEFAULT_PORT) {
    dapp.onEvent = e => this.push({ t: 'evt', ...e })
  }
  private get file() { return path.join(this.dir, 'bridge.json') }
  private readHash(): string | null { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')).tokenSha256 } catch { return null } }

  /** New pairing: invalidates the previous token and drops the current extension connection. Returns the one-time code. */
  createPairing(): string {
    const token = randomBytes(32).toString('base64url')
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ tokenSha256: sha(token).toString('hex'), createdAt: Date.now() }), { mode: 0o600 })
    this.client?.close(4401, 'pairing reset'); this.client = null; this.onStatus()
    return `slint1.${this.port}.${token}`
  }
  resetPairing() { try { fs.rmSync(this.file) } catch { /* none */ } this.client?.close(4401, 'pairing reset'); this.client = null; this.onStatus() }
  status() { return { listening: !!this.wss, port: this.port, paired: !!this.readHash(), connected: !!this.client } }

  async start(): Promise<void> {
    for (let p = this.tryPort; p < this.tryPort + 10; p++) {
      try { await this.listen(p); this.port = p; return } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e }
    }
    throw new Error('No free port for the extension bridge')
  }
  private listen(port: number) {
    return new Promise<void>((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: 512 * 1024, verifyClient: (info, cb) => {
        const o = info.origin ?? ''
        if (/^(chrome|moz|edge)-extension:\/\//.test(o)) cb(true); else cb(false, 403, 'Forbidden origin')
      } })
      wss.once('error', reject)
      wss.once('listening', () => { wss.removeListener('error', reject); this.wss = wss; wss.on('connection', ws => this.onConn(ws)); resolve() })
    })
  }
  stop() { this.client?.close(); this.wss?.close(); this.wss = null }

  private onConn(ws: WebSocket) {
    let authed = false
    const timer = setTimeout(() => { if (!authed) ws.close(4401, 'auth timeout') }, 5000)
    ws.on('message', async raw => {
      let m: any; try { m = JSON.parse(raw.toString()) } catch { return ws.close(4400, 'bad frame') }
      if (!authed) {
        const now = Date.now(); this.fails = this.fails.filter(t => now - t < 60_000)
        if (this.fails.length >= 5) return ws.close(4429, 'too many attempts')
        const want = this.readHash()
        const ok = m?.t === 'hello' && typeof m.token === 'string' && want && (() => { const a = sha(m.token), b = Buffer.from(want, 'hex'); return a.length === b.length && timingSafeEqual(a, b) })()
        if (!ok) { this.fails.push(now); return ws.close(4401, 'unauthorized') }
        authed = true; clearTimeout(timer); this.client?.close(4000, 'replaced'); this.client = ws; ws.send(JSON.stringify({ t: 'ready', app: 'slint' })); this.onStatus(); return
      }
      if (m?.t === 'ping') return ws.send(JSON.stringify({ t: 'pong' }))
      if (m?.t !== 'req' || typeof m.id !== 'string' || typeof m.method !== 'string') return
      try { ws.send(JSON.stringify({ t: 'res', id: m.id, result: (await this.dapp.request(m.origin, m.method, m.params)) ?? null })) }
      catch (e) { const err = e instanceof RpcError ? e : new RpcError(-32603, (e as Error).message); ws.send(JSON.stringify({ t: 'res', id: m.id, error: { code: err.code, message: err.message } })) }
    })
    ws.on('close', () => { clearTimeout(timer); if (this.client === ws) { this.client = null; this.onStatus() } })
  }
  private push(o: unknown) { try { this.client?.send(JSON.stringify(o)) } catch { /* gone */ } }
}
