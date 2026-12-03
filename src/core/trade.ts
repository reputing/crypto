import { Address } from '@ton/core'
import { getAddress, isAddress } from 'viem'
import { itemFamily, netFamily, type ItemKind } from './tradeKinds'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

/**
 * Peer-to-peer trade requests. Slint never holds either side's assets: it records the agreed trade, and verifies on-chain
 *  (1) who owns the item (a Telegram username, a TON NFT/domain, an Ethereum NFT) and (2) that the payment arrived.
 * A request is a shareable code; the seller can sign it with the wallet that holds the item.
 */
export interface TradeItem { kind: ItemKind; ref: string; network?: string; tokenId?: string; label: string }   // evm-nft: ref = contract address, network = EVM network key
export interface TradePrice { network: string; asset: 'native' | string; symbol: string; decimals: number; amountBase: string }   // asset: 'native' or token contract/master
export interface TradeBody {
  v: 1; id: string; createdAt: number; item: TradeItem; price: TradePrice
  seller: { itemWallet: string; payTo: string }
  note?: string
}
export interface TradeSignature { address: string; family: 'evm' | 'ton'; signature: string }
export interface TradeParties { buyer?: { receiveWallet: string; payFrom: string }; paymentTx?: string }
export class TradeError extends Error {}

export { itemFamily, netFamily, type ItemKind }

export function validAddress(family: 'ton' | 'evm', a: string): boolean {
  try { if (family === 'evm') return isAddress(a.trim(), { strict: false }); Address.parse(a.trim()); return true } catch { return false }
}
export function sameAddress(family: 'ton' | 'evm', a: string, b: string): boolean {
  try { return family === 'evm' ? getAddress(a) === getAddress(b) : Address.parse(a).equals(Address.parse(b)) } catch { return false }
}
export const cleanUsername = (s: string) => s.trim().replace(/^@/, '').replace(/\.t\.me$/i, '').toLowerCase()

/** Checks a request for obvious mistakes before it is shared or accepted. */
export function validateBody(b: TradeBody): TradeBody {
  if (b?.v !== 1 || typeof b.id !== 'string' || !b.item || !b.price || !b.seller) throw new TradeError('That is not a Slint trade request')
  const it = b.item
  if (!['ton-username', 'ton-domain', 'ton-nft', 'evm-nft'].includes(it.kind)) throw new TradeError('Unknown item type')
  if (it.kind === 'ton-username' && !/^[a-z][a-z0-9_]{3,31}$/.test(cleanUsername(it.ref))) throw new TradeError('That is not a valid Telegram username')
  if (it.kind === 'ton-domain' && !/^[a-z0-9-]{4,126}\.ton$/i.test(it.ref.trim())) throw new TradeError('Enter a .ton domain such as name.ton')
  if (it.kind === 'ton-nft' && !validAddress('ton', it.ref)) throw new TradeError('That is not a valid TON NFT address')
  if (it.kind === 'evm-nft' && (!validAddress('evm', it.ref) || !it.network || !/^\d{1,78}$/.test(it.tokenId ?? ''))) throw new TradeError('An Ethereum NFT needs a contract address, a network and a token ID')
  const fam = itemFamily(it.kind)
  if (!validAddress(fam, b.seller.itemWallet)) throw new TradeError('The seller wallet (holding the item) is not a valid address')
  const pf = netFamily(b.price.network)
  if (!validAddress(pf, b.seller.payTo)) throw new TradeError('The seller payment address is not valid for the payment network')
  if (!/^\d{1,40}$/.test(b.price.amountBase) || BigInt(b.price.amountBase) <= 0n) throw new TradeError('The price must be greater than zero')
  if (b.price.asset !== 'native' && !validAddress(pf, b.price.asset)) throw new TradeError('The payment token is not a valid address')
  return b
}
export function validateBuyer(b: TradeBody, p: NonNullable<TradeParties['buyer']>) {
  if (!validAddress(itemFamily(b.item.kind), p.receiveWallet)) throw new TradeError('The wallet that receives the item is not a valid address')
  if (!validAddress(netFamily(b.price.network), p.payFrom)) throw new TradeError('The wallet that pays is not a valid address for the payment network')
}

// ---- shareable code
const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
export const canonical = (b: TradeBody) => JSON.stringify({ v: b.v, id: b.id, createdAt: b.createdAt, item: b.item, price: b.price, seller: b.seller, note: b.note ?? null })
export const signingMessage = (b: TradeBody) => `Slint trade request v1\n${bytesToHex(sha256(new TextEncoder().encode(canonical(b))))}`
export function encodeRequest(body: TradeBody, sig?: TradeSignature): string { return 'slinttrade1.' + b64u(JSON.stringify({ body, sig: sig ?? null })) }
export function decodeRequest(code: string): { body: TradeBody; sig: TradeSignature | null } {
  const m = /^slinttrade1\.([A-Za-z0-9_-]+)$/.exec(code.trim()); if (!m) throw new TradeError('That is not a Slint trade code')
  try { const j = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); return { body: validateBody(j.body), sig: j.sig ?? null } }
  catch (e) { throw e instanceof TradeError ? e : new TradeError('That trade code is damaged') }
}

// ---- verdict
export interface Observed { owner: string | null; ownerError?: string; payment: PaymentResult | null }
export interface PaymentResult { ok: boolean; reason?: string; from?: string; to?: string; amountBase?: string; at?: number }
export type TradeStage = 'waiting' | 'item-moved' | 'paid' | 'completed' | 'warning'
export interface Verdict { stage: TradeStage; itemWith: 'seller' | 'buyer' | 'other' | 'unknown'; paid: boolean; lines: string[] }
export function evaluate(b: TradeBody, parties: TradeParties, o: Observed): Verdict {
  const fam = itemFamily(b.item.kind); const lines: string[] = []
  let itemWith: Verdict['itemWith'] = 'unknown'
  if (o.owner) itemWith = sameAddress(fam, o.owner, b.seller.itemWallet) ? 'seller' : parties.buyer && sameAddress(fam, o.owner, parties.buyer.receiveWallet) ? 'buyer' : 'other'
  const paid = !!o.payment?.ok
  if (o.ownerError) lines.push(`Could not read the item owner right now: ${o.ownerError}`)
  if (itemWith === 'seller') lines.push('The item is still in the seller\'s wallet.')
  if (itemWith === 'buyer') lines.push('The item is now in the buyer\'s wallet.')
  if (itemWith === 'other') lines.push('WARNING: the item is in neither the seller\'s nor the buyer\'s wallet. Do not send anything until this is explained.')
  if (o.payment) lines.push(o.payment.ok ? 'The payment was found on-chain and matches the agreed price and wallets.' : `Payment not accepted: ${o.payment.reason}`)
  else lines.push(parties.paymentTx ? 'Checking the payment…' : 'No payment transaction has been entered yet.')
  const stage: TradeStage = itemWith === 'other' ? 'warning' : itemWith === 'buyer' && paid ? 'completed' : itemWith === 'buyer' ? 'item-moved' : paid ? 'paid' : 'waiting'
  return { stage, itemWith, paid, lines }
}
