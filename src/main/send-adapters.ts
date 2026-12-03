import { getAddress, parseAbi, type Hex } from 'viem'
import { Address } from '@ton/core'
import type { Env, SendReview } from '../shared/types'
import { NET_BY_KEY, type NetDef } from '../core/networks'
import { parseUnits } from '../core/amounts'
import { findToken } from '../core/tokens'
import { utxoPath } from '../core/wallet'
import { HttpError } from '../core/providers/pool'
import { RpcFailure, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, esplora, pools, solRpc, tonBalances, tonSendBoc, tonV2, tonV3 } from '../core/providers/chains'
import { postText } from '../core/providers/pool'
import { evmChainOf, prepareEvm, receiptStatus, scaleEvmFees, signEvm, type Asset, type EvmClient, type UnsignedEvm } from '../core/chains/evm'
import { UtxoError, buildAndSign, feeFor, pickFeeRate, planSpend, validateRecipient, type Utxo } from '../core/chains/utxo'
import { SolanaError, buildTransfer, deriveAta, isValidSolAddress, mintExtensionProblem, signAndSerialize } from '../core/chains/solana'
import { JETTON_GAS, NATIVE_FEE_ESTIMATE, TonError, buildTonTransfer, parseDest } from '../core/chains/ton'
import { tonKeyPair } from '../core/wallet'
import { NFT_ABI, encodeEvmNftTransfer, tonNftTransferBody } from '../core/nft'
import type { AccountMeta } from './service'
import type { LocalTx } from './activity'

/** Chain I/O, injectable so tests never touch a network. */
export interface Ports {
  esplora<T>(net: string, path: string): Promise<T>
  esploraPost(net: string, path: string, text: string): Promise<string>
  sol(net: string, method: string, params: unknown[]): Promise<any>
  tonInfo(net: string, address: string): Promise<{ seqno: number; state: string }>
  tonBalances(net: string, owner: string): ReturnType<typeof tonBalances>
  tonSendBoc(net: string, boc: string): Promise<unknown>
  tonMessage(net: string, hash: string): Promise<'confirmed' | 'failed' | 'notfound'>
}
export const realPorts: Ports = {
  esplora: (net, path) => esplora(net, path),
  esploraPost: (net, path, text) => pools.get(net).run((u, s) => postText(`${u}${path}`, text, s)),
  sol: (net, m, p) => solRpc(net, m, p),
  tonInfo: async (net, address) => { const r: any = await tonV2(net, 'getWalletInformation', { address }); return { seqno: Number(r.seqno ?? 0), state: String(r.account_state ?? 'uninitialized') } },
  tonBalances: (net, owner) => tonBalances(net, owner),
  tonSendBoc: (net, boc) => tonSendBoc(net, boc),
  tonMessage: async (net, hash) => {
    const r: any = await tonV3(net, 'transactionsByMessage', { msg_hash: hash, direction: 'in', limit: '1' })
    const tx = r?.transactions?.[0]; if (!tx) return 'notfound'
    return tx.description?.aborted || tx.description?.compute_ph?.success === false ? 'failed' : 'confirmed'
  }
}

/** Thrown by broadcast() when the network definitely refused the transaction (it was not sent). */
export class Rejected extends Error {}
export type TxState = 'confirmed' | 'failed' | 'pending' | 'notfound'
export interface Signed { hash: string; local: Omit<LocalTx, 'createdAt' | 'status'>; broadcast(): Promise<void>; lookup(): Promise<TxState>; afterSent?: () => void }
export interface PreparedTx { review: Omit<SendReview, 'id' | 'expiresAt'>; guard(): Promise<void>; sign(): Promise<Signed> }
export type SendSpeed = 'slow' | 'normal' | 'fast'
export interface PrepareParams { accountId: string; assetId: string; to: string; amount: string; speed?: SendSpeed; memo?: string }
export interface TokenRef { address: string; symbol: string; decimals: number; dp?: number }
export interface Ctx {
  ports: Ports; clientFor: (net: string) => EvmClient; seed: (accountId: string) => Uint8Array; key: (accountId: string) => Uint8Array
  customTokens: () => { net: string; address: string; symbol: string; decimals: number }[]; now: () => number
}

const BAL = parseAbi(['function balanceOf(address) view returns (uint256)'])
const ser = (tx: UnsignedEvm) => JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
const acctRef = (a: AccountMeta) => ({ id: a.id, name: a.name, address: a.address })
/** A 4xx (other than 429) from a broadcast endpoint is a refusal, not an ambiguous failure. */
export const refusal = (e: unknown): Rejected | null => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429 ? new Rejected(cleanReason(e.message)) : null
const cleanReason = (m: string) => m.replace(/^HTTP \d+ from \S+/, '').trim().slice(0, 200) || 'The network refused this transaction'
const base = (n: NetDef, a: AccountMeta) => ({ family: n.family, network: n.key, networkLabel: n.label, env: n.env as Env, account: acctRef(a) })

