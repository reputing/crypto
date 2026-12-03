import fs from 'node:fs'
import path from 'node:path'

export type UpdatePhase = 'unavailable' | 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error'
export interface UpdateState { phase: UpdatePhase; current: string; version?: string; progress?: number; message?: string; auto: boolean }
/** The slice of electron-updater's autoUpdater we use, so tests can fake it. */
export interface UpdaterPort {
  checkForUpdates(): Promise<unknown>; downloadUpdate(): Promise<unknown>; quitAndInstall(silent?: boolean, forceRun?: boolean): void
  on(ev: 'update-available' | 'update-not-available' | 'update-downloaded' | 'download-progress' | 'error', cb: (a: any) => void): unknown
}

/**
 * Update flow with the user in control: check, then download only on request, then install only on request.
 * Nothing is downloaded or installed in the background. Updates come from the project's GitHub releases over HTTPS and are
 * checked against the SHA-512 in the release's latest.yml. They are not code-signed yet (see docs/RELEASES.md).
 */
export class UpdaterService {
  private st: UpdateState
  private auto = true
  constructor(private dir: string, current: string, private port: UpdaterPort | null, private emit: (s: UpdateState) => void = () => {}, unavailableReason = 'Updates are only available in the installed app') {
    try { this.auto = JSON.parse(fs.readFileSync(path.join(dir, 'updater.json'), 'utf8')).auto !== false } catch { /* default on */ }
    this.st = { phase: port ? 'idle' : 'unavailable', current, auto: this.auto, message: port ? undefined : unavailableReason }
    if (port) {
      port.on('update-available', i => this.set({ phase: 'available', version: String(i?.version ?? ''), message: undefined }))
      port.on('update-not-available', () => this.set({ phase: 'none', message: undefined }))
      port.on('download-progress', p => this.set({ phase: 'downloading', progress: Math.round(Number(p?.percent ?? 0)) }))
      port.on('update-downloaded', i => this.set({ phase: 'ready', version: String(i?.version ?? this.st.version ?? ''), progress: 100 }))
      port.on('error', e => this.set({ phase: 'error', message: String(e?.message ?? e).split('\n')[0].slice(0, 160) }))
    }
  }
  private set(p: Partial<UpdateState>) { this.st = { ...this.st, ...p, auto: this.auto }; this.emit({ ...this.st }) }
  get(): UpdateState { return { ...this.st, auto: this.auto } }
  setAuto(v: boolean) { this.auto = v; try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, 'updater.json'), JSON.stringify({ auto: v }), { mode: 0o600 }) } catch { /* ignore */ } this.set({}); return this.get() }
  async check() {
    if (!this.port) return this.get()
    if (this.st.phase === 'checking' || this.st.phase === 'downloading') return this.get()
    this.set({ phase: 'checking', message: undefined })
    try { await this.port.checkForUpdates() } catch (e) { this.set({ phase: 'error', message: String((e as Error).message).split('\n')[0].slice(0, 160) }) }
    return this.get()
  }
  async download() {
    if (!this.port || this.st.phase !== 'available') throw new Error('There is no update to download')
    this.set({ phase: 'downloading', progress: 0 })
    try { await this.port.downloadUpdate() } catch (e) { this.set({ phase: 'error', message: String((e as Error).message).split('\n')[0].slice(0, 160) }) }
    return this.get()
  }
  install() { if (!this.port || this.st.phase !== 'ready') throw new Error('The update is not downloaded yet'); this.port.quitAndInstall(false, true) }
  /** Called once after startup when automatic checking is on: only looks for an update, never downloads. */
  startupCheck(delayMs = 20_000) { if (this.port && this.auto) setTimeout(() => void this.check(), delayMs).unref?.() }
}
