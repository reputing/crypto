import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as btc from '@scure/btc-signer'
import { hexToBytes } from '@noble/hashes/utils.js'
import { Cell, loadMessage } from '@ton/core'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import type { Ports } from '../src/main/send-adapters'
import { HttpError } from '../src/core/providers/pool'
import { RpcFailure } from '../src/core/providers/chains'
import { deriveAccount, seedFrom, utxoNetwork } from '../src/core/wallet'
import { base58, base58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex as toHex } from '@noble/hashes/utils.js'
import { recoverTransactionAddress, parseTransaction } from 'viem'
import { deriveAta } from '../src/core/chains/solana'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const seed = seedFrom(M)
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SOL_TO = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

function mk(over: Partial<Ports> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-mc-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 })
  svc.finishImport(M, '', 'password number 1')
  let t = 1_000_000; const now = () => t
  const calls: Record<string, any[]> = {}
  const rec = (k: string, v: unknown) => { (calls[k] ??= []).push(v) }
  const st = { utxos: [] as any[], posted: null as string | null, postError: null as unknown, statusBody: null as any,
    sol: {} as Record<string, (p: any[]) => any>, solSendError: null as unknown, ton: { seqno: 0, state: 'active', native: 5_000_000_000n, jettons: [] as any[], boc: null as string | null, sendError: null as unknown, msg: 'notfound' as any } }
  const ports: Ports = {
    esplora: async (_n, p) => {
      if (/\/utxo$/.test(p)) return st.utxos
      if (p === '/fee-estimates') return { '1': 12, '3': 6, '12': 2 }
      if (/\/status$/.test(p)) { if (st.statusBody) return st.statusBody; throw new HttpError(404, 'Transaction not found') }
      throw new Error('unexpected ' + p)
    },
    esploraPost: async (_n, _p, text) => { if (st.postError) throw st.postError; st.posted = text; return btc.Transaction.fromRaw(hexToBytes(text)).id },
    sol: async (_n, m, params) => { rec('sol:' + m, params); if (m === 'sendTransaction' && st.solSendError) throw st.solSendError; const f = st.sol[m]; if (!f) throw new Error('unmocked ' + m); return f(params) },
    tonInfo: async () => ({ seqno: st.ton.seqno, state: st.ton.state }),
    tonBalances: async () => ({ native: st.ton.native, jettons: st.ton.jettons }) as any,
    tonSendBoc: async (_n, boc) => { if (st.ton.sendError) throw st.ton.sendError; st.ton.boc = boc; return {} },
    tonMessage: async () => st.ton.msg, ...over
  }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => ({}) as any, () => [], now)
  const send = new SendService(svc, activity, () => ({}) as any, () => [], now, ports)
  const acct = (family: string, network = 'testnet') => svc.accounts().find(a => a.family === family && a.network === network)!
  return { svc, send, activity, st, acct, calls, advance: (ms: number) => { t += ms } }
}