// ================================================================= EVM
export async function prepEvm(c: Ctx, p: PrepareParams, acct: AccountMeta, n: NetDef, token?: TokenRef): Promise<PreparedTx> {
  const chain = evmChainOf(n.key)
  const asset: Asset = token ? { kind: 'erc20', contract: token.address, symbol: token.symbol, decimals: token.decimals } : { kind: 'native' }
  const decimals = asset.kind === 'native' ? 18 : asset.decimals
  const symbol = asset.kind === 'native' ? chain.symbol : asset.symbol
  const client = c.clientFor(n.key)
  const amount = p.amount === 'max' ? 'max' as const : parseUnits(p.amount, decimals)
  const prep = await prepareEvm(client, chain, acct.address, p.to, asset, amount, p.speed ?? 'normal')
  let remaining: bigint
  if (asset.kind === 'native') remaining = prep.nativeBalance - prep.amountBase - prep.maxFeeWei
  else remaining = ((await client.readContract({ address: asset.contract as Hex, abi: BAL, functionName: 'balanceOf', args: [getAddress(acct.address)] })) as bigint) - prep.amountBase
  if (remaining < 0n) throw new Error('Insufficient balance')
  const tx = Object.freeze({ ...prep.tx }); const digest = ser(tx)
  const gwei = (Number(tx.maxFeePerGas) / 1e9).toFixed(2)
  const review = {
    ...base(n, acct), to: getAddress(p.to.trim()), symbol, contract: asset.kind === 'erc20' ? asset.contract : undefined, amountBase: prep.amountBase.toString(), decimals,
    fees: [{ label: 'Network fee (max)', amountBase: prep.maxFeeWei.toString(), decimals: 18, symbol: chain.symbol, note: `${tx.gas} gas × up to ${gwei} gwei` }],
    remaining: { amountBase: remaining.toString(), decimals, symbol },
    lines: [{ label: 'Nonce', value: String(tx.nonce) }, { label: 'Fee speed', value: p.speed ?? 'normal' }], warnings: [] as string[], simulation: prep.simulation, chainId: chain.chainId, nonce: tx.nonce
  }
  return {
    review,
    async guard() {
      const [bal, nonce] = await Promise.all([client.getBalance({ address: acct.address as Hex }), client.getTransactionCount({ address: acct.address as Hex, blockTag: 'pending' })])
      if (nonce !== tx.nonce) throw new Error('Account activity changed since review (nonce). Review again.')
      const native = asset.kind === 'native' ? tx.value : 0n
      if (bal < native + tx.gas * tx.maxFeePerGas) throw new Error('Balance no longer covers amount and fee')
    },
    async sign() {
      if (ser(tx) !== digest) throw new Error('Payload changed after review')
      const key = c.key(acct.id)
      let s: { raw: Hex; hash: Hex }
      try { s = await signEvm(key, tx as UnsignedEvm) } finally { key.fill(0) }
      return {
        hash: s.hash, lookup: () => receiptStatus(client, s.hash),
        broadcast: async () => { await client.sendRawTransaction({ serializedTransaction: s.raw }) },
        local: { hash: s.hash, accountId: acct.id, network: n.key, chain: 'evm', env: n.env, to: review.to, symbol, contract: review.contract, amountBase: review.amountBase, decimals,
          dp: asset.kind === 'native' ? 8 : (findToken(n.key, asset.contract)?.dp ?? 4), nonce: tx.nonce,
          params: { to: tx.to, value: tx.value.toString(), data: tx.data, gas: tx.gas.toString(), maxFeePerGas: tx.maxFeePerGas.toString(), maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString() } }
      }
    }
  }
}

// ================================================================= UTXO (Bitcoin, Litecoin)
async function feeEstimates(ports: Ports, net: string): Promise<Record<string, number>> {
  try { const e = await ports.esplora<Record<string, number>>(net, '/fee-estimates'); if (e && Object.keys(e).length) return e } catch { /* some indexers only serve the mempool-style endpoint */ }
  try {
    const r = await ports.esplora<{ fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number }>(net, '/v1/fees/recommended')
    return { '1': r.fastestFee, '3': r.halfHourFee, '6': r.hourFee, '24': r.economyFee }
  } catch { throw new UtxoError('Fee estimates are unavailable right now. Try again in a moment.') }
}
const readUtxos = async (ports: Ports, net: string, address: string): Promise<Utxo[]> =>
  (await ports.esplora<any[]>(net, `/address/${address}/utxo`)).map(u => ({ txid: String(u.txid), vout: Number(u.vout), value: BigInt(u.value), confirmed: !!u.status?.confirmed }))
const MAX_SANE_RATE = 2000

