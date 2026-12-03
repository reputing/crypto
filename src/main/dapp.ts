import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { decodeFunctionData, getAddress, hexToBigInt, hexToBytes, isAddress, isHex, keccak256, parseAbi, toHex, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Env } from '../shared/types'
import { findToken } from '../core/tokens'
import { NET_BY_KEY, txUrl } from '../core/networks'
import { EVM_CHAINS, receiptStatus, signEvm, type EvmClient, type UnsignedEvm } from '../core/chains/evm'
import type { WalletService, AccountMeta } from './service'
import type { ActivityService } from './activity'

export class RpcError extends Error { constructor(public code: number, message: string) { super(message) } }
const E = { rejected: 4001, unauthorized: 4100, unsupported: 4200, disconnected: 4900, badChain: 4902, invalid: -32602, internal: -32603, resource: -32000 }

export interface DappSession { origin: string; accountId: string; env: Env; connectedAt: number; lastUsed: number }
export type PendingKind = 'connect' | 'switch' | 'message' | 'typed' | 'tx'
export interface TxDecoded { kind: 'transfer' | 'approve' | 'transferFrom' | 'unknown' | 'native'; text: string; unlimited?: boolean; spender?: string; token?: string; symbol?: string }
export interface PendingView {
  id: string; kind: PendingKind; origin: string; insecure: boolean; createdAt: number; expiresAt: number
  env: Env; chainId: number; chainLabel: string
  account?: { id: string; name: string; address: string }
  choices?: { id: string; name: string; address: string; env: Env }[]
  switchTo?: { env: Env; chainId: number; chainLabel: string }
  message?: { text: string | null; hex: string; bytes: number; opaque: boolean }
  typed?: { primaryType: string; domainName: string; verifyingContract: string; json: string; permit: boolean; unlimited: boolean; summary: string }
  tx?: { to: string; valueBase: string; data: string; selector: string | null; decoded: TxDecoded; fee: { maxFeeBase: string; gas: string; gweiMax: string }; nonce: number; remainingBase: string; simulation: { status: 'ok' | 'reverted' | 'unavailable'; reason?: string } }
}
interface Pending { view: PendingView; resolve: (v: unknown) => void; reject: (e: RpcError) => void; run: (opts?: any) => Promise<unknown>; state: 'ready' | 'busy' | 'done' }

const REQUEST_TTL = 2 * 60_000
const SESSION_IDLE_MS = 14 * 86_400_000
const READ_METHODS = new Set(['eth_blockNumber', 'eth_call', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory', 'eth_getCode', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getStorageAt', 'eth_getLogs', 'eth_syncing', 'web3_clientVersion'])
const ERC20 = parseAbi(['function transfer(address to, uint256 amount)', 'function approve(address spender, uint256 amount)', 'function transferFrom(address from, address to, uint256 amount)'])
const MAX_UINT = (1n << 256n) - 1n
const hex = (n: number | bigint) => '0x' + n.toString(16)
const chainOf = (env: Env) => EVM_CHAINS[env]
const envOfChainId = (id: bigint): Env | null => (id === 1n ? 'mainnet' : id === 11155111n ? 'testnet' : null)

export function normalizeOrigin(o: unknown): { origin: string; insecure: boolean } {
  if (typeof o !== 'string') throw new RpcError(E.invalid, 'Missing origin')
  let u: URL; try { u = new URL(o) } catch { throw new RpcError(E.invalid, 'Invalid origin') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol === 'https:') return { origin: u.origin, insecure: false }
  if (u.protocol === 'http:' && local) return { origin: u.origin, insecure: false }
  if (u.protocol === 'http:') return { origin: u.origin, insecure: true }
  throw new RpcError(E.invalid, `Origin ${u.protocol} is not supported`)
}