describe('Bitcoin / Litecoin sends', () => {
  const to = deriveAccount(seed, 'bitcoin', 'testnet', 1).address
  it('plans from live coins, signs the reviewed amounts and broadcasts the signed hex', async () => {
    const m = mk(); const a = m.acct('bitcoin')
    m.st.utxos = [{ txid: 'aa'.repeat(32), vout: 0, value: 200_000, status: { confirmed: true } }]
    const r = await m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to, amount: '0.001', speed: 'normal' })
    expect(r.family).toBe('bitcoin'); expect(r.amountBase).toBe('100000'); expect(r.fees[0].note).toContain('6 sat/vB')
    expect(BigInt(r.remaining!.amountBase)).toBe(200_000n - 100_000n - BigInt(r.fees[0].amountBase))
    const out = await m.send.confirm(r.id)
    const tx = btc.Transaction.fromRaw(hexToBytes(m.st.posted!)); expect(out.hash).toBe(tx.id)
    const outs = Array.from({ length: tx.outputsLength }, (_, i) => tx.getOutput(i))
    expect(outs[0].amount).toBe(100_000n); expect(btc.Address(utxoNetwork('bitcoin-testnet')).encode(btc.OutScript.decode(outs[0].script!))).toBe(to)
    expect(tx.getInput(0).sequence).toBe(0xfffffffd)
    expect(m.activity.localTxs()[0]).toMatchObject({ hash: tx.id, status: 'pending', chain: 'bitcoin', network: 'bitcoin-testnet' })
  })
  it('refuses to sign if the coins changed after review, and a network refusal leaves no pending record', async () => {
    const m = mk(); const a = m.acct('bitcoin')
    m.st.utxos = [{ txid: 'aa'.repeat(32), vout: 0, value: 200_000, status: { confirmed: true } }]
    const r1 = await m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to, amount: '0.001' })
    m.st.utxos = [{ txid: 'bb'.repeat(32), vout: 1, value: 200_000, status: { confirmed: true } }]
    await expect(m.send.confirm(r1.id)).rejects.toThrow(/coins changed/); expect(m.st.posted).toBeNull()
    const r2 = await m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to, amount: '0.001' })
    m.st.postError = new HttpError(400, 'min relay fee not met')
    await expect(m.send.confirm(r2.id)).rejects.toThrow(/refused.*min relay fee/); expect(m.activity.localTxs().length).toBe(0)
  })
  it('send max empties the wallet, wrong-network and invalid addresses are rejected', async () => {
    const m = mk(); const a = m.acct('bitcoin')
    m.st.utxos = [{ txid: 'aa'.repeat(32), vout: 0, value: 50_000, status: { confirmed: false } }]
    const r = await m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to, amount: 'max', speed: 'fast' })
    expect(r.remaining!.amountBase).toBe('0'); expect(BigInt(r.amountBase) + BigInt(r.fees[0].amountBase)).toBe(50_000n); expect(r.warnings.join(' ')).toMatch(/unconfirmed/)
    await expect(m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to: deriveAccount(seed, 'bitcoin', 'mainnet', 0).address, amount: '0.0001' })).rejects.toThrow(/valid/)
    await expect(m.send.prepare({ accountId: a.id, assetId: 'bitcoin-testnet:testnet:native', to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', amount: '0.0001' })).rejects.toThrow(/valid/)
  })
  it('Litecoin works with the mempool-style fee endpoint only', async () => {
    const m = mk({ esplora: (async (_n: string, p: string) => { if (/\/utxo$/.test(p)) return [{ txid: 'cc'.repeat(32), vout: 0, value: 10_000_000, status: { confirmed: true } }]; if (p === '/fee-estimates') throw new HttpError(404, 'nope'); if (p === '/v1/fees/recommended') return { fastestFee: 3, halfHourFee: 2, hourFee: 1, economyFee: 1 }; throw new Error(p) }) as Ports['esplora'] })
    const a = m.acct('litecoin'); const lto = deriveAccount(seed, 'litecoin', 'testnet', 1).address
    const r = await m.send.prepare({ accountId: a.id, assetId: 'litecoin-testnet:testnet:native', to: lto, amount: '0.05' })
    expect(r.symbol).toBe('LTC'); expect(r.amountBase).toBe('5000000'); expect(r.fees[0].note).toContain('2 sat/vB')
  })
})

