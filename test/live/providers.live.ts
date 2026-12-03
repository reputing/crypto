// REAL network tests (public RPCs, public exchange endpoints, public indexers). No keys, no funds, nothing is signed.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CcxtPriceProvider, ccxtExchanges } from '../../src/core/providers/prices'
import { evmBalances, solBalances, tonBalances, utxoBalance, evmClient } from '../../src/core/providers/chains'
import { EndpointPool } from '../../src/core/providers/pool'
import { NETS } from '../../src/core/networks'
import { verifiedFor } from '../../src/core/tokens'
import { PortfolioService } from '../../src/main/portfolio'
import { ActivityService } from '../../src/main/activity'
import { WalletService } from '../../src/main/service'
import { makeClient, evmChainOf, prepareEvm } from '../../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const prices = new CcxtPriceProvider(ccxtExchanges())

describe('live: market data via ccxt', () => {
  it('quotes BTC, ETH, SOL, LTC, TON, USDC with a source and never zero', async () => {
    const r = await prices.quotes(['BTC', 'ETH', 'SOL', 'LTC', 'TON', 'USDC', 'USDT'], 'USD')
    for (const t of ['BTC', 'ETH', 'SOL', 'LTC', 'TON', 'USDC', 'USDT']) { expect(r.quotes[t]?.price, t).toBeGreaterThan(0); expect(r.quotes[t].source).toBeTruthy() }
  })
  it('returns real daily candles for 30 days', async () => { const h = await prices.history('BTC', 'USD', 30); expect(h.points.length).toBeGreaterThanOrEqual(25) })
})
describe('live: failover keeps balances loading when an endpoint is dead', () => {
  it('a dead first endpoint is skipped and the next one answers', async () => {
    const pool = new EndpointPool(['https://127.0.0.1:1/dead', 'https://ethereum-rpc.publicnode.com'])
    const r = await pool.run(async (u, s) => (await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: s })).json(), { timeoutMs: 4000 })
    expect(r.result).toBe('0x1'); expect(pool.snapshot()[0].fails).toBeGreaterThan(0)
  })
  it('every default endpoint list has at least one live endpoint answering eth_chainId / equivalent', async () => {
    for (const n of NETS.filter(n => n.family === 'evm')) { const c = evmClient(n.key); expect(await c.getChainId(), n.key).toBe(n.chainId) }
  })
})
describe('live: balances on every chain family', () => {
  it('EVM mainnet: native + registry tokens through multicall', async () => {
    const r = await evmBalances('ethereum', VITALIK, verifiedFor('ethereum')); expect(r.native).toBeGreaterThan(0n)
    expect(Object.keys(r.tokens).length).toBe(verifiedFor('ethereum').length); expect(Object.values(r.tokens).some(v => v !== null)).toBe(true)
  })
  it('every EVM network (incl. Base, Optimism, Arbitrum, Polygon, BNB, Avalanche, Sepolia) answers for the same address', async () => {
    for (const n of NETS.filter(n => n.family === 'evm')) { const r = await evmBalances(n.key, VITALIK, verifiedFor(n.key)); expect(typeof r.native, n.key).toBe('bigint') }
  })
  it('Bitcoin, Bitcoin testnet4, Litecoin, Litecoin testnet, Solana, Solana devnet, TON answer', async () => {
    expect(await utxoBalance('bitcoin', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeGreaterThanOrEqual(0n)
    expect(await utxoBalance('bitcoin-testnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl')).toBeGreaterThanOrEqual(0n)
    expect(await utxoBalance('litecoin', 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh')).toBeGreaterThanOrEqual(0n)
    expect((await solBalances('solana', 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk')).native).toBeGreaterThanOrEqual(0n)
    expect((await solBalances('solana-devnet', 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk')).native).toBeGreaterThanOrEqual(0n)
    const t = await tonBalances('ton', 'UQBkiFM5WfMUBRIqf2CG9hUgyHscSdKtBZvMZ60qKyCMm48s'); expect(t.native).toBeGreaterThanOrEqual(0n); expect(Array.isArray(t.jettons)).toBe(true)
  })
})
describe('live: portfolio + activity through the real services', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-live-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  it('mainnet portfolio reads every network, prices natives, and is flagged complete only when everything answered', async () => {
    const p = new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts())
    const v = await p.portfolio('mainnet', 'USD', true)
    const nets = Object.entries(v.nets); expect(nets.length).toBeGreaterThanOrEqual(11)
    for (const [k, n] of nets) expect(n.status, `${k}: ${n.error}`).toBe('ok')
    for (const a of v.assets.filter(a => a.native)) { expect(a.balanceBase, a.id).not.toBeNull(); if (a.priceTicker) expect(a.price, a.id).toBeGreaterThan(0) }
    expect(v.complete).toBe(true); expect(v.totalFiat).not.toBeNull()
  })
  it('last-known balances survive a total outage: the view is rebuilt from disk, flagged stale, never zero', async () => {
    const p1 = new PortfolioService(path.join(dir, 's2'), prices, () => svc.accounts()); await p1.portfolio('mainnet', 'USD', true)
    const p2 = new PortfolioService(path.join(dir, 's2'), prices, () => svc.accounts()) // a new process, no network used
    const v = p2.cached('mainnet', 'USD')
    expect(v.fromCache).toBe(true); expect(v.complete).toBe(false)
    for (const a of v.assets.filter(a => a.native)) { expect(a.stale).toBe(true); expect(a.balanceBase).not.toBeNull() }
  })
  it('testnet portfolio has no fiat values by design', async () => {
    const v = await new PortfolioService(path.join(dir, 's'), prices, () => svc.accounts()).portfolio('testnet', 'USD', true)
    expect(v.totalFiat).toBeNull(); expect(v.assets.every(a => a.fiat === null)).toBe(true)
  })
  it('activity: Bitcoin history from esplora and Ethereum history from Blockscout parse real transactions', async () => {
    const act = new ActivityService(path.join(dir, 's'), () => svc.accounts(), n => makeClient(evmChainOf(n)))
    const v = await act.list('mainnet')
    const btc = v.items.filter(i => i.chain === 'bitcoin'); expect(btc.length).toBeGreaterThan(0)
    expect(btc.every(i => BigInt(i.amountBase) > 0n && /^[0-9a-f]{64}$/.test(i.hash))).toBe(true)
  })
  it('EVM prepare against live Sepolia reports honest insufficient funds for an unfunded account', async () => {
    const a = svc.accounts().find(x => x.family === 'evm' && x.network === 'testnet')!, ch = evmChainOf('sepolia')
    await expect(prepareEvm(makeClient(ch), ch, a.address, '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', { kind: 'native' }, 10n ** 15n)).rejects.toThrow(/Insufficient|fee/)
  })
})

import { rateToken } from '../../src/core/providers/risk'
import { UNVERIFIED } from '../../src/core/tokens'
describe('live: optional token risk rating', () => {
  it('rates real unverified tokens on EVM, Solana and TON from public security data (informational)', async () => {
    const evm = UNVERIFIED.find(t => t.net === 'ethereum')!, base = UNVERIFIED.find(t => t.net === 'base')!, sol = UNVERIFIED.find(t => t.net === 'solana')!
    for (const [net, addr] of [[evm.net, evm.address], [base.net, base.address], [sol.net, sol.address], ['ton', 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT']] as const) {
      const r = await rateToken(NETS.find(n => n.key === net)!, addr)
      expect(['low', 'medium', 'high', 'unknown'], `${net} ${addr}`).toContain(r.level); expect(r.sources.length, `${net} sources`).toBeGreaterThan(0)
    }
  })
  it('verified registry tokens are rated low without any lookup; test networks are not rated', async () => {
    expect((await rateToken(NETS.find(n => n.key === 'ethereum')!, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')).sources).toEqual(['Slint registry'])
    expect((await rateToken(NETS.find(n => n.key === 'sepolia')!, '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238')).level).toBe('low') // sepolia USDC is in the registry
  })
})

import { getPrice, buildTx, verifySwapTx, AUGUSTUS, NATIVE_TOKEN, PARASWAP_NETWORKS } from '../../src/core/providers/paraswap'
import { getAddress as getAddr } from 'viem'
describe('live: swap quotes and calldata (Velora/ParaSwap), verified independently', () => {
  for (const [net, dest, dd] of [['ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6], ['base', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6], ['arbitrum', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6]] as const) {
    it(`${net}: native -> USDC quote builds calldata that decodes to exactly what was asked`, async () => {
      const user = getAddr('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'); const chainId = PARASWAP_NETWORKS[net]; const amount = 95n * 10n ** 15n
      const q = await getPrice({ chainId, src: NATIVE_TOKEN, dest, amount, srcDecimals: 18, destDecimals: dd, user })
      expect(q.expectedOut).toBeGreaterThan(0n); expect(q.route.contractAddress.toLowerCase()).toBe(AUGUSTUS.toLowerCase())
      const minOut = (q.expectedOut * 9900n) / 10000n
      const tx = await buildTx({ chainId, route: q.route, user, slippageBps: 100, deadline: Math.floor(Date.now() / 1000) + 600 })
      expect(verifySwapTx(tx, q.route, { chainId, user, src: NATIVE_TOKEN, dest, fromAmount: amount, minOut: minOut - 1n, srcIsNative: true })).toEqual([])
    })
  }
})

import { assetInfo, simulate as stonSim, buildSwapMessage, verifySwapMessage, TON_NATIVE } from '../../src/core/providers/stonfi'
import { WalletContractV4 } from '@ton/ton'
import { Address as TonAddr } from '@ton/core'
describe('live: STON.fi swap quotes and messages (TON), verified independently', () => {
  const WETH = 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT', USDT = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
  const user = WalletContractV4.create({ workchain: 0, publicKey: Buffer.alloc(32, 5) }).address.toString()
  const walletOf = async (master: string) => { const r: any = await (await fetch(`https://tonapi.io/v2/blockchain/accounts/${master}/methods/get_wallet_address?args=${user}`)).json(); return TonAddr.parseRaw(r.decoded.jetton_wallet_address).toString() }
  it('flags blacklisted / no-liquidity look-alike tokens and recognises the real ones', async () => {
    expect((await assetInfo('EQAtsrzyAcFOYcnFZMonWzZ01Uif9b0Dl8cKu9H1P_YaO0N6')).blacklisted).toBe(true)
    const w = await assetInfo(WETH); expect(w.symbol).toBe('WETH'); expect(w.decimals).toBe(18); expect(w.blacklisted).toBe(false)
  })
  it('jetton -> TON: the SDK message decodes to exactly the reviewed swap (own wallet, amount, router, minimum, receiver)', { timeout: 120000, retry: 2 }, async () => {
    const units = 10n ** 15n; const sim = await stonSim({ offer: WETH, ask: TON_NATIVE, units, slippageBps: 100 }); expect(BigInt(sim.askUnits)).toBeGreaterThan(0n)
    const minAsk = (BigInt(sim.askUnits) * 9900n) / 10000n
    const msg = await buildSwapMessage({ sim, mode: 'j2t', user, offer: WETH, ask: TON_NATIVE, units, minAsk, queryId: 12345n })
    expect(verifySwapMessage(msg, { mode: 'j2t', user, router: sim.router.address, routerPtonWallet: sim.router.ptonWalletAddress, offerUnits: units, minAsk, userOfferWallet: await walletOf(WETH), maxValue: 1_000_000_000n })).toEqual([])
    expect(verifySwapMessage(msg, { mode: 'j2t', user, router: sim.router.address, routerPtonWallet: sim.router.ptonWalletAddress, offerUnits: units + 1n, minAsk, userOfferWallet: await walletOf(WETH), maxValue: 1_000_000_000n }).join()).toMatch(/amount/)
  })
  it('TON -> jetton: targets the router proxy wallet and attaches the sold amount plus gas', { timeout: 120000, retry: 2 }, async () => {
    const units = 2_000_000_000n; const sim = await stonSim({ offer: TON_NATIVE, ask: USDT, units, slippageBps: 100 })
    const minAsk = (BigInt(sim.askUnits) * 9900n) / 10000n
    const msg = await buildSwapMessage({ sim, mode: 't2j', user, offer: TON_NATIVE, ask: USDT, units, minAsk, queryId: 7n })
    expect(verifySwapMessage(msg, { mode: 't2j', user, router: sim.router.address, routerPtonWallet: sim.router.ptonWalletAddress, offerUnits: units, minAsk, maxValue: units + 1_000_000_000n })).toEqual([])
  })
})

import { tonItemOwner, tonPayment } from '../../src/core/providers/tradeChains'
describe('live: trade verification lookups (TON usernames and payments)', () => {
  it('reads the current on-chain owner of a Telegram username and returns null for one that does not exist', async () => {
    const o = await tonItemOwner('ton-username', 'crypto'); expect(o).toMatch(/^[EU]Q/)
    expect(await tonItemOwner('ton-username', 'zzzz_no_such_name_9x7q')).toBeNull()
  })
  it('verifies a real TON payment found through the indexer, and rejects a wrong amount or receiver', { timeout: 60000, retry: 2 }, async () => {
    const owner = await tonItemOwner('ton-username', 'crypto'); const ev: any = await (await fetch(`https://tonapi.io/v2/accounts/${owner}/events?limit=40`)).json()
    const e = ev.events.find((x: any) => !x.in_progress && x.actions.some((a: any) => a.type === 'TonTransfer' && a.status === 'ok' && BigInt(a.TonTransfer.amount) > 1000n)); expect(e).toBeTruthy()
    const t = e.actions.find((a: any) => a.type === 'TonTransfer' && a.status === 'ok').TonTransfer
    const base = { from: t.sender.address, to: t.recipient.address, amountBase: String(t.amount), asset: 'native' }
    expect((await tonPayment(e.event_id, base)).ok).toBe(true)
    expect((await tonPayment(e.event_id, { ...base, amountBase: String(BigInt(t.amount) + 1n) })).ok).toBe(false)
    expect((await tonPayment(e.event_id, { ...base, to: t.sender.address })).ok).toBe(false)
  })
})

describe('live: cross-chain quotes (NEAR Intents, dry run, nothing is sent)', () => {
  it('lists TON, ETH, SOL and BTC and prices TON -> ETH', async () => {
    const { bridgeTokens, findBridgeToken, requestQuote } = await import('../../src/core/providers/intents')
    const list = await bridgeTokens()
    for (const id of ['ton:mainnet:native', 'ethereum:mainnet:native', 'solana:mainnet:native', 'bitcoin:mainnet:native']) expect(findBridgeToken(list, id), id).toBeTruthy()
    const q = await requestQuote({ origin: findBridgeToken(list, 'ton:mainnet:native')!, dest: findBridgeToken(list, 'ethereum:mainnet:native')!, amount: 20_000_000_000n, refundTo: 'EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8', recipient: '0x1111111111111111111111111111111111111111', slippageBps: 100, deadlineMs: Date.now() + 30 * 60_000, dry: true })
    expect(q.amountOut).toBeGreaterThan(0n)
  }, 60_000)
})

describe('live: Jupiter builds a transaction that passes Slint verification (nothing is signed or sent)', () => {
  it('SOL -> USDC and USDC -> SOL', async () => {
    const { jupQuote, jupBuild, verifyJupiterTx, WSOL } = await import('../../src/core/providers/jupiter')
    const user = '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    for (const [i, o, a, sol] of [[WSOL, USDC, 100_000_000n, true], [USDC, WSOL, 5_000_000n, false]] as const) {
      const q = await jupQuote({ inputMint: i, outputMint: o, amount: a, slippageBps: 50 })
      const tx = await jupBuild(q, user)
      expect(verifyJupiterTx(tx, { user, inMint: i, inAmount: a, solIn: sol, maxSlippageBps: 50 }).problems).toEqual([])
    }
  }, 60_000)
})

describe('live: name lookups', () => {
  it('resolves an ENS name and a TON DNS name to valid addresses', async () => {
    const { resolveName } = await import('../../src/core/providers/names')
    expect((await resolveName('vitalik.eth')).address.toLowerCase()).toBe('0xd8da6bf26964af9d7eed9e03e53415d37aa96045')
    expect((await resolveName('foundation.ton')).address).toMatch(/^UQ/)
  }, 40_000)
})
