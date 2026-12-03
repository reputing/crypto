import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { verifyMessage } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { tonKeyPair } from '../core/wallet'
import { TradeError, cleanUsername, decodeRequest, encodeRequest, evaluate, itemFamily, sameAddress, signingMessage, validateBody, validateBuyer, netFamily, type TradeBody, type TradeParties, type TradeSignature, type Verdict } from '../core/trade'
import { itemOwner, payment, tonPublicKey } from '../core/providers/tradeChains'
import type { WalletService } from './service'

export type SigStatus = 'valid' | 'unsigned' | 'invalid' | 'unverifiable'
export interface Trade { id: string; role: 'seller' | 'buyer'; body: TradeBody; sig: TradeSignature | null; sigStatus: SigStatus; parties: TradeParties; verdict?: Verdict; checkedAt?: number; code: string }
export interface TradePorts { itemOwner: typeof itemOwner; payment: typeof payment; tonPublicKey: typeof tonPublicKey }
const realPorts: TradePorts = { itemOwner, payment, tonPublicKey }

export class TradeService {
  private file: string
  constructor(private svc: WalletService, dir: string, private ports: TradePorts = realPorts, private now = () => Date.now()) { this.file = path.join(dir, 'trades.json') }
  private read(): Trade[] { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { return [] } }
  private write(t: Trade[]) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(t), { mode: 0o600 }); fs.renameSync(tmp, this.file) }
  list(): Trade[] { this.svc.accounts(); return this.read().sort((a, b) => b.body.createdAt - a.body.createdAt) }
  private get(id: string) { const t = this.read().find(x => x.id === id); if (!t) throw new TradeError('Unknown trade'); return t }
  private put(t: Trade) { const all = this.read().filter(x => x.id !== t.id); all.push(t); this.write(all); return t }
  remove(id: string) { this.svc.accounts(); this.write(this.read().filter(x => x.id !== id)); return this.list() }

  /** Seller: write a request. If the wallet holding the item is one of yours, the request is signed with it. */
  async create(i: { item: TradeBody['item']; price: TradeBody['price']; itemWallet: string; payTo: string; note?: string }): Promise<Trade> {
    this.svc.accounts()
    const item = { ...i.item, ref: i.item.kind === 'ton-username' ? cleanUsername(i.item.ref) : i.item.ref.trim() }
    item.label = i.item.label?.trim() || (item.kind === 'ton-username' ? `@${item.ref}` : item.kind === 'evm-nft' ? `NFT #${item.tokenId}` : item.ref)
    const body = validateBody({ v: 1, id: randomUUID(), createdAt: this.now(), item, price: i.price, seller: { itemWallet: i.itemWallet.trim(), payTo: i.payTo.trim() }, note: i.note?.trim().slice(0, 200) || undefined })
    const sig = await this.sign(body)
    const t: Trade = { id: body.id, role: 'seller', body, sig, sigStatus: sig ? 'valid' : 'unsigned', parties: {}, code: encodeRequest(body, sig ?? undefined) }
    return this.put(t)
  }
  private async sign(b: TradeBody): Promise<TradeSignature | null> {
    const fam = itemFamily(b.item.kind)
    const acct = this.svc.accounts().find(a => a.kind !== 'watch' && a.family === fam && a.network === 'mainnet' && sameAddress(fam, a.address, b.seller.itemWallet))
    if (!acct) return null
    const key = this.svc._privateKey(acct.id)
    try {
      const msg = signingMessage(b)
      if (fam === 'evm') return { family: 'evm', address: acct.address, signature: await privateKeyToAccount(`0x${bytesToHex(key)}`).signMessage({ message: msg }) }
      const kp = tonKeyPair(key); try { return { family: 'ton', address: acct.address, signature: bytesToHex(ed25519.sign(new TextEncoder().encode(msg), kp.secretKey.slice(0, 32))) } } finally { kp.secretKey.fill(0) }
    } finally { key.fill(0) }
  }
  private async verifySig(b: TradeBody, s: TradeSignature | null): Promise<SigStatus> {
    if (!s) return 'unsigned'
    const fam = itemFamily(b.item.kind)
    if (s.family !== fam || !sameAddress(fam, s.address, b.seller.itemWallet)) return 'invalid'
    try {
      const msg = signingMessage(b)
      if (fam === 'evm') return (await verifyMessage({ address: s.address as `0x${string}`, message: msg, signature: s.signature as `0x${string}` })) ? 'valid' : 'invalid'
      const pub = await this.ports.tonPublicKey(s.address); if (!pub) return 'unverifiable'
      return ed25519.verify(hexToBytes(s.signature), new TextEncoder().encode(msg), hexToBytes(pub)) ? 'valid' : 'invalid'
    } catch { return 'invalid' }
  }

  /** Buyer: accept a code someone sent you. */
  async importCode(code: string): Promise<Trade> {
    this.svc.accounts()
    const { body, sig } = decodeRequest(code)
    const mine = this.read().find(t => t.id === body.id); if (mine) return mine
    const t: Trade = { id: body.id, role: 'buyer', body, sig, sigStatus: await this.verifySig(body, sig), parties: {}, code: code.trim() }
    return this.put(t)
  }
  update(id: string, p: { buyer?: { receiveWallet: string; payFrom: string }; paymentTx?: string }): Trade {
    this.svc.accounts(); const t = this.get(id)
    if (p.buyer) { validateBuyer(t.body, p.buyer); t.parties.buyer = { receiveWallet: p.buyer.receiveWallet.trim(), payFrom: p.buyer.payFrom.trim() } }
    if (p.paymentTx !== undefined) t.parties.paymentTx = p.paymentTx.trim() || undefined
    return this.put(t)
  }
  /** Looks at the chain now: who owns the item, and does the entered payment transaction match? */
  async check(id: string): Promise<Trade> {
    this.svc.accounts(); const t = this.get(id)
    let owner: string | null = null, ownerError: string | undefined
    try { owner = await this.ports.itemOwner(t.body); if (!owner) ownerError = 'the item was not found on-chain' } catch (e) { ownerError = (e as Error).message.split('\n')[0].slice(0, 120) }
    let pay = null
    if (t.parties.paymentTx && t.parties.buyer) { try { pay = await this.ports.payment(t.body, t.parties.paymentTx, t.parties.buyer.payFrom) } catch (e) { pay = { ok: false, reason: `could not check right now (${(e as Error).message.split('\n')[0].slice(0, 80)})` } } }
    t.verdict = evaluate(t.body, t.parties, { owner, ownerError, payment: pay }); t.checkedAt = this.now()
    return this.put(t)
  }
}
void netFamily