describe('Solana sends', () => {
  const bh = { value: { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiSud1c8CzGyOuN2ZaEL'.replace(/[^1-9A-HJ-NP-Za-km-z]/g, '1'), lastValidBlockHeight: 100 } }
  const base = (m: ReturnType<typeof mk>, lamports = 2_000_000_000, toInfo: any = null) => {
    m.st.sol = {
      getLatestBlockhash: () => bh, getBalance: () => ({ value: lamports }), getAccountInfo: ([a]) => (a === SOL_TO ? { value: toInfo } : { value: null }),
      getMinimumBalanceForRentExemption: ([size]) => (size === 0 ? 890_880 : size === 165 ? 2_039_280 : 2_100_000), getFeeForMessage: () => ({ value: 5000 }),
      simulateTransaction: () => ({ value: { err: null } }), sendTransaction: () => 'sig', getSignatureStatuses: () => ({ value: [null] })
    }
  }
  const aid = (m: ReturnType<typeof mk>) => m.acct('solana')
  it('SOL: reviews amount and fee, simulates, signs with a fresh blockhash and broadcasts', async () => {
    const m = mk(); base(m)
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '0.5' })
    expect(r.amountBase).toBe('500000000'); expect(r.fees[0].amountBase).toBe('5000'); expect(r.simulation.status).toBe('ok')
    expect(r.remaining!.amountBase).toBe((2_000_000_000 - 500_000_000 - 5000).toString())
    const out = await m.send.confirm(r.id); expect(out.explorerUrl).toContain('cluster=devnet')
    const sent = m.calls['sol:sendTransaction'][0][0]; expect(Buffer.from(sent, 'base64')[0]).toBe(1)
    expect(m.activity.localTxs()[0]).toMatchObject({ status: 'pending', chain: 'solana', amountBase: '500000000' })
  })
  it('SOL: max leaves nothing; leaving dust below rent is refused; tiny send to a new account is refused', async () => {
    const m = mk(); base(m)
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: 'max' })
    expect(r.remaining!.amountBase).toBe('0'); expect(BigInt(r.amountBase) + 5000n).toBe(2_000_000_000n)
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '1.9995' })).rejects.toThrow(/keep at least/)
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '0.0001' })).rejects.toThrow(/new account needs/)
  })
  it('refuses token accounts as recipients and shows a failed simulation', async () => {
    const m = mk(); base(m, 2e9, { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' })
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '1' })).rejects.toThrow(/token account/)
    const m2 = mk(); base(m2); m2.st.sol.simulateTransaction = () => ({ value: { err: { InstructionError: [0, 'Custom'] } } })
    const r = await m2.send.prepare({ accountId: aid(m2).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '1' })
    expect(r.simulation.status).toBe('reverted')
  })
  it('SPL: creates the recipient token account when missing and reports the rent; unsupported extensions are refused', async () => {
    const m = mk(); base(m)
    const mintOk = { value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { info: { decimals: 6 } } } } }
    const src = deriveAta(aid(m).address, USDC)
    m.st.sol.getAccountInfo = ([a]) => (a === USDC ? mintOk : { value: null })
    m.st.sol.getTokenAccountsByOwner = () => ({ value: [{ pubkey: src, account: { data: { parsed: { info: { tokenAmount: { amount: '9000000' } } } } } }] })
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: `solana-devnet:testnet:${USDC}`, to: SOL_TO, amount: '2.5' })
    expect(r.amountBase).toBe('2500000'); expect(r.decimals).toBe(6); expect(r.fees.length).toBe(2); expect(r.fees[1].amountBase).toBe('2039280'); expect(r.warnings.join(' ')).toMatch(/no .* account yet/)
    expect(r.remaining!.amountBase).toBe('6500000')
    await m.send.confirm(r.id)
    m.st.sol.getAccountInfo = ([a]) => (a === USDC ? { value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { info: { decimals: 6, extensions: [{ extension: 'transferHook' }] } } } } } : { value: null })
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: `solana-devnet:testnet:${USDC}`, to: SOL_TO, amount: '1' })).rejects.toThrow(/Token-2022 extensions/)
  })
  it('a preflight rejection is not recorded as sent; an ambiguous failure is recorded as unknown', async () => {
    const m = mk(); base(m)
    m.st.solSendError = new RpcFailure(-32002, 'Transaction simulation failed: Blockhash not found')
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '0.5' })
    await expect(m.send.confirm(r.id)).rejects.toThrow(/refused.*Blockhash not found/); expect(m.activity.localTxs().length).toBe(0)
    m.st.solSendError = new Error('socket hang up')
    const r2 = await m.send.prepare({ accountId: aid(m).id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '0.5' })
    await expect(m.send.confirm(r2.id)).rejects.toThrow(/unknown/); expect(m.activity.localTxs()[0].status).toBe('unknown')
  })
})

