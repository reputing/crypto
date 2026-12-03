import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_PANIC_KEY = 'CommandOrControl+Alt+L'
/** An Electron accelerator: at least one modifier plus one key, nothing exotic. Stops a typo from registering e.g. plain "A" system-wide. */
export const validAccelerator = (a: string) => /^((CommandOrControl|CmdOrCtrl|Control|Ctrl|Alt|Option|Shift|Super)\+){1,3}([A-Z0-9]|F([1-9]|1[0-2])|Space|Esc)$/i.test(a) && !/^(Shift\+)?[A-Z0-9]$/i.test(a)

export interface PanicPorts {
  lock(): void                       // lock the wallet (zeroes the seed, drops reviews)
  clearClipboard(): void             // wipe anything copied (an address, a seed phrase pasted somewhere)
  hide(): void                       // get the window off screen
  register(accelerator: string, cb: () => void): boolean
  unregister(accelerator: string): void
}

/**
 * Panic lock: one hotkey that locks the wallet, clears the clipboard and hides the window, even when Slint is in the
 * background. The key lives in a plain state file (it is not a secret) so it works before the vault is unlocked.
 * Every step runs regardless of whether an earlier one threw.
 */
export class PanicService {
  private key: string | null = null
  constructor(private dir: string, private ports: PanicPorts) {}
  private get file() { return path.join(this.dir, 'panic.json') }
  get accelerator() { return this.key }
  private stored(): string { try { const a = JSON.parse(fs.readFileSync(this.file, 'utf8')).key; return typeof a === 'string' && validAccelerator(a) ? a : DEFAULT_PANIC_KEY } catch { return DEFAULT_PANIC_KEY } }
  trigger() { for (const f of [() => this.ports.lock(), () => this.ports.clearClipboard(), () => this.ports.hide()]) { try { f() } catch { /* the other steps still run */ } } }
  /** Registers the saved key. Returns false if the OS refused it (another app owns it). */
  start(): boolean { return this.apply(this.stored()) }
  private apply(acc: string): boolean {
    if (this.key) this.ports.unregister(this.key)
    const ok = this.ports.register(acc, () => this.trigger()); this.key = ok ? acc : null; return ok
  }
  setKey(acc: string): boolean {
    if (!validAccelerator(acc)) throw new Error('Use a modifier plus a letter, number or F-key, for example Ctrl+Alt+L')
    const prev = this.key
    if (!this.apply(acc)) { if (prev) this.apply(prev); throw new Error('Another app already uses that shortcut. Pick a different one.') }
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ key: acc }), { mode: 0o600 }); return true
  }
  stop() { if (this.key) this.ports.unregister(this.key); this.key = null }
}