export function decodeTx(data: string, to: string, net = 'ethereum'): TxDecoded {
  if (!data || data === '0x') return { kind: 'native', text: 'Send native currency' }
  try {
    const d = decodeFunctionData({ abi: ERC20, data: data as Hex })
    const tok = findToken(net, to)
    const sym = tok?.symbol, dec = tok?.decimals
    const amt = (v: bigint) => (dec !== undefined ? `${(Number(v) / 10 ** dec).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${sym}` : `${v.toString()} base units of the token at ${to}`)
    if (d.functionName === 'approve') {
      const [spender, v] = d.args as [string, bigint]
      const unlimited = v >= (1n << 255n)
      return { kind: 'approve', spender: getAddress(spender), token: getAddress(to), symbol: sym, unlimited, text: unlimited ? `Allow ${getAddress(spender)} to spend UNLIMITED ${sym ?? 'tokens'} from your account` : `Allow ${getAddress(spender)} to spend up to ${amt(v)}` }
    }
    if (d.functionName === 'transfer') { const [r, v] = d.args as [string, bigint]; return { kind: 'transfer', token: getAddress(to), symbol: sym, text: `Transfer ${amt(v)} to ${getAddress(r)}` } }
    const [f, r, v] = d.args as [string, string, bigint]
    return { kind: 'transferFrom', token: getAddress(to), symbol: sym, text: `Move ${amt(v)} from ${getAddress(f)} to ${getAddress(r)}` }
  } catch { return { kind: 'unknown', text: 'Contract call Slint cannot decode. Only approve it if you trust this site and understand the call.' } }
}

export class DappService {
  private sessions: DappSession[] = []
  private pending = new Map<string, Pending>()
  onPending: () => void = () => {}
  onEvent: (e: { origin?: string; name: string; data?: unknown }) => void = () => {}
  onNeedAttention: () => void = () => {}

  constructor(private dir: string, private svc: WalletService, private activity: ActivityService, private clientFor: (net: string) => EvmClient,
    private rpc: (env: Env, method: string, params: unknown[]) => Promise<unknown>, private now = () => Date.now()) { this.load() }

