import { parsePrivateKey, type KeyHint } from '../core/keys'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { mnemonicValidate, mnemonicToPrivateKey } from '@ton/crypto'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { base58 } from '@scure/base'
import * as btc from '@scure/btc-signer'
import { ed25519 } from '@noble/curves/ed25519.js'
import { VaultStore } from '../core/vaultStore'
import { VaultError } from '../core/vault'
import { deriveAccount, derivePrivateKey, isValidMnemonic, newMnemonic, normalizeMnemonic, seedFrom, tonAddress, tonKeyPair, utxoKey, utxoNetwork, type ChainFamily, type Network, type TonVariant } from '../core/wallet'
import { NET_BY_KEY } from '../core/networks'
import { DEFAULT_SECURITY, type HeldSend, type SecuritySettings, type SubPlan } from '../shared/types'

export interface AccountMeta {
  id: string; name: string; family: ChainFamily; network: Network
  kind: 'hd' | 'watch' | 'imported'; index: number; address: string; path?: string
  variant?: TonVariant; importId?: string
  /** Which extra wallet (own recovery phrase) this account belongs to. Absent = the main wallet. */
  walletId?: string
}
export interface ExtraWallet { id: string; name: string; mnemonic: string; passphrase: string }
export interface ImportedSecret { id: string; family: ChainFamily; seedHex: string; label: string }
export interface Profile { name: string; avatar: { kind: 'preset'; id: string } | { kind: 'image'; dataUrl: string } }
export interface Contact { id: string; name: string; family: ChainFamily; network: Network; address: string; note?: string }
export interface CustomToken { net: string; address: string; symbol: string; name: string; decimals: number }
interface VaultPayload {
  schema: 2; vaultId: string; vaultName: string; mnemonic: string; passphrase: string
  accounts: AccountMeta[]; imports: ImportedSecret[]; profile: Profile; contacts: Contact[]; customTokens: CustomToken[]; rpc: Record<string, string>
  security?: SecuritySettings; held?: HeldSend[]; subs?: SubPlan[]; wallets?: ExtraWallet[]
}

const MIN_PW = 10
export const ALL_FAMILIES: ChainFamily[] = ['bitcoin', 'litecoin', 'evm', 'solana', 'ton']
export const FAMILY_NAME: Record<ChainFamily, string> = { bitcoin: 'Bitcoin', litecoin: 'Litecoin', evm: 'Ethereum', solana: 'Solana', ton: 'TON' }
const acctName = (f: ChainFamily, n: Network, i: number) => `${FAMILY_NAME[f]}${n === 'testnet' ? ' Testnet' : ''} ${i + 1}`

/** Privileged wallet service. Secrets never leave this module except the one-time phrase / explicitly revealed keys. */
export class WalletService {
  private store: VaultStore
  private session: { payload: VaultPayload; password: string; seed: Uint8Array; seeds: Map<string, Uint8Array> } | null = null
  private pending: { mnemonic: string; passphrase: string } | null = null
  private pendingWallet: string | null = null
  private idleMs = 5 * 60_000
  private timer: NodeJS.Timeout | null = null
  onLock: () => void = () => {}
  onUnlock: () => void = () => {}

  constructor(private dir: string, kdf?: { N: number; r: number; p: number }) { this.store = new VaultStore(dir, kdf) }