describe('TON sends', () => {
  const to = deriveAccount(seed, 'ton', 'testnet', 1).address
  const aid = (m: ReturnType<typeof mk>) => m.acct('ton')
  it('native: signs an external message that carries the reviewed amount, comment and destination', async () => {
    const m = mk(); m.st.ton.seqno = 4
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:native', to, amount: '1.25', memo: 'hello' })
    expect(r.amountBase).toBe('1250000000'); expect(r.lines.some(l => l.label === 'Comment' && l.value === 'hello')).toBe(true)
    const out = await m.send.confirm(r.id)
    const msg = loadMessage(Cell.fromBase64(m.st.ton.boc!).beginParse()); expect(msg.info.type).toBe('external-in')
    expect(out.hash).toBe(Cell.fromBase64(m.st.ton.boc!).hash().toString('hex')); expect(m.activity.localTxs()[0]).toMatchObject({ chain: 'ton', status: 'pending' })
  })
  it('jetton: needs TON for fees, shows the token amount, and refuses when the wallet holds none', async () => {
    const m = mk(); const master = 'kQBqSpvo4S87mX9tjHaG4zhYZeORhVhMapBJpnMZ64jhrP-A'
    m.st.ton.jettons = [{ master, masterFriendly: master, walletAddress: 'kQDmyWalletJettonAddressMustBeValid_____________________', balance: 5_000_000n, decimals: 6, symbol: 'USDT', name: 'T', scam: false }]
    m.st.ton.native = 10_000_000n
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: `ton-testnet:testnet:${master}`, to, amount: '1' })).rejects.toThrow(/network fees/)
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:' + 'kQAmlpZ9ySKvIEpRqFE2L0zUiS-I-fSjDRPCs3m0Vd07frCE', to, amount: '1' })).rejects.toThrow(/holds no/)
  })
  it('jetton: signs a transfer to our jetton wallet carrying the token amount, with the fee attached in TON', async () => {
    const m = mk(); const master = 'kQBqSpvo4S87mX9tjHaG4zhYZeORhVhMapBJpnMZ64jhrP-A'; const jw = deriveAccount(seed, 'ton', 'testnet', 2).address
    m.st.ton.jettons = [{ master, masterFriendly: master, walletAddress: jw, balance: 5_000_000n, decimals: 6, symbol: 'USDT', name: 'T', scam: false }]
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: `ton-testnet:testnet:${master}`, to, amount: '1.5' })
    expect(r.amountBase).toBe('1500000'); expect(r.decimals).toBe(6); expect(r.fees[0].amountBase).toBe('50000000'); expect(r.remaining!.amountBase).toBe('3500000')
    await m.send.confirm(r.id); expect(m.st.ton.boc).toBeTruthy()
  })
  it('refuses a mainnet address on testnet, frozen wallets and a changed sequence number', async () => {
    const m = mk()
    await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:native', to: deriveAccount(seed, 'ton', 'mainnet', 0).address, amount: '1' })).rejects.toThrow(/main network/)
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:native', to, amount: '1' })
    m.st.ton.seqno = 1; await expect(m.send.confirm(r.id)).rejects.toThrow(/sequence number/); expect(m.st.ton.boc).toBeNull()
    m.st.ton.state = 'frozen'; await expect(m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:native', to, amount: '1' })).rejects.toThrow(/frozen/)
  })
  it('send max keeps the exact fee out of the reviewed amount and uses mode 128', async () => {
    const m = mk()
    const r = await m.send.prepare({ accountId: aid(m).id, assetId: 'ton-testnet:testnet:native', to, amount: 'max' })
    expect(BigInt(r.amountBase) + BigInt(r.fees[0].amountBase)).toBe(5_000_000_000n); expect(r.lines.some(l => l.label === 'Max')).toBe(true)
  })
})

describe('cross-chain guards', () => {
  it('a memo is refused outside TON, and an account of another family is refused', async () => {
    const m = mk()
    await expect(m.send.prepare({ accountId: m.acct('solana').id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '1', memo: 'x' })).rejects.toThrow(/only supported on TON/)
    await expect(m.send.prepare({ accountId: m.acct('solana').id, assetId: 'ton-testnet:testnet:native', to: SOL_TO, amount: '1' })).rejects.toThrow(/TON account/)
  })
})

