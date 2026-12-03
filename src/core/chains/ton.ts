import { Address, beginCell, Cell, external, internal, SendMode, storeMessage, toNano } from '@ton/core'
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton'
import type { TonVariant } from '../wallet'

/**
 * TON transfers: Toncoin and jettons (TON-network tokens such as USDT on TON, or the wETH you may have been sent).
 * A jetton transfer is a message to YOUR jetton wallet contract, which then moves the tokens; ~0.05 TON is attached to
 * pay for that (the unused part is returned to you).
 */
export class TonError extends Error {}
export const JETTON_GAS = toNano('0.05')
export const NATIVE_FEE_ESTIMATE = toNano('0.01')
export const JETTON_TRANSFER_OP = 0xf8a7ea5

export const parseDest = (addr: string, env: 'mainnet' | 'testnet') => {
  let p: ReturnType<typeof Address.parseFriendly>; try { p = Address.parseFriendly(addr.trim()) } catch { throw new TonError('That is not a valid TON address') }
  if (p.isTestOnly !== (env === 'testnet')) throw new TonError(`This is a ${p.isTestOnly ? 'test network' : 'main network'} TON address`)
  return p
}
export const walletFor = (variant: TonVariant, publicKey: Uint8Array, env: 'mainnet' | 'testnet') => variant === 'v5r1'
  ? WalletContractV5R1.create({ workchain: 0, publicKey: Buffer.from(publicKey), walletId: env === 'testnet' ? { networkGlobalId: -3 } : undefined })
  : WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(publicKey) })

export interface TonSend {
  variant: TonVariant; env: 'mainnet' | 'testnet'; publicKey: Uint8Array; secretKey: Uint8Array; seqno: number
  to: string; amount: bigint; max?: boolean; comment?: string
  jetton?: { walletAddress: string; forwardTon?: bigint }   // our jetton wallet for this token
  raw?: { to: string; value: bigint; body: Cell; bounce?: boolean }   // an already-built message (e.g. a DEX swap) instead of a simple transfer
  validForSeconds?: number; now?: number
}
export interface TonBuilt { boc: string; messageHash: string; from: string; to: string; attachedTon: bigint; mode: number; bounce: boolean; seqno: number; validUntil: number }

export function jettonBody(amount: bigint, dest: Address, responseTo: Address, forwardTon: bigint, comment?: string): Cell {
  const forward = comment ? beginCell().storeUint(0, 32).storeStringTail(comment).endCell() : null
  const b = beginCell().storeUint(JETTON_TRANSFER_OP, 32).storeUint(0, 64).storeCoins(amount).storeAddress(dest).storeAddress(responseTo).storeBit(0).storeCoins(forwardTon)
  return forward ? b.storeBit(1).storeRef(forward).endCell() : b.storeBit(0).endCell()
}

export function buildTonTransfer(t: TonSend): TonBuilt {
  if (!t.raw && t.amount <= 0n && !t.max) throw new TonError('Amount must be greater than zero')
  const dest = t.raw ? null : parseDest(t.to, t.env)
  const wallet = walletFor(t.variant, t.publicKey, t.env)
  const validUntil = Math.floor((t.now ?? Date.now()) / 1000) + (t.validForSeconds ?? 180)
  let body: Cell | undefined, to: Address, value: bigint, bounce: boolean, mode = SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS
  if (t.raw) { to = Address.parse(t.raw.to); value = t.raw.value; bounce = t.raw.bounce ?? true; body = t.raw.body }
  else if (t.jetton) {
    to = Address.parse(t.jetton.walletAddress); value = JETTON_GAS; bounce = true
    body = jettonBody(t.amount, dest!.address, wallet.address, t.jetton.forwardTon ?? 1n, t.comment)
  } else {
    to = dest!.address; bounce = dest!.isBounceable
    if (t.max) { value = 0n; mode = SendMode.CARRY_ALL_REMAINING_BALANCE } else value = t.amount
    if (t.comment) body = beginCell().storeUint(0, 32).storeStringTail(t.comment).endCell()
  }
  const msg = internal({ to, value, bounce, body })
  const transfer = t.variant === 'v5r1'
    ? (wallet as WalletContractV5R1).createTransfer({ seqno: t.seqno, secretKey: Buffer.from(t.secretKey), messages: [msg], sendMode: mode, timeout: validUntil, authType: 'external' })
    : (wallet as WalletContractV4).createTransfer({ seqno: t.seqno, secretKey: Buffer.from(t.secretKey), messages: [msg], sendMode: mode, timeout: validUntil })
  const ext = beginCell().store(storeMessage(external({ to: wallet.address, init: t.seqno === 0 ? wallet.init : undefined, body: transfer }))).endCell()
  return { boc: ext.toBoc().toString('base64'), messageHash: ext.hash().toString('hex'), from: wallet.address.toString({ bounceable: false, testOnly: t.env === 'testnet' }), to: to.toString({ testOnly: t.env === 'testnet' }), attachedTon: value, mode, bounce, seqno: t.seqno, validUntil }
}