export async function prepUtxo(c: Ctx, p: PrepareParams, acct: AccountMeta, n: NetDef): Promise<PreparedTx> {
  const to = validateRecipient(n.key, p.to)
  const [utxos, est] = await Promise.all([readUtxos(c.ports, n.key, acct.address), feeEstimates(c.ports, n.key)])
  const speed = p.speed ?? 'normal'; const rate = pickFeeRate(est, speed)
  if (rate > MAX_SANE_RATE) throw new UtxoError('The fee estimate looks abnormal. Try again later.')
  const plan = planSpend(utxos, p.amount === 'max' ? 'max' : parseUnits(p.amount, 8), rate)
  const total = utxos.reduce((s, u) => s + u.value, 0n)
  const remaining = total - plan.amount - plan.fee
  const warnings: string[] = []
  if (plan.inputs.some(u => !u.confirmed)) warnings.push('Some coins being spent are still unconfirmed.')
  if (!plan.hasChange && !plan.sendMax) warnings.push(`The ${(plan.fee - feeFor(plan.inputs.length, 1, rate)).toString()} base units left over are too small for a change output and go to the network fee.`)
  if (plan.fee * 10n > plan.amount) warnings.push('The network fee is more than 10% of the amount being sent.')
  const review = {
    ...base(n, acct), to, symbol: n.native.symbol, amountBase: plan.amount.toString(), decimals: 8,
    fees: [{ label: 'Network fee', amountBase: plan.fee.toString(), decimals: 8, symbol: n.native.symbol, note: `${rate} sat/vB · ${plan.vsize} vB · ${speed}` }],
    remaining: { amountBase: remaining.toString(), decimals: 8, symbol: n.native.symbol },
    lines: [{ label: 'Coins spent', value: String(plan.inputs.length) }, { label: 'Change', value: plan.hasChange ? `${plan.change} base units back to this account` : 'none' }, { label: 'Replaceable (RBF)', value: 'yes' }],
    warnings, simulation: { status: 'none' as const }
  }
  const path = acct.path ?? utxoPath(acct.family as 'bitcoin' | 'litecoin', acct.network, acct.index)
  return {
    review,
    async guard() {
      const now = await readUtxos(c.ports, n.key, acct.address)
      for (const u of plan.inputs) if (!now.some(x => x.txid === u.txid && x.vout === u.vout && x.value === u.value)) throw new Error('Your coins changed since review. Review the transaction again.')
    },
    async sign() {
      const built = acct.kind === 'imported'
        ? buildAndSign(n.key, new Uint8Array(0), { privateKey: c.key(acct.id) }, plan, to, acct.address, true, acct.address)   // imported key: sign with it directly
        : buildAndSign(n.key, c.seed(acct.id), { path }, plan, to, acct.address, true, acct.address)
      return {
        hash: built.txid,
        lookup: async () => { try { const st: any = await c.ports.esplora(n.key, `/tx/${built.txid}/status`); return st?.confirmed ? 'confirmed' : 'pending' } catch (e) { if (e instanceof HttpError && e.status === 404) return 'notfound'; throw e } },
        broadcast: async () => {
          let id: string
          try { id = (await c.ports.esploraPost(n.key, '/tx', built.hex)).trim() } catch (e) { throw refusal(e) ?? e }
          if (id && id !== built.txid) throw new Error('The provider returned a different transaction id than the one signed')
        },
        local: { hash: built.txid, accountId: acct.id, network: n.key, chain: n.family, env: n.env, to, symbol: n.native.symbol, amountBase: plan.amount.toString(), decimals: 8, dp: 8 }
      }
    }
  }
}

