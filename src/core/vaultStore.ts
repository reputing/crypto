import fs from 'node:fs'
import path from 'node:path'
import { decryptVault, encryptVault, VaultError, type VaultFile } from './vault'

/** Atomic file persistence: write tmp, fsync, keep previous as .bak, rename. */
export class VaultStore {
  constructor(private dir: string, private kdf?: { N: number; r: number; p: number }) {}
  private get file() { return path.join(this.dir, 'vault.json') }
  private get bak() { return path.join(this.dir, 'vault.json.bak') }
  private get tmp() { return path.join(this.dir, 'vault.json.tmp') }

  exists() { return fs.existsSync(this.file) || fs.existsSync(this.bak) }

  /** Reads the vault; falls back to the backup only if the main file is unreadable/malformed. Never initializes an empty vault. */
  read(): VaultFile {
    for (const f of [this.file, this.bak]) {
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'))
        if (j && j.v && j.ct) return j as VaultFile
      } catch { /* try next */ }
    }
    throw new VaultError('MALFORMED', 'Vault file is missing or damaged. Restore from your recovery phrase into a new vault.')
  }

  write(payload: unknown, password: string) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const enc = encryptVault(payload, password, this.kdf)
    const fd = fs.openSync(this.tmp, 'w', 0o600)
    try { fs.writeFileSync(fd, JSON.stringify(enc)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    // Verify what we are about to commit decrypts, so a bad write can never replace a good vault.
    decryptVault(JSON.parse(fs.readFileSync(this.tmp, 'utf8')), password)
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.bak)
    fs.renameSync(this.tmp, this.file)
  }

  unlock<T>(password: string): T { return decryptVault<T>(this.read(), password) }
}
