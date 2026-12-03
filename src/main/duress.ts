import fs from 'node:fs'
import path from 'node:path'
import { WalletService } from './service'
import { newMnemonic } from '../core/wallet'

/**
 * Duress wallet. A second password that opens a different, separate wallet instead of your real one: if someone forces you to
 * unlock, you give them that password. The decoy has its OWN storage folder (vault, caches, history, watchlist), so nothing from
 * the real wallet can show in it, and it opens in a fresh start of the app so no real data is left in memory.
 *
 * Honest limits: this protects against being made to type a password. It does not hide that the feature exists from someone who
 * can read your disk, because the decoy lives in its own folder next to the real one, and a restart is visible on screen.
 */
export class DuressService {
  /** `realDir`: the real profile's data folder. `kdf` is for tests. */
  constructor(private real: WalletService, private realDir: string, private kdf?: { N: number; r: number; p: number }, private inDecoy = false) {}
  /** The decoy profile is a sibling folder; the app restarts into it when the duress password is typed. */
  static decoyDir(realDir: string) { return `${realDir}-d` }
  private get dir() { return DuressService.decoyDir(this.realDir) }
  private vault() { return new WalletService(path.join(this.dir, 'vault'), this.kdf) }
  enabled() { return !this.inDecoy && fs.existsSync(path.join(this.dir, 'vault', 'vault.json')) }
  get() { this.real.accounts(); return { enabled: this.enabled() } }

  enable(realPw: string, duressPw: string) {
    if (this.inDecoy) throw new Error('Not available here')
    this.real.accounts(); this.real.verifyPassword(realPw)
    if (typeof duressPw !== 'string' || duressPw.length < 10) throw new Error('The duress password must be at least 10 characters')
    if (duressPw === realPw || duressPw.normalize('NFKC') === realPw.normalize('NFKC')) throw new Error('The duress password must be different from your real one')
    if (this.enabled()) throw new Error('A duress wallet already exists. Turn it off first to make a new one.')
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const v = this.vault(); v.finishImport(newMnemonic(12), '', duressPw, 'Main vault'); v.lock()
    return this.get()
  }
  disable(realPw: string) {
    if (this.inDecoy) throw new Error('Not available here')
    this.real.accounts(); this.real.verifyPassword(realPw)
    if (this.dir === this.realDir || !this.dir.endsWith('-d')) throw new Error('Unexpected folder') // never remove anything but the decoy
    fs.rmSync(this.dir, { recursive: true, force: true })
    return this.get()
  }
  /** True when `pw` opens the decoy. Opens and closes a throw-away instance: nothing stays unlocked. */
  opens(pw: string): boolean {
    if (!this.enabled()) return false
    try { const v = this.vault(); v.unlock(pw); v.lock(); return true } catch { return false }
  }
}
