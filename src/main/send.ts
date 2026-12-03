import { randomUUID } from 'node:crypto'
import { getAddress, parseAbi, type Hex } from 'viem'
import type { Env, SendReview } from '../shared/types'
import { parseUnits } from '../core/amounts'
import { EVM_TOKENS } from '../core/tokens'
import { derivePrivateKey } from '../core/wallet'
import { EVM_CHAINS, prepareEvm, receiptStatus, signEvm, type Asset, type EvmClient, type UnsignedEvm } from '../core/chains/evm'
import { EXPLORER } from '../core/providers/chains'
import type { WalletService } from './service'
import type { ActivityService } from './activity'

const BAL = parseAbi(['function balanceOf(address) view returns (uint256)'])
const REVIEW_TTL = 2 * 60_000
const ser = (tx: UnsignedEvm) => JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

interface Stored { review: SendReview; tx: Readonly<UnsignedEvm>; digest: string; accountId: string; asset: Asset; env: Env; state: 'ready' | 'submitting' | 'done' | 'invalid' }

/**
 * Prepare -> review -> confirm. The renderer only ever holds a review id.
 * Confirm signs the exact frozen payload that was shown, once, and only while the vault is unlocked.
 */
export class SendService {
  private reviews = new Map<string, Stored>()
  constructor(private svc: WalletService, private activity: ActivityService, private clientFor: (env: Env) => EvmClient, private now = () => Date.now()) {}

  invalidateAll() { for (const r of this.reviews.values()) if (r.state === 'ready') r.state = 'invalid'; this.reviews.clear() }

  resolveAsset(assetId: string): { env: Env; asset: Asset } {
    const [chain, env, id] = assetId.split(':')
    if (chain !== 'evm' || (env !== 'mainnet' && env !== 'testnet')) throw new Error('Sending is available for Ethereum-network assets in this build')
    if (id === 'native') return { env, asset: { kind: 'native' } }
    const t = EVM_TOKENS.find(x => x.network === env && x.address.toLowerCase() === id.toLowerCase())
    if (!t) throw new Error('Unknown asset')
    return { env, asset: { kind: 'erc20', contract: t.address, symbol: t.symbol, decimals: t.decimals } }
  }

  async prepare(p: { accountId: string; assetId: string; to: string; amount: string }): Promise<SendReview> {
    const acct = this.svc._account(p.accountId) // throws LOCKED / Unknown account
    if (acct.kind !== 'hd') throw new Error('Watch-only accounts cannot sign')
    if (acct.family !== 'evm') throw new Error('Select an Ethereum account')
    const { env, asset } = this.resolveAsset(p.assetId)
    if (acct.network !== env) throw new Error('Account and asset are on different networks')
    const chain = EVM_CHAINS[env]
    const decimals = asset.kind === 'native' ? 18 : asset.decimals
    const symbol = asset.kind === 'native' ? chain.symbol : asset.symbol
    const client = this.clientFor(env)
    const amount = p.amount === 'max' ? 'max' as const : parseUnits(p.amount, decimals)
    const prep = await prepareEvm(client, chain, acct.address, p.to, asset, amount)
    let remaining: bigint
    if (asset.kind === 'native') remaining = prep.nativeBalance - prep.amountBase - prep.maxFeeWei
    else remaining = ((await client.readContract({ address: asset.contract as Hex, abi: BAL, functionName: 'balanceOf', args: [getAddress(acct.address)] })) as bigint) - prep.amountBase
    if (remaining < 0n) throw new Error('Insufficient balance')
    const tx = Object.freeze({ ...prep.tx })
    const review: SendReview = {
      id: randomUUID(), expiresAt: this.now() + REVIEW_TTL,
      account: { id: acct.id, name: acct.name, address: acct.address },
      chainLabel: chain.name, env, chainId: chain.chainId, to: getAddress(p.to.trim()), symbol, contract: asset.kind === 'erc20' ? asset.contract : undefined,
      amountBase: prep.amountBase.toString(), decimals,
      fee: { symbol: chain.symbol, maxFeeBase: prep.maxFeeWei.toString(), decimals: 18, gas: tx.gas.toString(), maxFeePerGasGwei: (Number(tx.maxFeePerGas) / 1e9).toFixed(2) },
      remainingBase: remaining.toString(), remainingSymbol: symbol, nonce: tx.nonce, simulation: prep.simulation
    }
    this.reviews.set(review.id, { review, tx, digest: ser(tx), accountId: acct.id, asset, env, state: 'ready' })
    return review
  }

  cancel(id: string) { const r = this.reviews.get(id); if (r) { r.state = 'invalid'; this.reviews.delete(id) } }

  async confirm(id: string): Promise<{ hash: string; explorerUrl: string }> {
    const r = this.reviews.get(id)
    if (!r) throw new Error('This review is no longer valid. Review the transaction again.')
    // Synchronous state flip first: duplicate IPC delivery or a double click can never sign twice.
    if (r.state !== 'ready') throw new Error(r.state === 'submitting' || r.state === 'done' ? 'This transaction was already submitted' : 'This review is no longer valid')
    r.state = 'submitting'
    try {
      if (this.now() > r.review.expiresAt) throw new Error('Review expired. Review the transaction again.')
      const acct = this.svc._account(r.accountId) // throws LOCKED if the session ended
      if (ser(r.tx) !== r.digest) throw new Error('Payload changed after review')
      const client = this.clientFor(r.env)
      // Re-check funds and nonce right before signing.
      const [bal, nonce] = await Promise.all([client.getBalance({ address: acct.address as Hex }), client.getTransactionCount({ address: acct.address as Hex, blockTag: 'pending' })])
      if (nonce !== r.tx.nonce) throw new Error('Account activity changed since review (nonce). Review again.')
      const native = r.asset.kind === 'native' ? r.tx.value : 0n
      if (bal < native + r.tx.gas * r.tx.maxFeePerGas) throw new Error('Balance no longer covers amount and fee')
      const key = derivePrivateKey(this.svc._seed(), 'evm', acct.network, acct.index)
      let signed: { raw: Hex; hash: Hex }
      try { signed = await signEvm(key, r.tx as UnsignedEvm) } finally { key.fill(0) }
      // Persist BEFORE broadcast so an ambiguous failure can be reconciled by hash.
      const rv = r.review
      this.activity.addLocal({ hash: signed.hash, accountId: acct.id, chain: 'evm', env: r.env, to: rv.to, symbol: rv.symbol, contract: rv.contract, amountBase: rv.amountBase, decimals: rv.decimals,
        dp: r.asset.kind === 'native' ? 8 : (EVM_TOKENS.find(t => t.address === (r.asset as any).contract)?.dp ?? 4), createdAt: this.now(), status: 'pending', nonce: r.tx.nonce })
      try { await client.sendRawTransaction({ serializedTransaction: signed.raw }) }
      catch (e) {
        let s: string = 'notfound'
        try { s = await receiptStatus(client, signed.hash) } catch { /* provider still down */ }
        if (s === 'notfound') { this.activity.setStatus(signed.hash, 'unknown'); r.state = 'done'
          throw new Error(`Broadcast result is unknown (${(e as Error).message.split('\n')[0]}). Hash ${signed.hash}. Slint will check it automatically; do not resend until it resolves.`) }
        // found on chain or in mempool: it did go out
      }
      r.state = 'done'
      return { hash: signed.hash, explorerUrl: `${EXPLORER.evm[r.env]}/tx/${signed.hash}` }
    } catch (e) { if (r.state === 'submitting') r.state = 'invalid'; throw e }
    finally { if ((r.state as string) !== 'ready') this.reviews.delete(id) }
  }
}