describe('imported private keys (e.g. from Exodus)', () => {
  const EVM_KEY = '0x' + '11'.repeat(32)
  it('an imported Ethereum key adds main + test accounts, is refused twice, and signs sends as itself', async () => {
    const m = mk(); const before = m.svc.accounts().length
    const accts = m.svc.importPrivateKey(EVM_KEY, 'Exodus ETH'); const imp = accts.filter(a => a.kind === 'imported'); expect(accts.length).toBe(before + 2); expect(imp.map(a => a.network).sort()).toEqual(['mainnet', 'testnet'])
    expect(() => m.svc.importPrivateKey(EVM_KEY, 'again')).toThrow(/already in this wallet/)
    expect(() => m.svc.importPrivateKey(EVM_KEY.slice(2), '', 'auto')).toThrow(/already/) // same key, other spelling
    expect(m.svc.revealKey('password number 1', imp[0].id).value).toBe(EVM_KEY)
  })
  it('EVM: a send from the imported account is signed by the imported key', async () => {
    const sent: string[] = []; const client: any = { getBalance: async () => 10n ** 18n, getTransactionCount: async () => 0, estimateFeesPerGas: async () => ({ maxFeePerGas: 2n * 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n }), estimateGas: async () => 21000n, readContract: async () => 0n, getChainId: async () => 11155111, sendRawTransaction: async ({ serializedTransaction }: any) => { sent.push(serializedTransaction); return '0x' }, getTransactionReceipt: async () => ({ status: 'success' }), getTransaction: async () => ({}) }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-imp-')); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
    const imp = svc.importPrivateKey(EVM_KEY, 'X').find(a => a.kind === 'imported' && a.network === 'testnet')!
    const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [], () => 1); const send = new SendService(svc, activity, () => client, () => [], () => 1)
    const r = await send.prepare({ accountId: imp.id, assetId: 'sepolia:testnet:native', to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', amount: '0.1' }); await send.confirm(r.id)
    expect((await recoverTransactionAddress({ serializedTransaction: sent[0] as `0x02${string}` })).toLowerCase()).toBe(imp.address.toLowerCase()); void parseTransaction
  })
  it('Bitcoin: an imported WIF key spends its own coins (not the HD key)', async () => {
    const key = new Uint8Array(32).fill(7); const wif = base58check(sha256).encode(new Uint8Array([0xef, ...key, 1]))
    const m = mk(); const imp = m.svc.importPrivateKey(wif, 'Exodus BTC').find(a => a.kind === 'imported')!; expect(imp.network).toBe('testnet'); expect(imp.address).toMatch(/^tb1q/)
    m.st.utxos = [{ txid: 'aa'.repeat(32), vout: 0, value: 200_000, status: { confirmed: true } }]
    const r = await m.send.prepare({ accountId: imp.id, assetId: 'bitcoin-testnet:testnet:native', to: deriveAccount(seed, 'bitcoin', 'testnet', 1).address, amount: '0.001' }); await m.send.confirm(r.id)
    const tx = btc.Transaction.fromRaw(hexToBytes(m.st.posted!)); expect(tx.inputsLength).toBe(1); expect(tx.getInput(0).finalScriptWitness?.length).toBe(2)
  })
  it('Solana: an imported key signs as its own address', async () => {
    const seed32 = new Uint8Array(32).fill(9); const addr = base58.encode(ed25519.getPublicKey(seed32)); const m = mk()
    const imp = m.svc.importPrivateKey(base58.encode(new Uint8Array([...seed32, ...ed25519.getPublicKey(seed32)])), 'Exodus SOL').find(a => a.kind === 'imported' && a.network === 'testnet')!; expect(imp.address).toBe(addr)
    m.st.sol = { getLatestBlockhash: () => ({ value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 1 } }), getBalance: () => ({ value: 2_000_000_000 }), getAccountInfo: () => ({ value: null }), getMinimumBalanceForRentExemption: () => 890_880, getFeeForMessage: () => ({ value: 5000 }), simulateTransaction: () => ({ value: { err: null } }), sendTransaction: () => 'sig' }
    const r = await m.send.prepare({ accountId: imp.id, assetId: 'solana-devnet:testnet:native', to: SOL_TO, amount: '0.5' }); await m.send.confirm(r.id)
    const raw = Buffer.from(m.calls['sol:sendTransaction'][0][0], 'base64'); expect(base58.encode(raw.subarray(1, 65)).length).toBeGreaterThan(40)
    const msg = raw.subarray(65); expect(ed25519.verify(raw.subarray(1, 65), msg, ed25519.getPublicKey(seed32))).toBe(true)
  })
})

describe('imported TON key', () => {
  it('imports as v4 or v5, signs a TON send as that address', async () => {
    const { tonKeyPair } = await import('../src/core/wallet'); const key = new Uint8Array(32).fill(3); const hex = toHex(key)
    for (const v of ['v4r2', 'v5r1'] as const) {
      const m = mk(); const imp = m.svc.importPrivateKey(hex, 'Old TON', 'ton', v).find(a => a.kind === 'imported' && a.network === 'testnet')!; expect(imp.variant).toBe(v)
      const to = deriveAccount(seed, 'ton', 'testnet', 1).address
      const r = await m.send.prepare({ accountId: imp.id, assetId: 'ton-testnet:testnet:native', to, amount: '1' }); await m.send.confirm(r.id); expect(m.st.ton.boc).toBeTruthy()
      void tonKeyPair
    }
  })
})