// ================================================================= Solana
const SPL_ACCOUNT_BYTES = { token: 165, 'token-2022': 170 }
export async function prepSolana(c: Ctx, p: PrepareParams, acct: AccountMeta, n: NetDef, token?: TokenRef): Promise<PreparedTx> {
  const sol = (m: string, params: unknown[]) => c.ports.sol(n.key, m, params)
  const to = p.to.trim()
  if (!isValidSolAddress(to)) throw new SolanaError('That is not a valid Solana address')
  const [bh, balR, toInfo, rent0] = await Promise.all([
    sol('getLatestBlockhash', [{ commitment: 'confirmed' }]), sol('getBalance', [acct.address, { commitment: 'confirmed' }]),
    sol('getAccountInfo', [to, { encoding: 'jsonParsed', commitment: 'confirmed' }]), sol('getMinimumBalanceForRentExemption', [0])
  ])
  const lamports = BigInt(balR.value), minRent = BigInt(rent0), recipientOwner: string | undefined = toInfo?.value?.owner
  if (recipientOwner === TOKEN_PROGRAM || recipientOwner === TOKEN_2022_PROGRAM) throw new SolanaError('That address is a token account, not a wallet. Paste the recipient’s wallet address instead.')
  const warnings: string[] = []
  if (toInfo?.value && recipientOwner !== '11111111111111111111111111111111') warnings.push('The recipient is a program-owned account, not an ordinary wallet.')
  const feeOf = async (tx: ReturnType<typeof buildTransfer>) => {
    const r = await sol('getFeeForMessage', [Buffer.from(tx.serializeMessage()).toString('base64'), { commitment: 'confirmed' }]).catch(() => null)
    return BigInt(r?.value ?? 5000)
  }

  let input: Parameters<typeof buildTransfer>[0], amount: bigint, fee: bigint, decimals = 9, symbol = n.native.symbol, remaining: bigint, extra = 0n
  const lines: SendReview['lines'] = []
  let tokenBalance = 0n, mintInfo: { address: string; program: 'token' | 'token-2022'; sourceAta: string; destAta: string; createDestAta: boolean } | null = null
  if (!token) {
    const mk = (a: bigint) => buildTransfer({ from: acct.address, to, amount: a, blockhash: bh.value.blockhash })
    const requested = p.amount === 'max' ? lamports : parseUnits(p.amount, 9)
    fee = await feeOf(mk(requested))
    amount = p.amount === 'max' ? lamports - fee : requested
    if (amount <= 0n) throw new SolanaError('The balance does not cover the network fee')
    if (!toInfo?.value && amount < minRent) throw new SolanaError(`A new account needs at least ${Number(minRent) / 1e9} SOL to exist. Send at least that much.`)
    remaining = lamports - amount - fee
    if (remaining < 0n) throw new SolanaError('Insufficient balance for the amount plus network fee')
    if (remaining > 0n && remaining < minRent) throw new SolanaError(`The account must keep at least ${Number(minRent) / 1e9} SOL after sending, or be emptied completely. Send less, or use Max.`)
    input = { from: acct.address, to, amount, blockhash: bh.value.blockhash }
  } else {
    const mintAcc = await sol('getAccountInfo', [token.address, { encoding: 'jsonParsed', commitment: 'confirmed' }])
    const mv = mintAcc?.value; if (!mv) throw new SolanaError('This token mint was not found on the network')
    const program = mv.owner === TOKEN_2022_PROGRAM ? 'token-2022' as const : mv.owner === TOKEN_PROGRAM ? 'token' as const : null
    if (!program) throw new SolanaError('This is not an SPL token mint')
    const problem = mintExtensionProblem(mv.data?.parsed?.info); if (problem) throw new SolanaError(problem)
    decimals = Number(mv.data?.parsed?.info?.decimals ?? token.decimals); symbol = token.symbol
    const owned = await sol('getTokenAccountsByOwner', [acct.address, { mint: token.address }, { encoding: 'jsonParsed', commitment: 'confirmed' }])
    const accts = (owned.value ?? []).map((a: any) => ({ pubkey: String(a.pubkey), amount: BigInt(a.account?.data?.parsed?.info?.tokenAmount?.amount ?? 0) })).sort((a: any, b: any) => Number(b.amount - a.amount))
    if (!accts.length || accts[0].amount === 0n) throw new SolanaError(`This wallet holds no ${symbol}`)
    tokenBalance = accts[0].amount
    const destAta = deriveAta(to, token.address, program)
    const destInfo = await sol('getAccountInfo', [destAta, { encoding: 'base64', commitment: 'confirmed' }])
    const createDestAta = !destInfo?.value
    if (createDestAta) extra = BigInt(await sol('getMinimumBalanceForRentExemption', [SPL_ACCOUNT_BYTES[program]]))
    amount = p.amount === 'max' ? tokenBalance : parseUnits(p.amount, decimals)
    if (amount <= 0n) throw new SolanaError('Amount must be greater than zero')
    if (amount > tokenBalance) throw new SolanaError('Insufficient token balance')
    mintInfo = { address: token.address, program, sourceAta: accts[0].pubkey, destAta, createDestAta }
    input = { from: acct.address, to, amount, blockhash: bh.value.blockhash, mint: { ...mintInfo, decimals } }
    fee = await feeOf(buildTransfer(input))
    if (lamports < fee + extra + minRent) throw new SolanaError(`Not enough SOL: paying the fee${createDestAta ? ' and opening the recipient’s token account' : ''} needs about ${(Number(fee + extra) / 1e9).toFixed(6)} SOL plus the small reserve the account must keep.`)
    remaining = tokenBalance - amount
    if (createDestAta) warnings.push(`The recipient has no ${symbol} account yet. You pay ${(Number(extra) / 1e9).toFixed(6)} SOL (refundable to them) to open it.`)
    lines.push({ label: 'Token program', value: program === 'token-2022' ? 'Token-2022' : 'SPL Token' })
  }

  // Dry-run the exact message; a failed simulation is shown, never hidden.
  let simulation: SendReview['simulation'] = { status: 'unavailable', reason: 'Simulation did not run' }
  try {
    const tx = buildTransfer(input); const raw = await tx.serialize({ requireAllSignatures: false, verifySignatures: false })
    const r = await sol('simulateTransaction', [Buffer.from(raw).toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }])
    simulation = r?.value?.err ? { status: 'reverted', reason: JSON.stringify(r.value.err).slice(0, 200) } : { status: 'ok' }
  } catch { simulation = { status: 'unavailable', reason: 'Could not simulate: provider error' } }

  const fees: SendReview['fees'] = [{ label: 'Network fee', amountBase: fee.toString(), decimals: 9, symbol: n.native.symbol }]
  if (extra > 0n) fees.push({ label: 'Recipient token account (rent)', amountBase: extra.toString(), decimals: 9, symbol: n.native.symbol, note: 'one-time, refundable to the recipient' })
  const review = {
    ...base(n, acct), to, symbol, contract: token?.address, amountBase: amount.toString(), decimals, fees,
    remaining: { amountBase: remaining.toString(), decimals: token ? decimals : 9, symbol: token ? symbol : n.native.symbol },
    lines, warnings, simulation
  }
  const lookup = async (sig: string): Promise<TxState> => {
    const r = await sol('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]); const s = r?.value?.[0]
    return !s ? 'notfound' : s.err ? 'failed' : s.confirmationStatus === 'processed' ? 'pending' : 'confirmed'
  }
  return {
    review,
    async guard() {
      const b = await sol('getBalance', [acct.address, { commitment: 'confirmed' }])
      if (BigInt(b.value) < (token ? fee + extra : amount + fee)) throw new Error('Balance no longer covers amount and fee')
      if (token) {
        const o = await sol('getTokenAccountsByOwner', [acct.address, { mint: token.address }, { encoding: 'jsonParsed', commitment: 'confirmed' }])
        const have = (o.value ?? []).reduce((m: bigint, a: any) => m > BigInt(a.account?.data?.parsed?.info?.tokenAmount?.amount ?? 0) ? m : BigInt(a.account?.data?.parsed?.info?.tokenAmount?.amount ?? 0), 0n)
        if (have < amount) throw new Error('Token balance no longer covers the amount')
      }
    },
    async sign() {
      const fresh = (await sol('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash // the blockhash is not part of what you approved; everything else is frozen
      const key = c.key(acct.id)
      let s: Awaited<ReturnType<typeof signAndSerialize>>
      try { s = await signAndSerialize(buildTransfer({ ...input, blockhash: fresh }), key) } finally { key.fill(0) }
      return {
        hash: s.signature, lookup: () => lookup(s.signature),
        broadcast: async () => {
          try { await sol('sendTransaction', [Buffer.from(s.raw).toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]) }
          catch (e) {
            // -32002: preflight simulation failed; -32602: malformed. Nothing was sent.
            if (e instanceof RpcFailure && (e.code === -32002 || e.code === -32602)) throw new Rejected(e.message.replace(/^Transaction simulation failed:\s*/i, '').slice(0, 200))
            throw refusal(e) ?? e
          }
        },
        local: { hash: s.signature, accountId: acct.id, network: n.key, chain: 'solana', env: n.env, to, symbol, contract: token?.address, amountBase: amount.toString(), decimals, dp: token ? 4 : 8 }
      }
    }
  }
}

// ================================================================= TON
const sameTon = (a: string, b: string) => { try { return Address.parse(a).equals(Address.parse(b)) } catch { return a === b } }
export async function prepTon(c: Ctx, p: PrepareParams, acct: AccountMeta, n: NetDef, token?: TokenRef): Promise<PreparedTx> {
  const dest = parseDest(p.to, n.env)
  const memo = p.memo?.trim() || undefined; if (memo && memo.length > 120) throw new TonError('The comment can be at most 120 characters')
  const [info, held] = await Promise.all([c.ports.tonInfo(n.key, acct.address), c.ports.tonBalances(n.key, acct.address)])
  if (info.state === 'frozen') throw new TonError('This TON wallet is frozen and cannot send')
  const warnings: string[] = []
  let amount: bigint, decimals = 9, symbol = n.native.symbol, jetton: { walletAddress: string; balance: bigint; scam: boolean; decimals: number; symbol: string } | undefined, fee: bigint, max = false
  if (token) {
    jetton = held.jettons.find(j => sameTon(j.masterFriendly, token.address) || sameTon(j.master, token.address))
    if (!jetton || jetton.balance === 0n) throw new TonError(`This wallet holds no ${token.symbol}`)
    decimals = jetton.decimals ?? token.decimals; symbol = token.symbol === 'JETTON' ? jetton.symbol : token.symbol
    amount = p.amount === 'max' ? jetton.balance : parseUnits(p.amount, decimals)
    if (amount <= 0n) throw new TonError('Amount must be greater than zero')
    if (amount > jetton.balance) throw new TonError('Insufficient token balance')
    fee = JETTON_GAS
    if (held.native < JETTON_GAS + NATIVE_FEE_ESTIMATE) throw new TonError(`Sending a token on TON needs about ${Number(JETTON_GAS) / 1e9} TON for network fees. This wallet has ${Number(held.native) / 1e9} TON.`)
    if (jetton.scam) warnings.push('This token is flagged as a scam by the TON indexer.')
  } else {
    fee = NATIVE_FEE_ESTIMATE
    if (p.amount === 'max') { max = true; amount = held.native - fee; if (amount <= 0n) throw new TonError('The balance does not cover the network fee') }
    else { amount = parseUnits(p.amount, 9); if (amount <= 0n) throw new TonError('Amount must be greater than zero'); if (amount + fee > held.native) throw new TonError('Insufficient balance for the amount plus network fee') }
  }
  if (info.state === 'uninitialized') warnings.push('This wallet has not been used yet. The first transfer also activates it.')
  if (dest.isBounceable && !token) warnings.push('The recipient address is in bounceable format; if that wallet is not active yet the funds return to you.')
  const remaining = token ? jetton!.balance - amount : held.native - amount - fee
  const review = {
    ...base(n, acct), to: dest.address.toString({ bounceable: dest.isBounceable, testOnly: n.env === 'testnet' }), symbol, contract: token?.address, amountBase: amount.toString(), decimals,
    fees: [{ label: token ? 'Network fee (about, unused part returns)' : 'Network fee (estimate)', amountBase: fee.toString(), decimals: 9, symbol: n.native.symbol }],
    remaining: { amountBase: (remaining < 0n ? 0n : remaining).toString(), decimals: token ? decimals : 9, symbol: token ? symbol : n.native.symbol },
    lines: [...(memo ? [{ label: 'Comment', value: memo }] : []), ...(max ? [{ label: 'Max', value: 'The whole balance is sent; the exact fee is taken from it.' }] : []), { label: 'Wallet version', value: acct.variant ?? 'v4r2' }],
    warnings, simulation: { status: 'none' as const }
  }
  return {
    review,
    async guard() {
      const now = await c.ports.tonInfo(n.key, acct.address)
      if (now.seqno !== info.seqno) throw new Error('Account activity changed since review (sequence number). Review again.')
    },
    async sign() {
      const seed = c.key(acct.id); const kp = tonKeyPair(seed); seed.fill(0)
      const built = buildTonTransfer({ variant: acct.variant ?? 'v4r2', env: n.env, publicKey: kp.publicKey, secretKey: kp.secretKey, seqno: info.seqno, to: p.to, amount, max, comment: memo,
        jetton: jetton ? { walletAddress: jetton.walletAddress } : undefined })
      kp.secretKey.fill(0)
      if (!sameTon(built.from, acct.address)) throw new TonError('Key does not match the paying account')
      return {
        hash: built.messageHash, lookup: async () => { const r = await c.ports.tonMessage(n.key, built.messageHash); return r },
        broadcast: async () => { try { await c.ports.tonSendBoc(n.key, built.boc) } catch (e) { throw refusal(e) ?? e } },
        local: { hash: built.messageHash, accountId: acct.id, network: n.key, chain: 'ton', env: n.env, to: review.to, symbol, contract: token?.address, amountBase: amount.toString(), decimals, dp: token ? 4 : 8 }
      }
    }
  }
}

// ================================================================= EVM speed-up / cancel (replace a pending transaction: same nonce, higher fee)
export async function prepReplace(c: Ctx, acct: AccountMeta, n: NetDef, old: LocalTx, mode: 'speedup' | 'cancel', onReplaced: () => void): Promise<PreparedTx> {
  if (n.family !== 'evm' || old.chain !== 'evm' || !old.params || old.nonce === undefined) throw new Error('This transaction cannot be replaced')
  if (old.status !== 'pending' && old.status !== 'unknown') throw new Error('Only a pending transaction can be sped up or cancelled')
  const client = c.clientFor(n.key); const chain = evmChainOf(n.key); const from = getAddress(acct.address)
  const [mined, fees, bal] = await Promise.all([client.getTransactionCount({ address: from, blockTag: 'latest' }), client.estimateFeesPerGas(), client.getBalance({ address: from })])
  if (mined > old.nonce) throw new Error('This transaction was already confirmed (or replaced). Nothing to do.')
  const bump = (v: bigint) => (v * 120n + 99n) / 100n // nodes require at least +10%; we use +20%
  const maxFeePerGas = [bump(BigInt(old.params.maxFeePerGas)), fees.maxFeePerGas ?? 0n].reduce((a, b) => (a > b ? a : b))
  const maxPriorityFeePerGas = [bump(BigInt(old.params.maxPriorityFeePerGas) || 1n), fees.maxPriorityFeePerGas ?? 0n].reduce((a, b) => (a > b ? a : b))
  const tx: UnsignedEvm = mode === 'cancel'
    ? { chainId: chain.chainId, from, to: from, value: 0n, data: '0x', nonce: old.nonce, gas: 21_000n, maxFeePerGas, maxPriorityFeePerGas }
    : { chainId: chain.chainId, from, to: getAddress(old.params.to), value: BigInt(old.params.value), data: old.params.data as Hex, nonce: old.nonce, gas: BigInt(old.params.gas), maxFeePerGas, maxPriorityFeePerGas }
  const maxFee = tx.gas * tx.maxFeePerGas
  if (bal < tx.value + maxFee) throw new Error(`Not enough ${chain.symbol} to pay the higher fee`)
  const frozen = Object.freeze({ ...tx }); const digest = ser(frozen)
  const gwei = (Number(maxFeePerGas) / 1e9).toFixed(2)
  const sym = old.contract ? old.symbol : chain.symbol
  const review = {
    ...base(n, acct), to: mode === 'cancel' ? from : old.to, symbol: mode === 'cancel' ? chain.symbol : sym, contract: mode === 'cancel' ? undefined : old.contract,
    amountBase: mode === 'cancel' ? '0' : old.amountBase, decimals: mode === 'cancel' ? 18 : old.decimals,
    fees: [{ label: 'New network fee (max)', amountBase: maxFee.toString(), decimals: 18, symbol: chain.symbol, note: `up to ${gwei} gwei, +20% over the original` }],
    lines: [{ label: mode === 'cancel' ? 'Action' : 'Action', value: mode === 'cancel' ? 'Cancel: replace with a 0-value transfer to yourself' : 'Speed up: same payment, higher fee' }, { label: 'Replaces', value: old.hash, mono: true }, { label: 'Nonce', value: String(old.nonce) }],
    warnings: ['Only one of the two can happen. If the original is confirmed first, this replacement is dropped and no extra fee is paid.'], simulation: { status: 'none' as const }, chainId: chain.chainId, nonce: old.nonce
  }
  return {
    review,
    async guard() {
      const m = await client.getTransactionCount({ address: from, blockTag: 'latest' })
      if (m > old.nonce!) throw new Error('The original transaction was confirmed in the meantime. Nothing was sent.')
    },
    async sign() {
      if (ser(frozen) !== digest) throw new Error('Payload changed after review')
      const key = c.key(acct.id); let sgn: { raw: Hex; hash: Hex }
      try { sgn = await signEvm(key, frozen as UnsignedEvm) } finally { key.fill(0) }
      return {
        hash: sgn.hash, lookup: () => receiptStatus(client, sgn.hash), afterSent: onReplaced,
        broadcast: async () => { await client.sendRawTransaction({ serializedTransaction: sgn.raw }) },
        local: { hash: sgn.hash, accountId: acct.id, network: n.key, chain: 'evm', env: n.env, to: review.to, symbol: review.symbol, contract: review.contract, amountBase: review.amountBase, decimals: review.decimals, dp: old.dp, nonce: old.nonce,
          note: mode === 'cancel' ? 'Cancellation of a pending transaction' : 'Speed-up of a pending transaction',
          params: { to: frozen.to, value: frozen.value.toString(), data: frozen.data, gas: frozen.gas.toString(), maxFeePerGas: frozen.maxFeePerGas.toString(), maxPriorityFeePerGas: frozen.maxPriorityFeePerGas.toString() } }
      }
    }
  }
}

// ================================================================= Collectibles (NFTs)
export interface NftPrepare { accountId: string; network: string; standard: 'ERC-721' | 'ERC-1155' | 'TON'; contract: string; tokenId: string; to: string; amount?: string; label?: string }
const NFT_GAS_FALLBACK = 150_000n

/** ERC-721 / ERC-1155 transfer. Ownership is read from the contract itself, not from the indexer that listed the item. */
export async function prepEvmNft(c: Ctx, p: NftPrepare, acct: AccountMeta, n: NetDef): Promise<PreparedTx> {
  if (p.standard === 'TON') throw new Error('Not an Ethereum collectible')
  const chain = evmChainOf(n.key); const client = c.clientFor(n.key)
  const contract = getAddress(p.contract); const from = getAddress(acct.address); const to = getAddress(p.to.trim())
  if (!/^\d{1,78}$/.test(p.tokenId)) throw new Error('Invalid token ID'); const id = BigInt(p.tokenId)
  if (to.toLowerCase() === contract.toLowerCase()) throw new Error('Do not send a collectible to its own contract: it would be lost for good')
  let amount = 1n
  if (p.standard === 'ERC-721') {
    const owner = await client.readContract({ address: contract, abi: NFT_ABI['ERC-721'], functionName: 'ownerOf', args: [id] }).catch(() => { throw new Error('Could not confirm who owns this item') }) as string
    if (owner.toLowerCase() !== from.toLowerCase()) throw new Error('This account does not own that item (anymore)')
  } else {
    amount = BigInt(p.amount ?? '1'); if (amount <= 0n) throw new Error('Amount must be greater than zero')
    const have = await client.readContract({ address: contract, abi: NFT_ABI['ERC-1155'], functionName: 'balanceOf', args: [from, id] }).catch(() => { throw new Error('Could not confirm how many you own') }) as bigint
    if (have < amount) throw new Error(`This account owns only ${have} of that item`)
  }
  const data = encodeEvmNftTransfer(p.standard, from, to, id, amount)
  const [balance, nonce, fees] = await Promise.all([client.getBalance({ address: from }), client.getTransactionCount({ address: from, blockTag: 'pending' }), client.estimateFeesPerGas()])
  const rawMax = fees.maxFeePerGas ?? (fees as any).gasPrice; if (!rawMax) throw new Error('Fee estimate unavailable')
  const { maxFeePerGas, maxPriorityFeePerGas } = scaleEvmFees(rawMax, fees.maxPriorityFeePerGas ?? 0n, 'normal')
  let gas = NFT_GAS_FALLBACK; let simulation: SendReview['simulation'] = { status: 'unavailable', reason: 'Gas estimation did not run' }
  try { gas = ((await client.estimateGas({ account: from, to: contract, value: 0n, data, nonce })) * 13n) / 10n; simulation = { status: 'ok' } }
  catch (e) { const msg = (e as Error).message ?? ''; if (/revert|execution|not (the )?owner|receiver|transfer/i.test(msg)) throw new Error(`The network says this transfer would fail: ${msg.split('\n')[0].slice(0, 160)}`); simulation = { status: 'unavailable', reason: 'Could not simulate: provider error' } }
  const maxFeeWei = gas * maxFeePerGas; if (maxFeeWei > balance) throw new Error(`Not enough ${chain.symbol} to pay the network fee`)
  const tx = Object.freeze({ chainId: chain.chainId, from, to: contract, value: 0n, data, nonce, gas, maxFeePerGas, maxPriorityFeePerGas } as UnsignedEvm); const digest = ser(tx)
  const gwei = (Number(tx.maxFeePerGas) / 1e9).toFixed(2); const label = p.label || 'Collectible'
  const review = {
    ...base(n, acct), to, symbol: 'NFT', contract, amountBase: amount.toString(), decimals: 0,
    fees: [{ label: 'Network fee (max)', amountBase: maxFeeWei.toString(), decimals: 18, symbol: chain.symbol, note: `${gas} gas × up to ${gwei} gwei` }],
    lines: [{ label: 'Item', value: label }, { label: 'Standard', value: p.standard }, { label: 'Token ID', value: p.tokenId, mono: true }, { label: 'Collection contract', value: contract, mono: true }, { label: 'Nonce', value: String(nonce) }],
    warnings: ['A collectible sent to the wrong address cannot be recovered.'], simulation, chainId: chain.chainId, nonce
  }
  return {
    review,
    async guard() {
      const [bal, nn] = await Promise.all([client.getBalance({ address: from }), client.getTransactionCount({ address: from, blockTag: 'pending' })])
      if (nn !== tx.nonce) throw new Error('Account activity changed since review (nonce). Review again.')
      if (bal < tx.gas * tx.maxFeePerGas) throw new Error('Balance no longer covers the network fee')
    },
    async sign() {
      if (ser(tx) !== digest) throw new Error('Payload changed after review')
      const key = c.key(acct.id); let s: { raw: Hex; hash: Hex }
      try { s = await signEvm(key, tx as UnsignedEvm) } finally { key.fill(0) }
      return { hash: s.hash, lookup: () => receiptStatus(client, s.hash), broadcast: async () => { await client.sendRawTransaction({ serializedTransaction: s.raw }) },
        local: { hash: s.hash, accountId: acct.id, network: n.key, chain: 'evm', env: n.env, to, symbol: 'NFT', contract, amountBase: amount.toString(), decimals: 0, dp: 0, nonce: tx.nonce,
          params: { to: tx.to, value: '0', data: tx.data, gas: tx.gas.toString(), maxFeePerGas: tx.maxFeePerGas.toString(), maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString() } } }
    }
  }
}

/** TON NFT: a message to the item contract itself (TEP-62). The owner is re-checked with the indexer first; the contract also refuses a non-owner. */
export async function prepTonNft(c: Ctx, p: NftPrepare, acct: AccountMeta, n: NetDef, ownerOf: (net: string, item: string) => Promise<string | null>): Promise<PreparedTx> {
  if (p.standard !== 'TON') throw new Error('Not a TON collectible')
  const dest = parseDest(p.to, n.env); let item: Address; try { item = Address.parse(p.contract) } catch { throw new TonError('That is not a valid NFT address') }
  const owner = await ownerOf(n.key, item.toRawString()).catch(() => { throw new TonError('Could not confirm who owns this item') })
  if (!owner || !sameTon(owner, acct.address)) throw new TonError('This account does not own that item (anymore)')
  if (dest.address.equals(item)) throw new TonError('Do not send a collectible to its own address')
  const [info, held] = await Promise.all([c.ports.tonInfo(n.key, acct.address), c.ports.tonBalances(n.key, acct.address)])
  if (info.state === 'frozen') throw new TonError('This TON wallet is frozen and cannot send')
  const cost = JETTON_GAS + NATIVE_FEE_ESTIMATE
  if (held.native < cost) throw new TonError(`Sending a collectible on TON needs about ${Number(cost) / 1e9} TON for network fees. This wallet has ${Number(held.native) / 1e9} TON.`)
  const toText = dest.address.toString({ bounceable: false, testOnly: n.env === 'testnet' })
  const review = {
    ...base(n, acct), to: toText, symbol: 'NFT', contract: item.toString({ bounceable: true, testOnly: n.env === 'testnet' }), amountBase: '1', decimals: 0,
    fees: [{ label: 'Network fee (about, unused part returns)', amountBase: cost.toString(), decimals: 9, symbol: n.native.symbol }],
    lines: [{ label: 'Item', value: p.label || 'Collectible' }, { label: 'NFT address', value: item.toString({ bounceable: true, testOnly: n.env === 'testnet' }), mono: true }],
    warnings: ['A collectible sent to the wrong address cannot be recovered.'], simulation: { status: 'none' as const }
  }
  return {
    review,
    async guard() { const now = await c.ports.tonInfo(n.key, acct.address); if (now.seqno !== info.seqno) throw new Error('Account activity changed since review (sequence number). Review again.') },
    async sign() {
      const seed = c.key(acct.id); const kp = tonKeyPair(seed); seed.fill(0)
      const me = Address.parse(acct.address)
      const built = buildTonTransfer({ variant: acct.variant ?? 'v4r2', env: n.env, publicKey: kp.publicKey, secretKey: kp.secretKey, seqno: info.seqno, to: toText, amount: 0n,
        raw: { to: item.toString(), value: JETTON_GAS, bounce: true, body: tonNftTransferBody(dest.address, me) } })
      kp.secretKey.fill(0)
      if (!sameTon(built.from, acct.address)) throw new TonError('Key does not match the paying account')
      return { hash: built.messageHash, lookup: () => c.ports.tonMessage(n.key, built.messageHash),
        broadcast: async () => { try { await c.ports.tonSendBoc(n.key, built.boc) } catch (e) { throw refusal(e) ?? e } },
        local: { hash: built.messageHash, accountId: acct.id, network: n.key, chain: 'ton', env: n.env, to: toText, symbol: 'NFT', contract: review.contract, amountBase: '1', decimals: 0, dp: 0 } }
    }
  }
}