  status() { return { hasVault: this.store.exists(), unlocked: !!this.session, vaultName: this.vaultLabel() } }
  private vaultLabel() { try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'vault.meta.json'), 'utf8')).name as string } catch { return 'Main vault' } }
  /** Every privileged call goes through this: checks session state in the privileged process. */
  private need() { if (!this.session) throw new Error('LOCKED'); this.touch(); return this.session }
  private touch() { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => this.lock(), this.idleMs) }
  setIdleMinutes(m: number) { if (!(m >= 1 && m <= 1440)) throw new Error('Invalid timeout'); this.idleMs = m * 60_000; if (this.session) this.touch() }
  lock() {
    if (this.timer) clearTimeout(this.timer); this.timer = null
    if (this.session) { this.session.seed.fill(0); for (const k of this.session.seeds.values()) k.fill(0); this.session = null; this.pendingWallet = null; this.onLock() }
  }

  // ---- onboarding
  beginCreate(words: 12 | 24 = 12) { this.pending = { mnemonic: newMnemonic(words), passphrase: '' }; return { mnemonic: this.pending.mnemonic } }
  finishCreate(password: string, confirm: Record<number, string>, vaultName = 'Main vault') {
    if (!this.pending) throw new Error('No wallet creation in progress')
    this.checkPw(password)
    const words = this.pending.mnemonic.split(' ')
    for (const [i, w] of Object.entries(confirm)) if (words[+i] !== w.trim().toLowerCase()) throw new Error('Backup confirmation does not match')
    if (Object.keys(confirm).length < 3) throw new Error('Confirm at least three words')
    const { mnemonic, passphrase } = this.pending; this.pending = null
    return this.initVault(mnemonic, passphrase, password, vaultName)
  }
  /** First address of every chain. TON shows both wallet versions so you can recognise the address you already use. */
  previewImport(mnemonic: string, passphrase = '') {
    if (!isValidMnemonic(mnemonic)) throw new Error('Invalid recovery phrase (check spelling and word count)')
    const seed = seedFrom(mnemonic, passphrase)
    const out = ALL_FAMILIES.map(f => { const a = deriveAccount(seed, f, 'mainnet', 0, 'v4r2'); return f === 'ton' ? { ...a, alts: (['v4r2', 'v5r1'] as TonVariant[]).map(v => ({ variant: v, address: deriveAccount(seed, 'ton', 'mainnet', 0, v).address })) } : a })
    seed.fill(0); return out
  }
  finishImport(mnemonic: string, passphrase: string, password: string, vaultName = 'Main vault', tonVariant: TonVariant = 'v4r2') {
    this.checkPw(password)
    if (!isValidMnemonic(mnemonic)) throw new Error('Invalid recovery phrase')
    return this.initVault(normalizeMnemonic(mnemonic), passphrase, password, vaultName, tonVariant)
  }
  private checkPw(pw: string) { if (typeof pw !== 'string' || pw.length < MIN_PW) throw new Error(`Password must be at least ${MIN_PW} characters`) }

  private initVault(mnemonic: string, passphrase: string, password: string, name: string, tonVariant: TonVariant = 'v4r2') {
    if (this.store.exists()) { // never overwrite: move the old vault aside
      const stamp = Date.now()
      for (const f of ['vault.json', 'vault.json.bak', 'vault.meta.json']) { const p = path.join(this.dir, f); if (fs.existsSync(p)) fs.renameSync(p, `${p}.replaced-${stamp}`) }
    }
    const seed = seedFrom(mnemonic, passphrase)
    const accounts = ALL_FAMILIES.flatMap(f => (['mainnet', 'testnet'] as Network[]).map(n => this.mkAccount(seed, f, n, 0, acctName(f, n, 0), tonVariant)))
    const payload: VaultPayload = this.normalize({ schema: 2, vaultId: randomUUID(), vaultName: name, mnemonic, passphrase, accounts } as VaultPayload, seed)
    this.store.write(payload, password)
    fs.writeFileSync(path.join(this.dir, 'vault.meta.json'), JSON.stringify({ name }), { mode: 0o600 })
    this.session = { payload, password, seed, seeds: this.extraSeeds(payload) }; this.touch(); this.onUnlock()
    return this.accounts()
  }
  private extraSeeds(p: VaultPayload) { return new Map((p.wallets ?? []).map(w => [w.id, seedFrom(w.mnemonic, w.passphrase)] as const)) }
  private mkAccount(seed: Uint8Array, family: ChainFamily, network: Network, index: number, name: string, variant: TonVariant = 'v4r2', walletId?: string): AccountMeta {
    const d = deriveAccount(seed, family, network, index, variant)
    return { id: randomUUID(), name, family, network, kind: 'hd', index, address: d.address, path: d.path, ...(family === 'ton' ? { variant } : {}), ...(walletId ? { walletId } : {}) }
  }
  /** Brings vaults created by older versions up to date (new chains, new fields) without touching existing accounts. */
  private normalize(p: VaultPayload, seed: Uint8Array): VaultPayload {
    p.schema = 2; p.imports ??= []; p.contacts ??= []; p.customTokens ??= []; p.rpc ??= {}; p.held ??= []; p.subs ??= []; p.wallets ??= []
    p.profile ??= { name: '', avatar: { kind: 'preset', id: 'cat' } }
    for (const f of ALL_FAMILIES) for (const n of ['mainnet', 'testnet'] as Network[])
      if (!p.accounts.some(a => a.family === f && a.network === n && a.kind === 'hd' && !a.walletId)) p.accounts.push(this.mkAccount(seed, f, n, 0, acctName(f, n, 0)))
    return p
  }

  // ---- session
  unlock(password: string) {
    try {
      const raw = this.store.unlock<VaultPayload>(password)
      const seed = seedFrom(raw.mnemonic, raw.passphrase)
      const before = JSON.stringify(raw)
      const payload = this.normalize(raw, seed)
      this.session = { payload, password, seed, seeds: this.extraSeeds(payload) }; this.touch()
      if (JSON.stringify(payload) !== before) this.store.write(payload, password)
      this.onUnlock()
      return this.accounts()
    } catch (e) {
      if (e instanceof VaultError) throw new Error(e.code === 'MALFORMED' ? e.message : 'Wrong password')
      throw e
    }
  }
  accounts(): AccountMeta[] { return this.need().payload.accounts.map(a => ({ ...a })) }
  private save() { const s = this.need(); this.store.write(s.payload, s.password) }

  addAccount(family: ChainFamily, network: Network, name?: string, variant: TonVariant = 'v4r2', walletId?: string) {
    const s = this.need(); const seed = walletId ? s.seeds.get(walletId) : s.seed; if (!seed) throw new Error('Unknown wallet')
    const idx = s.payload.accounts.filter(a => a.kind === 'hd' && a.family === family && a.network === network && (a.walletId ?? '') === (walletId ?? '')).length
    s.payload.accounts.push(this.mkAccount(seed, family, network, idx, name?.slice(0, 40) || acctName(family, network, idx), variant, walletId))
    this.save(); return this.accounts()
  }
  rename(id: string, name: string) { const a = this.need().payload.accounts.find(x => x.id === id); if (!a) throw new Error('Unknown account'); a.name = String(name).slice(0, 40); this.save(); return this.accounts() }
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
  removeAccount(id: string) {
    const s = this.need(); const a = s.payload.accounts.find(x => x.id === id)
    if (!a) throw new Error('Unknown account'); if (a.kind === 'hd' && a.index === 0) throw new Error('The first account of each chain comes from your recovery phrase and cannot be removed')
    s.payload.accounts = s.payload.accounts.filter(x => x.id !== id)
    if (a.importId) s.payload.imports = s.payload.imports.filter(i => i.id !== a.importId)
    this.save(); return this.accounts()
  }

  // ---- TON recovery phrase import (24-word TON-native phrase, as used by Tonkeeper / Telegram Wallet exports)
  async previewTonPhrase(words: string) {
    const w = words.trim().toLowerCase().split(/\s+/)
    if (w.length !== 24 || !(await mnemonicValidate(w))) throw new Error('That is not a valid 24-word TON recovery phrase')
    const kp = await mnemonicToPrivateKey(w)
    return (['v4r2', 'v5r1'] as TonVariant[]).map(v => ({ variant: v, address: tonAddress(kp.publicKey, 'mainnet', v) }))
  }
  async importTonPhrase(words: string, variant: TonVariant, name: string) {
    const s = this.need(); const w = words.trim().toLowerCase().split(/\s+/)
    if (w.length !== 24 || !(await mnemonicValidate(w))) throw new Error('That is not a valid 24-word TON recovery phrase')
    const kp = await mnemonicToPrivateKey(w); const seedHex = bytesToHex(kp.secretKey.slice(0, 32))
    const imp: ImportedSecret = { id: randomUUID(), family: 'ton', seedHex, label: name || 'Imported TON' }
    s.payload.imports.push(imp)
    for (const n of ['mainnet', 'testnet'] as Network[]) s.payload.accounts.push({ id: randomUUID(), name: `${name || 'Imported TON'}${n === 'testnet' ? ' (test)' : ''}`, family: 'ton', network: n, kind: 'imported', index: -1, address: tonAddress(kp.publicKey, n, variant), variant, importId: imp.id })
    this.save(); return this.accounts()
  }

  /** Shows what a pasted private key controls. Nothing is stored. */
  previewPrivateKey(raw: string, hint: KeyHint = 'auto') {
    this.need(); const p = parsePrivateKey(raw, hint)
    const have = (c: { family: string; network: string; address: string }) => this.need().payload.accounts.some(a => a.family === c.family && a.network === c.network && a.address === c.address)
    p.key.fill(0)
    return { family: p.family, format: p.format, notes: p.notes, candidates: p.candidates.map(c => ({ ...c, existing: have(c) })) }
  }
  /** Stores the key encrypted in the vault and adds the accounts it controls. */
  importPrivateKey(raw: string, name: string, hint: KeyHint = 'auto', variant: TonVariant = 'v4r2') {
    const s = this.need(); const p = parsePrivateKey(raw, hint)
    try {
      const fresh = p.candidates.filter(c => !c.variant || c.variant === variant).filter(c => !s.payload.accounts.some(a => a.family === c.family && a.network === c.network && a.address === c.address))
      if (!fresh.length) throw new Error('That key is already in this wallet')
      const label = name.trim().slice(0, 40) || `Imported ${p.family === 'evm' ? 'Ethereum' : p.family === 'bitcoin' ? 'Bitcoin' : p.family === 'litecoin' ? 'Litecoin' : p.family === 'ton' ? 'TON' : 'Solana'}`
      const imp: ImportedSecret = { id: randomUUID(), family: p.family, seedHex: bytesToHex(p.key), label }
      s.payload.imports.push(imp)
      for (const c of fresh) s.payload.accounts.push({ id: randomUUID(), name: `${label}${c.network === 'testnet' ? ' (test)' : ''}`, family: c.family, network: c.network, kind: 'imported', index: -1, address: c.address, importId: imp.id, ...(c.variant ? { variant: c.variant } : {}) })
      this.save(); return this.accounts()
    } finally { p.key.fill(0) }
  }

  // ---- keys (privileged only)
  /** 32-byte signing seed for an account (HD or imported). Callers must zero it. Never exposed over IPC. */
  _privateKey(accountId: string): Uint8Array {
    const s = this.need(); const a = s.payload.accounts.find(x => x.id === accountId); if (!a) throw new Error('Unknown account')
    if (a.kind === 'watch') throw new Error('Watch-only accounts cannot sign')
    if (a.kind === 'imported') { const i = s.payload.imports.find(x => x.id === a.importId); if (!i) throw new Error('Missing imported key'); return hexToBytes(i.seedHex) }
    return derivePrivateKey(a.walletId ? this.seedOf(s, a.walletId) : s.seed, a.family, a.network, a.index)
  }
  private seedOf(s: { seeds: Map<string, Uint8Array> }, walletId: string) { const k = s.seeds.get(walletId); if (!k) throw new Error('Missing wallet'); return k }
  /** The HD seed that controls an account (its own wallet's, or the main one). Never exposed over IPC. */
  _seed(accountId?: string) { const s = this.need(); const a = accountId ? s.payload.accounts.find(x => x.id === accountId) : undefined; return a?.walletId ? this.seedOf(s, a.walletId) : s.seed }
  _account(id: string) { const a = this.need().payload.accounts.find(x => x.id === id); if (!a) throw new Error('Unknown account'); return a }

  /** Fresh authentication required. Returns the key in the format other wallets expect. */
  revealKey(password: string, accountId: string) {
    this.need(); this.store.unlock<VaultPayload>(password)
    const a = this._account(accountId); const k = this._privateKey(accountId)
    try {
      let format: string, value: string
      if (a.family === 'evm') { format = 'Private key (hex)'; value = '0x' + bytesToHex(k) }
      else if (a.family === 'bitcoin' || a.family === 'litecoin') { format = 'WIF (compressed, for importing into other wallets)'; value = btc.WIF(utxoNetwork(utxoKey(a.family, a.network))).encode(k) }
      else if (a.family === 'solana') { format = 'Secret key (base58, 64 bytes, Phantom-compatible)'; value = base58.encode(new Uint8Array([...k, ...ed25519.getPublicKey(k)])) }
      else { format = 'Private key seed (hex, 32 bytes)'; value = bytesToHex(k) }
      return { account: a.name, address: a.address, format, value }
    } finally { k.fill(0) }
  }
  reveal(password: string, walletId?: string) {
    const s = this.need(); const p = this.store.unlock<VaultPayload>(password); void s
    if (walletId) { const w = (p.wallets ?? []).find(x => x.id === walletId); if (!w) throw new Error('Unknown wallet'); return { mnemonic: w.mnemonic, passphraseUsed: w.passphrase.length > 0 } }
    return { mnemonic: p.mnemonic, passphraseUsed: p.passphrase.length > 0 }
  }

  // ---- extra wallets: each has its own recovery phrase, kept inside the same encrypted vault and unlocked by the same password
  wallets() {
    const p = this.need().payload; const n = (id?: string) => p.accounts.filter(a => (a.walletId ?? '') === (id ?? '') && a.kind === 'hd' && a.network === 'mainnet').length
    return [{ id: 'main', name: p.vaultName || 'Main wallet', accounts: n() }, ...(p.wallets ?? []).map(w => ({ id: w.id, name: w.name, accounts: n(w.id) }))]
  }
  beginWallet(words: 12 | 24 = 12) { this.need(); this.pendingWallet = newMnemonic(words); return { mnemonic: this.pendingWallet } }
  finishWallet(name: string, confirm: Record<number, string>) {
    if (!this.pendingWallet) throw new Error('No wallet creation in progress')
    const w = this.pendingWallet.split(' ')
    for (const [i, x] of Object.entries(confirm)) if (w[+i] !== x.trim().toLowerCase()) throw new Error('Backup confirmation does not match')
    if (Object.keys(confirm).length < 3) throw new Error('Confirm at least three words')
    const m = this.pendingWallet; this.pendingWallet = null; return this.addWalletFrom(name, m, '')
  }
  importWallet(name: string, mnemonic: string, passphrase = '') {
    this.need(); if (!isValidMnemonic(mnemonic)) throw new Error('Invalid recovery phrase (check spelling and word count)')
    return this.addWalletFrom(name, normalizeMnemonic(mnemonic), passphrase)
  }
  private addWalletFrom(name: string, mnemonic: string, passphrase: string) {
    const s = this.need(); const label = name.trim().slice(0, 40); if (!label) throw new Error('Give the wallet a name')
    if ((s.payload.wallets ?? []).length >= 20) throw new Error('At most 20 extra wallets')
    const seed = seedFrom(mnemonic, passphrase)
    // The same phrase twice would give two wallets that share every address and fool every balance and limit check.
    const probe = deriveAccount(seed, 'evm', 'mainnet', 0, 'v4r2').address
    if (s.payload.accounts.some(a => a.kind === 'hd' && a.family === 'evm' && a.network === 'mainnet' && a.index === 0 && a.address === probe)) { seed.fill(0); throw new Error('That recovery phrase is already in Slint') }
    const w: ExtraWallet = { id: randomUUID(), name: label, mnemonic, passphrase }
    s.payload.wallets = [...(s.payload.wallets ?? []), w]; s.seeds.set(w.id, seed)
    for (const f of ALL_FAMILIES) for (const n of ['mainnet', 'testnet'] as Network[]) s.payload.accounts.push(this.mkAccount(seed, f, n, 0, `${label} ${FAMILY_NAME[f]}${n === 'testnet' ? ' Testnet' : ''}`, 'v4r2', w.id))
    this.save(); return { wallets: this.wallets(), accounts: this.accounts(), id: w.id }
  }
  /** Removes the wallet and its accounts from Slint. Funds stay on-chain and come back with the phrase. Needs the password. */
  removeWallet(id: string, password: string) {
    const s = this.need(); this.store.unlock<VaultPayload>(password)
    if (!(s.payload.wallets ?? []).some(w => w.id === id)) throw new Error('Unknown wallet')
    const gone = new Set(s.payload.accounts.filter(a => a.walletId === id).map(a => a.id))
    s.payload.accounts = s.payload.accounts.filter(a => a.walletId !== id); s.payload.wallets = (s.payload.wallets ?? []).filter(w => w.id !== id)
    s.payload.subs = (s.payload.subs ?? []).filter(p => !gone.has(p.mainId) && !p.children.some(c => gone.has(c.accountId)))
    s.seeds.get(id)?.fill(0); s.seeds.delete(id); this.save(); return { wallets: this.wallets(), accounts: this.accounts() }
  }
  /** Throws 'Wrong password' unless `password` opens this vault. For fresh-authentication prompts. */
  verifyPassword(password: string) { this.need(); try { this.store.unlock<VaultPayload>(password) } catch (e) { if (e instanceof VaultError) throw new Error('Wrong password'); throw e } }
  changePassword(oldPw: string, newPw: string) { this.checkPw(newPw); const s = this.need(); this.store.unlock(oldPw); this.store.write(s.payload, newPw); s.password = newPw }

  // ---- profile / contacts / custom tokens / rpc (all stored inside the encrypted vault)
  profile() { return JSON.parse(JSON.stringify(this.need().payload.profile)) as Profile }
  setProfile(p: Profile) {
    const s = this.need()
    const name = String(p.name ?? '').trim().slice(0, 40)
    let avatar = p.avatar
    if (avatar.kind === 'image') { if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar.dataUrl) || avatar.dataUrl.length > 400_000) throw new Error('Avatar image is invalid or too large') }
    else avatar = { kind: 'preset', id: String(avatar.id).slice(0, 20) }
    s.payload.profile = { name, avatar }; this.save(); return this.profile()
  }
  contacts() { return this.need().payload.contacts.map(c => ({ ...c })) }
  saveContact(c: Omit<Contact, 'id'> & { id?: string }) {
    const s = this.need(); const name = c.name.trim().slice(0, 40); if (!name) throw new Error('A contact needs a name')
    const rec: Contact = { id: c.id ?? randomUUID(), name, family: c.family, network: c.network, address: c.address.trim(), note: c.note?.slice(0, 120) }
    const i = s.payload.contacts.findIndex(x => x.id === rec.id); if (i >= 0) s.payload.contacts[i] = rec; else s.payload.contacts.push(rec)
    this.save(); return this.contacts()
  }
  deleteContact(id: string) { const s = this.need(); s.payload.contacts = s.payload.contacts.filter(c => c.id !== id); this.save(); return this.contacts() }
  customTokens() { return this.need().payload.customTokens.map(t => ({ ...t })) }
  addCustomToken(t: CustomToken) {
    const s = this.need(); if (!NET_BY_KEY[t.net]) throw new Error('Unknown network')
    s.payload.customTokens = s.payload.customTokens.filter(x => !(x.net === t.net && x.address.toLowerCase() === t.address.toLowerCase())); s.payload.customTokens.push({ ...t, symbol: t.symbol.slice(0, 20), name: t.name.slice(0, 48) })
    this.save(); return this.customTokens()
  }
  removeCustomToken(net: string, address: string) { const s = this.need(); s.payload.customTokens = s.payload.customTokens.filter(x => !(x.net === net && x.address.toLowerCase() === address.toLowerCase())); this.save(); return this.customTokens() }
  rpcOverrides() { return { ...this.need().payload.rpc } }
  setRpc(net: string, url: string | null) { const s = this.need(); if (!NET_BY_KEY[net]) throw new Error('Unknown network'); if (url) s.payload.rpc[net] = url; else delete s.payload.rpc[net]; this.save(); return this.rpcOverrides() }
  /** Everything that is a label, not a secret: used by encrypted backup export. */
  backupPayload() { const p = this.need().payload; return { accounts: p.accounts.filter(a => a.kind !== 'imported').map(({ id: _i, importId: _m, ...a }) => a), profile: p.profile, contacts: p.contacts, customTokens: p.customTokens, rpc: p.rpc } }
  restoreBackup(b: ReturnType<WalletService['backupPayload']>) {
    const s = this.need(); const p = s.payload
    for (const a of b.accounts) { // match by (family, network, kind, index/address); apply names and add missing watch-only / extra HD accounts
      const hit = p.accounts.find(x => x.family === a.family && x.network === a.network && x.kind === a.kind && (a.kind === 'hd' ? x.index === a.index && (x.walletId ?? '') === (a.walletId ?? '') : x.address === a.address))
      if (hit) hit.name = a.name
      else if (a.kind === 'hd' && !a.walletId) { const d = deriveAccount(s.seed, a.family, a.network, a.index, a.variant ?? 'v4r2'); if (d.address === a.address) p.accounts.push({ ...a, id: randomUUID() }) }
      else if (a.kind === 'watch') p.accounts.push({ ...a, id: randomUUID() })
    }
    if (b.profile) p.profile = b.profile
    for (const c of b.contacts ?? []) if (!p.contacts.some(x => x.network === c.network && x.address === c.address)) p.contacts.push({ ...c, id: randomUUID() })
    for (const t of b.customTokens ?? []) if (!p.customTokens.some(x => x.net === t.net && x.address.toLowerCase() === t.address.toLowerCase())) p.customTokens.push(t)
    p.rpc = { ...p.rpc, ...(b.rpc ?? {}) }
    this.save(); return this.accounts()
  }
  vaultId() { return this.need().payload.vaultId }

  // ---- sub-wallets (plans only; moving funds goes through the normal send pipeline)
  subPlans(): SubPlan[] { return JSON.parse(JSON.stringify(this.need().payload.subs ?? [])) }
  saveSubPlan(p: Omit<SubPlan, 'id'> & { id?: string }): SubPlan[] {
    const s = this.need(); const main = s.payload.accounts.find(a => a.id === p.mainId)
    if (!main) throw new Error('Choose a main account'); if (main.kind === 'watch') throw new Error('The main account must be able to sign')
    const name = p.name.trim().slice(0, 40); if (!name) throw new Error('Give the plan a name')
    if (!p.children.length) throw new Error('Add at least one smaller wallet'); if (p.children.length > 30) throw new Error('At most 30 smaller wallets per plan')
    const seen = new Set<string>()
    for (const c of p.children) {
      const a = s.payload.accounts.find(x => x.id === c.accountId); if (!a) throw new Error('Unknown account in the plan')
      if (a.id === main.id) throw new Error('The main account cannot be one of its own smaller wallets')
      if (a.family !== main.family || a.network !== main.network) throw new Error('Smaller wallets must be on the same chain and network as the main account')
      if (seen.has(a.id)) throw new Error('A wallet is listed twice'); seen.add(a.id)
      if (!/^\d+(\.\d+)?$/.test(c.target)) throw new Error('Targets must be plain numbers')
    }
    const rec: SubPlan = { id: p.id ?? randomUUID(), name, mainId: p.mainId, assetId: p.assetId.slice(0, 160), children: p.children.map(c => ({ accountId: c.accountId, target: c.target })) }
    const subs = s.payload.subs ?? []; const i = subs.findIndex(x => x.id === rec.id); if (i >= 0) subs[i] = rec; else subs.push(rec)
    s.payload.subs = subs; this.save(); return this.subPlans()
  }
  deleteSubPlan(id: string) { const s = this.need(); s.payload.subs = (s.payload.subs ?? []).filter(x => x.id !== id); this.save(); return this.subPlans() }

  // ---- security: spending limit + time delay. Lives inside the encrypted vault so it cannot be edited from outside the app.
  security(): SecuritySettings { const s = this.need().payload.security; return { sendLimit: { ...DEFAULT_SECURITY.sendLimit, ...(s?.sendLimit ?? {}) } } }
  /** Making the limit weaker (off, higher, shorter delay) needs the password again, so a walk-up on an unlocked screen cannot lift it. */
  setSecurity(next: SecuritySettings, password?: string) {
    const s = this.need(); const cur = this.security().sendLimit; const n = next.sendLimit
    if (!(n.usd >= 1 && n.usd <= 10_000_000)) throw new Error('The limit must be between $1 and $10,000,000')
    if (!(Number.isInteger(n.delayMinutes) && n.delayMinutes >= 1 && n.delayMinutes <= 7 * 24 * 60)) throw new Error('The delay must be between 1 minute and 7 days')
    const weaker = cur.enabled && (!n.enabled || n.usd > cur.usd || n.delayMinutes < cur.delayMinutes)
    if (weaker) { if (!password) throw new Error('Enter your password to lower this protection'); this.store.unlock<VaultPayload>(password) }
    s.payload.security = { sendLimit: { enabled: !!n.enabled, usd: n.usd, delayMinutes: n.delayMinutes } }; this.save(); return this.security()
  }
  /** Sends waiting out their delay. Expired ones are dropped on read. */
  held(now = Date.now()): HeldSend[] { const s = this.need(); const live = (s.payload.held ?? []).filter(h => h.expiresAt > now); if (live.length !== (s.payload.held ?? []).length) { s.payload.held = live; this.save() } return live.map(h => ({ ...h })) }
  addHeld(h: HeldSend) { const s = this.need(); s.payload.held = [...(s.payload.held ?? []), h].slice(-50); this.save() }
  removeHeld(id: string) { const s = this.need(); const before = s.payload.held ?? []; s.payload.held = before.filter(h => h.id !== id); if (s.payload.held.length !== before.length) this.save(); return s.payload.held.map(h => ({ ...h })) }
}
