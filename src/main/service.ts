import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { VaultStore } from '../core/vaultStore'
import { VaultError } from '../core/vault'
import { deriveAccount, isValidMnemonic, newMnemonic, normalizeMnemonic, seedFrom, type ChainFamily, type Network } from '../core/wallet'

export interface AccountMeta {
  id: string; name: string; family: ChainFamily; network: Network
  kind: 'hd' | 'watch'; index: number; address: string; path?: string
}
interface VaultPayload { schema: 1; vaultId: string; vaultName: string; mnemonic: string; passphrase: string; accounts: AccountMeta[] }

const MIN_PW = 10

/** Privileged wallet service. Secrets never leave this module except the one-time phrase shown on create/reveal. */
export class WalletService {
  private store: VaultStore
  private session: { payload: VaultPayload; password: string; seed: Uint8Array } | null = null
  private pending: { mnemonic: string; passphrase: string } | null = null
  private idleMs = 5 * 60_000
  private timer: NodeJS.Timeout | null = null
  onLock: () => void = () => {}

  constructor(private dir: string, kdf?: { N: number; r: number; p: number }) { this.store = new VaultStore(dir, kdf) }

  status() {
    return { hasVault: this.store.exists(), unlocked: !!this.session, vaultName: this.vaultLabel() }
  }
  private vaultLabel() {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'vault.meta.json'), 'utf8')).name as string } catch { return 'Main vault' }
  }

  /** Every privileged call goes through this: checks session state in the privileged process. */
  private need() {
    if (!this.session) throw new Error('LOCKED')
    this.touch()
    return this.session
  }
  private touch() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.lock(), this.idleMs)
  }
  setIdleMinutes(m: number) { if (!(m >= 1 && m <= 1440)) throw new Error('Invalid timeout'); this.idleMs = m * 60_000; if (this.session) this.touch() }

  lock() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.session) { this.session.seed.fill(0); this.session = null; this.onLock() }
  }

  // ---- onboarding
  beginCreate(words: 12 | 24 = 12) {
    this.pending = { mnemonic: newMnemonic(words), passphrase: '' }
    return { mnemonic: this.pending.mnemonic }
  }
  /** Confirm backup by re-entering words at given positions, then write the vault. */
  finishCreate(password: string, confirm: Record<number, string>, vaultName = 'Main vault') {
    if (!this.pending) throw new Error('No wallet creation in progress')
    this.checkPw(password)
    const words = this.pending.mnemonic.split(' ')
    for (const [i, w] of Object.entries(confirm)) if (words[+i] !== w.trim().toLowerCase()) throw new Error('Backup confirmation does not match')
    if (Object.keys(confirm).length < 3) throw new Error('Confirm at least three words')
    const { mnemonic, passphrase } = this.pending
    this.pending = null
    return this.initVault(mnemonic, passphrase, password, vaultName)
  }
  previewImport(mnemonic: string, passphrase = '') {
    if (!isValidMnemonic(mnemonic)) throw new Error('Invalid recovery phrase (check spelling and word count)')
    const seed = seedFrom(mnemonic, passphrase)
    const out = (['bitcoin', 'evm', 'solana'] as ChainFamily[]).map(f => deriveAccount(seed, f, 'mainnet', 0))
    seed.fill(0)
    return out
  }
  finishImport(mnemonic: string, passphrase: string, password: string, vaultName = 'Main vault') {
    this.checkPw(password)
    if (!isValidMnemonic(mnemonic)) throw new Error('Invalid recovery phrase')
    return this.initVault(normalizeMnemonic(mnemonic), passphrase, password, vaultName)
  }
  private checkPw(pw: string) { if (typeof pw !== 'string' || pw.length < MIN_PW) throw new Error(`Password must be at least ${MIN_PW} characters`) }

  private initVault(mnemonic: string, passphrase: string, password: string, name: string) {
    // Never overwrite an existing vault: move it aside so it can still be recovered.
    if (this.store.exists()) {
      const stamp = Date.now()
      for (const f of ['vault.json', 'vault.json.bak', 'vault.meta.json']) {
        const p = path.join(this.dir, f)
        if (fs.existsSync(p)) fs.renameSync(p, `${p}.replaced-${stamp}`)
      }
    }
    const seed = seedFrom(mnemonic, passphrase)
    const accounts: AccountMeta[] = (['bitcoin', 'evm', 'solana'] as ChainFamily[]).flatMap(f =>
      (['mainnet', 'testnet'] as Network[]).map(n => this.mkAccount(seed, f, n, 0, `${label(f)} ${n === 'mainnet' ? '' : 'Testnet '}1`.replace('  ', ' ')))
    )
    const payload: VaultPayload = { schema: 1, vaultId: randomUUID(), vaultName: name, mnemonic, passphrase, accounts }
    this.store.write(payload, password)
    fs.writeFileSync(path.join(this.dir, 'vault.meta.json'), JSON.stringify({ name }), { mode: 0o600 })
    this.session = { payload, password, seed }
    this.touch()
    return this.accounts()
  }
  private mkAccount(seed: Uint8Array, family: ChainFamily, network: Network, index: number, name: string): AccountMeta {
    const d = deriveAccount(seed, family, network, index)
    return { id: randomUUID(), name, family, network, kind: 'hd', index, address: d.address, path: d.path }
  }

  // ---- session
  unlock(password: string) {
    try {
      const payload = this.store.unlock<VaultPayload>(password)
      this.session = { payload, password, seed: seedFrom(payload.mnemonic, payload.passphrase) }
      this.touch()
      return this.accounts()
    } catch (e) {
      if (e instanceof VaultError) throw new Error(e.code === 'MALFORMED' ? e.message : 'Wrong password')
      throw e
    }
  }
  accounts(): AccountMeta[] { return this.need().payload.accounts.map(a => ({ ...a })) }
  private save() { const s = this.need(); this.store.write(s.payload, s.password) }

  addAccount(family: ChainFamily, network: Network, name?: string) {
    const s = this.need()
    const idx = s.payload.accounts.filter(a => a.kind === 'hd' && a.family === family && a.network === network).length
    s.payload.accounts.push(this.mkAccount(s.seed, family, network, idx, name?.slice(0, 40) || `${label(family)} ${network === 'mainnet' ? '' : 'Testnet '}${idx + 1}`.replace('  ', ' ')))
    this.save(); return this.accounts()
  }
  rename(id: string, name: string) {
    const a = this.need().payload.accounts.find(x => x.id === id); if (!a) throw new Error('Unknown account')
    a.name = String(name).slice(0, 40); this.save(); return this.accounts()
  }
  reorder(ids: string[]) {
    const s = this.need(); const m = new Map(s.payload.accounts.map(a => [a.id, a]))
    if (ids.length !== m.size || ids.some(i => !m.has(i))) throw new Error('Invalid order')
    s.payload.accounts = ids.map(i => m.get(i)!); this.save(); return this.accounts()
  }
  addWatch(family: ChainFamily, network: Network, address: string, name: string) {
    const s = this.need()
    s.payload.accounts.push({ id: randomUUID(), name: name.slice(0, 40) || 'Watch-only', family, network, kind: 'watch', index: -1, address })
    this.save(); return this.accounts()
  }
  /** Fresh authentication required: password re-verified against the vault file. */
  reveal(password: string) {
    const s = this.need()
    const p = this.store.unlock<VaultPayload>(password) // throws on wrong password
    void s
    return { mnemonic: p.mnemonic, passphraseUsed: p.passphrase.length > 0 }
  }
  changePassword(oldPw: string, newPw: string) {
    this.checkPw(newPw)
    const s = this.need()
    this.store.unlock(oldPw)
    this.store.write(s.payload, newPw)
    s.password = newPw
  }
  /** Used by tests / signing layer. Not exposed over IPC. */
  _seed() { return this.need().seed }
  _account(id: string) { const a = this.need().payload.accounts.find(x => x.id === id); if (!a) throw new Error('Unknown account'); return a }
}
const label = (f: ChainFamily) => (f === 'bitcoin' ? 'Bitcoin' : f === 'evm' ? 'Ethereum' : 'Solana')
