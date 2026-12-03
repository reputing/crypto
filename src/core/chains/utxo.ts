import * as btc from '@scure/btc-signer'
import { HDKey } from '@scure/bip32'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { NET_BY_KEY } from '../networks'
import { utxoNetwork } from '../wallet'

/**
 * UTXO (Bitcoin / Litecoin) transaction building for native SegWit (P2WPKH) accounts.
 * All amounts are integer satoshi-style base units (bigint). Floating point never decides what is signed.
 */
export interface Utxo { txid: string; vout: number; value: bigint; confirmed: boolean }
export const VB = { overhead: 10.5, input: 68, output: 31 }   // P2WPKH vbytes
export const dustThreshold = (feeRate: number) => BigInt(Math.ceil((VB.output + VB.input) * Math.max(feeRate, 3)))   // relay dust rule (3 sat/vB)
export const vsizeOf = (inputs: number, outputs: number) => Math.ceil(VB.overhead + inputs * VB.input + outputs * VB.output)
export const feeFor = (inputs: number, outputs: number, feeRate: number) => BigInt(Math.ceil(vsizeOf(inputs, outputs) * feeRate))

export class UtxoError extends Error {}
export interface Plan { inputs: Utxo[]; amount: bigint; fee: bigint; change: bigint; vsize: number; hasChange: boolean; sendMax: boolean }

/** Largest-first selection that prefers confirmed coins; handles dust change and send-max. */
export function planSpend(utxos: Utxo[], amount: bigint | 'max', feeRate: number): Plan {
  if (!(feeRate >= 1)) throw new UtxoError('Fee rate must be at least 1 sat/vB')
  const usable = [...utxos].sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || Number(b.value - a.value))
  if (!usable.length) throw new UtxoError('No spendable coins')
  const dust = dustThreshold(feeRate)
  if (amount === 'max') {
    const total = usable.reduce((s, u) => s + u.value, 0n); const fee = feeFor(usable.length, 1, feeRate)
    if (total - fee < dust) throw new UtxoError('The balance does not cover the network fee')
    return { inputs: usable, amount: total - fee, fee, change: 0n, vsize: vsizeOf(usable.length, 1), hasChange: false, sendMax: true }
  }
  if (amount < dust) throw new UtxoError(`Amount is below the dust limit (${dust} base units)`)
  const picked: Utxo[] = []; let sum = 0n
  for (const u of usable) {
    picked.push(u); sum += u.value
    const feeWithChange = feeFor(picked.length, 2, feeRate)
    if (sum >= amount + feeWithChange) {
      const change = sum - amount - feeWithChange
      if (change >= dust) return { inputs: picked, amount, fee: feeWithChange, change, vsize: vsizeOf(picked.length, 2), hasChange: true, sendMax: false }
    }
    const feeNoChange = feeFor(picked.length, 1, feeRate)
    if (sum >= amount + feeNoChange) { // leftover too small for a change output: it goes to the fee, and we say so
      return { inputs: picked, amount, fee: sum - amount, change: 0n, vsize: vsizeOf(picked.length, 1), hasChange: false, sendMax: false }
    }
  }
  throw new UtxoError('Insufficient balance for the amount plus network fee')
}

export function validateRecipient(netKey: string, address: string): string {
  const u = NET_BY_KEY[netKey]?.utxo; if (!u) throw new UtxoError('Unknown network')
  const a = address.trim()
  try { btc.Address(utxoNetwork(netKey)).decode(a) } catch { throw new UtxoError(`That is not a valid ${NET_BY_KEY[netKey].label} address`) }
  return a
}

export interface Built { hex: string; txid: string; vsize: number; fee: bigint; inputs: Utxo[]; outputs: { address: string; value: bigint }[] }
/** Builds, signs (BIP143 witness v0) and finalises the transaction. Inputs signal replace-by-fee (BIP125). */
export function buildAndSign(netKey: string, seed: Uint8Array, hdIndex: { path: string } | { privateKey: Uint8Array }, plan: Plan, to: string, changeAddress: string, rbf = true, expectFrom?: string): Built {
  const network = utxoNetwork(netKey)
  let priv: Uint8Array, pub: Uint8Array
  if ('privateKey' in hdIndex) { priv = hdIndex.privateKey; pub = secp256k1.getPublicKey(priv, true) } // imported key: no derivation
  else { const key = HDKey.fromMasterSeed(seed).derive(hdIndex.path); priv = key.privateKey!; pub = key.publicKey! }
  const me = btc.p2wpkh(pub, network)
  if (expectFrom && me.address !== expectFrom) throw new UtxoError('Key does not match the paying account')
  const tx = new btc.Transaction({ allowUnknownOutputs: false })
  for (const u of plan.inputs) tx.addInput({ txid: u.txid, index: u.vout, witnessUtxo: { script: me.script, amount: u.value }, sequence: rbf ? 0xfffffffd : 0xffffffff })
  tx.addOutputAddress(to, plan.amount, network)
  if (plan.hasChange) tx.addOutputAddress(changeAddress, plan.change, network)
  tx.sign(priv); tx.finalize()
  const outputs = [{ address: to, value: plan.amount }, ...(plan.hasChange ? [{ address: changeAddress, value: plan.change }] : [])]
  priv.fill(0)
  return { hex: tx.hex, txid: tx.id, vsize: tx.vsize, fee: plan.fee, inputs: plan.inputs, outputs }
}

/** esplora /fee-estimates: { "1": rate, "2": rate, ... }. Never below 1 sat/vB. */
export function pickFeeRate(est: Record<string, number>, speed: 'slow' | 'normal' | 'fast'): number {
  const target = speed === 'fast' ? 1 : speed === 'normal' ? 3 : 12
  const keys = Object.keys(est).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
  if (!keys.length) throw new UtxoError('Fee estimates are unavailable')
  const k = keys.find(x => x >= target) ?? keys[keys.length - 1]
  return Math.max(1, Math.ceil(est[String(k)] * 10) / 10)
}
