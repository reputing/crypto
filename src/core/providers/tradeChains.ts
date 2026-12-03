import { Address } from '@ton/core'
import { getAddress, parseAbi, parseEventLogs, type Hex } from 'viem'
import { getJson } from './pool'
import { evmClient } from './chains'
import { NET_BY_KEY } from '../networks'
import { cleanUsername, sameAddress, type PaymentResult, type TradeBody } from '../trade'

/** Read-only chain lookups for trade verification. Public indexers, no keys; only public item and transaction identifiers are sent. */
const TONAPI = 'https://tonapi.io/v2'
const sig = () => AbortSignal.timeout(15_000)
const friendly = (a: string) => Address.parse(a).toString({ bounceable: false })

export async function tonItemOwner(kind: 'ton-username' | 'ton-domain' | 'ton-nft', ref: string): Promise<string | null> {
  if (kind === 'ton-nft') {
    const j = await getJson(`${TONAPI}/nfts/${encodeURIComponent(ref.trim())}`, sig()).catch(e => { if (/404|not found/i.test(String(e.message))) return null; throw e })
    return j?.owner?.address ? friendly(j.owner.address) : null
  }
  const domain = kind === 'ton-username' ? `${cleanUsername(ref)}.t.me` : ref.trim().toLowerCase()
  const j = await getJson(`${TONAPI}/dns/${encodeURIComponent(domain)}`, sig()).catch(e => { if (/404|not found/i.test(String(e.message))) return null; throw e })
  return j?.item?.owner?.address ? friendly(j.item.owner.address) : null
}
const ERC721 = parseAbi(['function ownerOf(uint256 tokenId) view returns (address)'])
export async function evmItemOwner(net: string, contract: string, tokenId: string): Promise<string | null> {
  try { return getAddress((await evmClient(net).readContract({ address: getAddress(contract), abi: ERC721, functionName: 'ownerOf', args: [BigInt(tokenId)] })) as string) }
  catch (e) { if (/revert|nonexistent|invalid token|execution/i.test(String((e as Error).message))) return null; throw e }
}
export async function itemOwner(b: TradeBody): Promise<string | null> {
  const k = b.item.kind
  return k === 'evm-nft' ? evmItemOwner(b.item.network!, b.item.ref, b.item.tokenId!) : tonItemOwner(k, b.item.ref)
}
export async function tonPublicKey(address: string): Promise<string | null> {
  const j = await getJson(`${TONAPI}/accounts/${encodeURIComponent(address)}/publickey`, sig()).catch(() => null); return j?.public_key ?? null
}

// ---- payments
export async function tonPayment(hash: string, p: { from: string; to: string; amountBase: string; asset: string }): Promise<PaymentResult> {
  let ev = await getJson(`${TONAPI}/events/${hash}`, sig()).catch(() => null)
  if (!ev) { // the id Slint shows for TON is the wallet message hash: resolve it to the transaction first
    const tx = await getJson(`${TONAPI}/blockchain/messages/${hash}/transaction`, sig()).catch(() => null)
    if (tx?.hash) ev = await getJson(`${TONAPI}/events/${tx.hash}`, sig()).catch(() => null)
  }
  if (!ev) return { ok: false, reason: 'Transaction not found yet (it may still be pending, or the ID is wrong)' }
  if (ev.in_progress) return { ok: false, reason: 'The transaction is still being processed' }
  for (const a of ev.actions ?? []) {
    if (a.status !== 'ok') continue
    if (p.asset === 'native' && a.type === 'TonTransfer') {
      const t = a.TonTransfer, amount = BigInt(t.amount)
      if (sameAddress('ton', t.sender.address, p.from) && sameAddress('ton', t.recipient.address, p.to) && amount >= BigInt(p.amountBase)) return { ok: true, from: friendly(t.sender.address), to: friendly(t.recipient.address), amountBase: amount.toString(), at: ev.timestamp * 1000 }
    }
    if (p.asset !== 'native' && a.type === 'JettonTransfer') {
      const t = a.JettonTransfer, amount = BigInt(t.amount)
      if (t.sender && sameAddress('ton', t.sender.address, p.from) && t.recipient && sameAddress('ton', t.recipient.address, p.to) && sameAddress('ton', t.jetton.address, p.asset) && amount >= BigInt(p.amountBase)) return { ok: true, from: friendly(t.sender.address), to: friendly(t.recipient.address), amountBase: amount.toString(), at: ev.timestamp * 1000 }
    }
  }
  return { ok: false, reason: 'No transfer in that transaction matches the agreed sender, receiver, asset and amount' }
}
const TRANSFER = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
export async function evmPayment(net: string, hash: string, p: { from: string; to: string; amountBase: string; asset: string }): Promise<PaymentResult> {
  if (!NET_BY_KEY[net] || NET_BY_KEY[net].family !== 'evm') return { ok: false, reason: 'Unknown payment network' }
  const c = evmClient(net)
  const receipt = await c.getTransactionReceipt({ hash: hash as Hex }).catch(() => null)
  if (!receipt) return { ok: false, reason: 'Transaction not found yet (it may still be pending, or the ID is wrong)' }
  if (receipt.status !== 'success') return { ok: false, reason: 'That transaction failed on the network' }
  const at = Number((await c.getBlock({ blockNumber: receipt.blockNumber })).timestamp) * 1000
  if (p.asset === 'native') {
    const tx = await c.getTransaction({ hash: hash as Hex })
    if (tx.from.toLowerCase() === p.from.toLowerCase() && tx.to?.toLowerCase() === p.to.toLowerCase() && tx.value >= BigInt(p.amountBase)) return { ok: true, from: getAddress(tx.from), to: getAddress(tx.to!), amountBase: tx.value.toString(), at }
    return { ok: false, reason: 'That transaction is not a matching direct payment (check sender, receiver and amount)' }
  }
  for (const l of parseEventLogs({ abi: TRANSFER, logs: receipt.logs, eventName: 'Transfer' })) {
    if (l.address.toLowerCase() === p.asset.toLowerCase() && l.args.from.toLowerCase() === p.from.toLowerCase() && l.args.to.toLowerCase() === p.to.toLowerCase() && l.args.value >= BigInt(p.amountBase)) return { ok: true, from: l.args.from, to: l.args.to, amountBase: l.args.value.toString(), at }
  }
  return { ok: false, reason: 'No token transfer in that transaction matches the agreed sender, receiver, token and amount' }
}
export const payment = (b: TradeBody, hash: string, payFrom: string) => {
  const p = { from: payFrom, to: b.seller.payTo, amountBase: b.price.amountBase, asset: b.price.asset }
  return b.price.network === 'ton' ? tonPayment(hash.trim(), p) : evmPayment(b.price.network, hash.trim(), p)
}