  // ---- persistence (non-secret)
  private get file() { return path.join(this.dir, 'dapp-sessions.json') }
  private load() { try { this.sessions = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { this.sessions = [] } this.prune() }
  private save() { fs.mkdirSync(this.dir, { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.sessions), { mode: 0o600 }); fs.renameSync(t, this.file) }
  private prune() { const n = this.now(); const before = this.sessions.length; this.sessions = this.sessions.filter(s => n - s.lastUsed < SESSION_IDLE_MS); if (before !== this.sessions.length) this.save() }
  private session(origin: string) { this.prune(); return this.sessions.find(s => s.origin === origin) }
  listSessions() {
    this.prune(); const unlocked = this.svc.status().unlocked
    const accts = unlocked ? this.svc.accounts() : []
    return this.sessions.map(s => ({ ...s, expiresAt: s.lastUsed + SESSION_IDLE_MS, accountName: accts.find(a => a.id === s.accountId)?.name ?? null, address: accts.find(a => a.id === s.accountId)?.address ?? null, chainLabel: chainOf(s.env).name, chainId: chainOf(s.env).chainId }))
  }
  disconnect(origin: string) {
    const had = this.sessions.some(s => s.origin === origin)
    this.sessions = this.sessions.filter(s => s.origin !== origin); this.save()
    for (const p of [...this.pending.values()]) if (p.view.origin === origin) this.fail(p, E.disconnected, 'Disconnected')
    if (had) { this.onEvent({ origin, name: 'accountsChanged', data: [] }); this.onEvent({ origin, name: 'disconnect', data: { code: E.disconnected, message: 'Disconnected from Slint' } }) }
    return this.listSessions()
  }
  /** Called when the vault locks: every waiting request fails; sessions persist but expose no accounts while locked. */
  onLock() { for (const p of [...this.pending.values()]) this.fail(p, E.unauthorized, 'Slint was locked'); this.onEvent({ name: 'accountsChanged', data: [] }) }

  // ---- pending queue
  pendingViews(): PendingView[] { const n = this.now(); for (const p of [...this.pending.values()]) if (n > p.view.expiresAt) this.fail(p, E.rejected, 'Request expired'); return [...this.pending.values()].map(p => p.view) }
  private fail(p: Pending, code: number, msg: string) { if (p.state === 'done') return; p.state = 'done'; this.pending.delete(p.view.id); p.reject(new RpcError(code, msg)); this.onPending() }
  private enqueue(view: Omit<PendingView, 'id' | 'createdAt' | 'expiresAt'>, run: Pending['run']): Promise<unknown> {
    this.onNeedAttention()
    return new Promise((resolve, reject) => {
      const id = randomUUID(); const n = this.now()
      this.pending.set(id, { view: { ...view, id, createdAt: n, expiresAt: n + REQUEST_TTL }, resolve, reject, run, state: 'ready' })
      this.onPending()
    })
  }
  rejectPending(id: string) { const p = this.pending.get(id); if (p) this.fail(p, E.rejected, 'User rejected the request') }
  /** Approve exactly the payload that was reviewed. The renderer only supplies the id (and the connect choice). */
  async approve(id: string, opts?: { accountId?: string; env?: Env }) {
    const p = this.pending.get(id)
    if (!p) throw new Error('This request is no longer pending')
    if (p.state !== 'ready') throw new Error('This request was already handled')
    if (this.now() > p.view.expiresAt) { this.fail(p, E.rejected, 'Request expired'); throw new Error('This request expired') }
    p.state = 'busy' // flipped synchronously: duplicate IPC delivery cannot approve twice
    try { const v = await p.run(opts); p.state = 'done'; this.pending.delete(id); p.resolve(v); this.onPending() }
    catch (e) { const err = e instanceof RpcError ? e : new RpcError(E.resource, (e as Error).message); this.fail({ ...p, state: 'busy' } as Pending, err.code, err.message); throw new Error(err.message) }
  }

  // ---- provider entry point
  async request(originIn: unknown, method: string, params: unknown): Promise<unknown> {
    const { origin, insecure } = normalizeOrigin(originIn)
    const ps = Array.isArray(params) ? params : params === undefined ? [] : [params]
    const sess = this.session(origin)
    const env: Env = sess?.env ?? 'mainnet'
    const unlocked = this.svc.status().unlocked
    const touch = () => { if (sess) { sess.lastUsed = this.now(); this.save() } }
    const needSession = () => {
      if (!unlocked) { this.onNeedAttention(); throw new RpcError(E.unauthorized, 'Slint is locked. Unlock it, then try again.') }
      if (!sess) throw new RpcError(E.unauthorized, 'This site is not connected. Call eth_requestAccounts first.')
      const acct = this.svc.accounts().find(a => a.id === sess.accountId)
      if (!acct) throw new RpcError(E.unauthorized, 'The connected account no longer exists')
      touch(); return acct
    }
    const base = { origin, insecure, env, chainId: chainOf(env).chainId, chainLabel: chainOf(env).name }
    switch (method) {
      case 'eth_chainId': return hex(chainOf(env).chainId)
      case 'net_version': return String(chainOf(env).chainId)
      case 'eth_accounts': { if (!unlocked || !sess) return []; const a = this.svc.accounts().find(x => x.id === sess.accountId); touch(); return a ? [a.address] : [] }
      case 'eth_requestAccounts': case 'wallet_requestPermissions': {
        if (!unlocked) { this.onNeedAttention(); throw new RpcError(E.unauthorized, 'Slint is locked. Unlock it, then try again.') }
        if (sess) { const a = this.svc.accounts().find(x => x.id === sess.accountId); if (a) { touch(); return method === 'eth_requestAccounts' ? [a.address] : [{ parentCapability: 'eth_accounts' }] } }
        const choices = this.svc.accounts().filter(a => a.family === 'evm' && a.kind === 'hd').map(a => ({ id: a.id, name: a.name, address: a.address, env: a.network }))
        if (!choices.length) throw new RpcError(E.unauthorized, 'Slint has no Ethereum account that can sign')
        return this.enqueue({ ...base, kind: 'connect', choices }, async (o?: { accountId?: string; env?: Env }) => {
          const acct = choices.find(c => c.id === o?.accountId); if (!acct) throw new RpcError(E.invalid, 'Choose an account')
          const ev: Env = o?.env === 'testnet' || o?.env === 'mainnet' ? o.env : acct.env
          if (ev !== acct.env) throw new RpcError(E.invalid, 'The account is on a different network')
          this.sessions = this.sessions.filter(s => s.origin !== origin)
          this.sessions.push({ origin, accountId: acct.id, env: ev, connectedAt: this.now(), lastUsed: this.now() }); this.save()
          this.onEvent({ origin, name: 'chainChanged', data: hex(chainOf(ev).chainId) }); this.onEvent({ origin, name: 'accountsChanged', data: [acct.address] })
          return method === 'eth_requestAccounts' ? [acct.address] : [{ parentCapability: 'eth_accounts' }]
        }).then(v => v)
      }
      case 'wallet_getPermissions': return sess && unlocked ? [{ parentCapability: 'eth_accounts' }] : []
      case 'wallet_switchEthereumChain': {
        const acct = needSession()
        const id = (ps[0] as { chainId?: string } | undefined)?.chainId
        if (typeof id !== 'string' || !isHex(id)) throw new RpcError(E.invalid, 'chainId must be a hex string')
        const target = envOfChainId(hexToBigInt(id as Hex))
        if (!target) throw new RpcError(E.badChain, `Slint supports Ethereum (0x1) and Sepolia (0xaa36a7); ${id} is not supported`)
        if (target === sess!.env) return null
        const sameAddr = this.svc.accounts().find(a => a.family === 'evm' && a.kind === 'hd' && a.network === target && a.address.toLowerCase() === acct.address.toLowerCase())
        if (!sameAddr) throw new RpcError(E.badChain, 'No matching account exists on that network')
        return this.enqueue({ ...base, kind: 'switch', account: { id: acct.id, name: acct.name, address: acct.address }, switchTo: { env: target, chainId: chainOf(target).chainId, chainLabel: chainOf(target).name } }, async () => {
          if (!this.session(origin)) throw new RpcError(E.disconnected, 'Disconnected')
          sess!.env = target; sess!.accountId = sameAddr.id; this.save(); this.onEvent({ origin, name: 'chainChanged', data: hex(chainOf(target).chainId) }); return null
        })
      }
      case 'personal_sign': {
        const acct = needSession()
        const [msg, addr] = ps as [string, string]
        if (typeof msg !== 'string' || !isHex(msg)) throw new RpcError(E.invalid, 'personal_sign expects a hex message')
        if (typeof addr !== 'string' || !isAddress(addr) || addr.toLowerCase() !== acct.address.toLowerCase()) throw new RpcError(E.unauthorized, 'The requested address is not the connected account')
        const bytes = hexToBytes(msg as Hex); let text: string | null = null
        try { const t = new TextDecoder('utf-8', { fatal: true }).decode(bytes); if (/^[\p{L}\p{N}\p{P}\p{S}\p{Z}\n\r\t]*$/u.test(t)) text = t } catch { /* not text */ }
        const opaque = text === null
        return this.enqueue({ ...base, kind: 'message', account: { id: acct.id, name: acct.name, address: acct.address }, message: { text, hex: msg, bytes: bytes.length, opaque } }, async () => {
          this.mustStillBe(origin, acct.id)
          const key = this.key(acct); try { return await privateKeyToAccount(('0x' + bytesToHex(key)) as Hex).signMessage({ message: { raw: msg as Hex } }) } finally { key.fill(0) }
        })
      }
      case 'eth_signTypedData_v4': case 'eth_signTypedData': {
        const acct = needSession()
        const [addr, raw] = ps as [string, unknown]
        if (typeof addr !== 'string' || addr.toLowerCase() !== acct.address.toLowerCase()) throw new RpcError(E.unauthorized, 'The requested address is not the connected account')
        let td: any; try { td = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { throw new RpcError(E.invalid, 'Typed data is not valid JSON') }
        if (!td || typeof td !== 'object' || !td.types || !td.primaryType || !td.message || !td.domain) throw new RpcError(E.invalid, 'Typed data needs types, primaryType, domain and message')
        if (td.domain.chainId !== undefined && BigInt(td.domain.chainId) !== BigInt(chainOf(env).chainId)) throw new RpcError(E.badChain, `Typed data is for chain ${td.domain.chainId}, but this site is connected to ${chainOf(env).chainId}`)
        const types = { ...td.types }; delete types.EIP712Domain
        const pt = String(td.primaryType); const m = td.message as Record<string, unknown>
        const permit = /permit/i.test(pt) || ('spender' in m && ('value' in m || 'amount' in m || 'allowed' in m))
        const val = m.value ?? m.amount; let unlimited = false; try { if (val !== undefined) unlimited = BigInt(val as any) >= (1n << 255n) } catch { /* ignore */ }
        const summary = permit ? `Gives ${String(m.spender ?? 'a spender')} permission to spend ${unlimited ? 'UNLIMITED' : String(val ?? 'some')} tokens of ${String(td.domain.verifyingContract ?? 'the token contract')}. No gas is paid now, but it can be used later.` : `Signs a "${pt}" message. Review the fields below.`
        return this.enqueue({ ...base, kind: 'typed', account: { id: acct.id, name: acct.name, address: acct.address }, typed: { primaryType: pt, domainName: String(td.domain.name ?? ''), verifyingContract: String(td.domain.verifyingContract ?? ''), json: JSON.stringify({ domain: td.domain, message: td.message }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2), permit, unlimited, summary } }, async () => {
          this.mustStillBe(origin, acct.id)
          const key = this.key(acct)
          try { return await privateKeyToAccount(('0x' + bytesToHex(key)) as Hex).signTypedData({ domain: td.domain, types, primaryType: pt, message: td.message }) } finally { key.fill(0) }
        })
      }
      case 'eth_sendTransaction': return this.sendTx(needSession(), sess!, ps[0] as Record<string, string> | undefined, base)
      case 'eth_sign': case 'eth_signTransaction': throw new RpcError(E.unsupported, `${method} is disabled because it can sign arbitrary data. Use personal_sign or eth_sendTransaction.`)
      default:
        if (READ_METHODS.has(method)) { try { return await this.rpc(env, method, ps) } catch (e) { throw new RpcError(E.internal, (e as Error).message.split('\n')[0]) } }
        throw new RpcError(E.unsupported, `Slint does not support ${method}`)
    }
  }

  private key(acct: AccountMeta) { return this.svc._privateKey(acct.id) }
  private mustStillBe(origin: string, accountId: string) {
    this.svc._account(accountId) // LOCKED if locked
    const s = this.session(origin); if (!s || s.accountId !== accountId) throw new RpcError(E.disconnected, 'The site was disconnected before you approved')
  }

  /** Set by the app: refuses sends of ETH worth more than the user's spending limit, so a connected site cannot step around the waiting period. Returns the reason, or null to allow. */
  valueGuard: ((valueWei: bigint) => Promise<string | null>) | null = null
  private async sendTx(acct: AccountMeta, sess: DappSession, tx: Record<string, string> | undefined, base: { origin: string; insecure: boolean; env: Env; chainId: number; chainLabel: string }) {
    if (!tx || typeof tx !== 'object') throw new RpcError(E.invalid, 'Missing transaction')
    if (tx.from && tx.from.toLowerCase() !== acct.address.toLowerCase()) throw new RpcError(E.unauthorized, 'The transaction is not from the connected account')
    if (tx.chainId && BigInt(tx.chainId) !== BigInt(base.chainId)) throw new RpcError(E.badChain, `Transaction is for chain ${BigInt(tx.chainId)}, this site is connected to ${base.chainId}`)
    if (!tx.to || !isAddress(tx.to, { strict: false })) throw new RpcError(E.invalid, 'Contract creation and missing recipients are not supported')
    const to = getAddress(tx.to); const data = (tx.data ?? tx.input ?? '0x') as Hex
    if (!isHex(data)) throw new RpcError(E.invalid, 'Invalid data')
    let value = 0n; try { value = tx.value ? hexToBigInt(tx.value as Hex) : 0n } catch { throw new RpcError(E.invalid, 'Invalid value') }
    const client = this.clientFor(base.env === 'mainnet' ? 'ethereum' : 'sepolia')
    const [balance, nonce, fees] = await Promise.all([client.getBalance({ address: acct.address as Hex }), client.getTransactionCount({ address: acct.address as Hex, blockTag: 'pending' }), client.estimateFeesPerGas()]).catch(() => { throw new RpcError(E.resource, 'Network unavailable: could not read nonce and fees') })
    const maxFeePerGas = fees.maxFeePerGas ?? (fees as any).gasPrice; const maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? 0n
    if (!maxFeePerGas) throw new RpcError(E.resource, 'Fee estimate unavailable')
    let gas = 100_000n; let simulation: { status: 'ok' | 'reverted' | 'unavailable'; reason?: string } = { status: 'unavailable', reason: 'Gas estimation did not run' }
    try { const est = await client.estimateGas({ account: acct.address as Hex, to, value, data }); gas = (est * 12n) / 10n; simulation = { status: 'ok' } }
    catch (e) { const msg = (e as Error).message ?? ''; simulation = /insufficient funds|exceeds balance|reverted|execution/i.test(msg) ? { status: 'reverted', reason: msg.split('\n')[0].slice(0, 200) } : { status: 'unavailable', reason: 'Could not simulate: provider error' } }
    if (tx.gas) { try { const g = hexToBigInt(tx.gas as Hex); if (g > gas) gas = g } catch { /* ignore */ } }
    const maxFee = gas * maxFeePerGas
    if (base.env === 'mainnet' && value > 0n && this.valueGuard) { const why = await this.valueGuard(value).catch(() => null); if (why) throw new RpcError(E.unauthorized, why) }
    if (value + maxFee > balance) throw new RpcError(E.resource, 'Insufficient funds for the amount plus network fee')
    const frozen: Readonly<UnsignedEvm> = Object.freeze({ chainId: base.chainId, from: acct.address, to, value, data, nonce, gas, maxFeePerGas, maxPriorityFeePerGas })
    const digest = JSON.stringify(frozen, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    const decoded = decodeTx(data, to, base.env === 'mainnet' ? 'ethereum' : 'sepolia')
    const view = { ...base, kind: 'tx' as const, account: { id: acct.id, name: acct.name, address: acct.address }, tx: { to, valueBase: value.toString(), data, selector: data.length >= 10 ? data.slice(0, 10) : null, decoded, fee: { maxFeeBase: maxFee.toString(), gas: gas.toString(), gweiMax: (Number(maxFeePerGas) / 1e9).toFixed(2) }, nonce, remainingBase: (balance - value - maxFee).toString(), simulation } }
    return this.enqueue(view, async () => {
      if (simulation.status === 'reverted') throw new RpcError(E.resource, `The network predicts this transaction would fail: ${simulation.reason}`)
      this.mustStillBe(base.origin, acct.id)
      if (JSON.stringify(frozen, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) !== digest) throw new RpcError(E.internal, 'Payload changed after review')
      const [bal, n2] = await Promise.all([client.getBalance({ address: acct.address as Hex }), client.getTransactionCount({ address: acct.address as Hex, blockTag: 'pending' })])
      if (n2 !== frozen.nonce) throw new RpcError(E.resource, 'Account activity changed since review (nonce). Ask the site to retry.')
      if (bal < value + maxFee) throw new RpcError(E.resource, 'Balance no longer covers amount and fee')
      const key = this.key(acct); let signed: { raw: Hex; hash: Hex }
      try { signed = await signEvm(key, frozen as UnsignedEvm) } finally { key.fill(0) }
      this.activity.addLocal({ hash: signed.hash, accountId: acct.id, network: base.env === 'mainnet' ? 'ethereum' : 'sepolia', chain: 'evm', env: base.env, to, symbol: 'ETH', amountBase: value.toString(), decimals: 18, dp: 8, createdAt: this.now(), status: 'pending', nonce: frozen.nonce })
      try { await client.sendRawTransaction({ serializedTransaction: signed.raw }) }
      catch (e) {
        let s = 'notfound'; try { s = await receiptStatus(client, signed.hash) } catch { /* provider down */ }
        if (s === 'notfound') { this.activity.setStatus(signed.hash, 'unknown'); throw new RpcError(E.resource, `Broadcast result is unknown (${(e as Error).message.split('\n')[0]}). Hash ${signed.hash}; Slint will keep checking it.`) }
      }
      void NET_BY_KEY; void txUrl; void keccak256; void toHex
      return signed.hash
    })
  }
}
