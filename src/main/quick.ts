import fs from 'node:fs'
import path from 'node:path'
import type { WalletService } from './service'

/**
 * Quick unlock: instead of typing your password, confirm with this computer. The password is kept encrypted by the operating system
 * (Windows DPAPI, macOS Keychain, Linux secret service) through Electron's safeStorage, and released only when you ask to unlock.
 * Where the system can check a fingerprint or face from an app (macOS Touch ID) that check happens first.
 *
 * Be clear about what this is: on Windows and Linux Slint cannot ask for Windows Hello or a fingerprint (that needs a native module),
 * so the protection is "someone logged in as you on this computer", which is weaker than your password. It is off by default,
 * switched on with your password, wiped by the panic shortcut, and never covers sending: sends still follow your spending limit.
 */
export interface QuickPorts {
  available(): boolean
  encrypt(s: string): Buffer
  decrypt(b: Buffer): string
  /** Resolves when the person passes the system biometric prompt, rejects if they do not; null when this platform cannot ask. */
  biometric: (() => Promise<void>) | null
}
export class QuickUnlock {
  constructor(private dir: string, private svc: WalletService, private ports: QuickPorts) {}
  private get file() { return path.join(this.dir, 'quick.bin') }
  status() { return { available: this.ports.available(), enabled: fs.existsSync(this.file), biometric: !!this.ports.biometric } }
  enable(password: string) {
    if (!this.ports.available()) throw new Error('This computer cannot protect a stored password (no system keychain), so quick unlock is off.')
    this.svc.verifyPassword(password)
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(this.file, this.ports.encrypt(password), { mode: 0o600 }); return this.status()
  }
  /** Removes the stored password. Also called by the panic shortcut and whenever the password changes. */
  revoke() { try { fs.rmSync(this.file, { force: true }) } catch { /* nothing stored */ } return this.status() }
  async unlock() {
    if (!fs.existsSync(this.file)) throw new Error('Quick unlock is not set up')
    if (this.ports.biometric) await this.ports.biometric().catch(() => { throw new Error('Could not confirm it is you') })
    let pw: string; try { pw = this.ports.decrypt(fs.readFileSync(this.file)) } catch { this.revoke(); throw new Error('Quick unlock stopped working (the system key changed). Type your password.') }
    try { return this.svc.unlock(pw) }
    catch (e) { if ((e as Error).message === 'Wrong password') this.revoke(); throw new Error((e as Error).message === 'Wrong password' ? 'Your password changed. Type it once and set up quick unlock again.' : (e as Error).message) }
  }
}
