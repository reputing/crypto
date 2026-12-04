import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WalletService } from '../src/main/service'
import { CrossChainService, type BridgePorts } from '../src/main/crosschain'
import { findBridgeToken, parseQuote, toBridgeTokens, type RawToken } from '../src/core/providers/intents'
import type { SendService } from '../src/main/send'
import { FEES } from '../src/shared/fees'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const RAW: RawToken[] = [
  { assetId: 'nep245:v2_1.omni.hot.tg:1117_', decimals: 9, blockchain: 'ton', symbol: 'GRAM', price: 0.88 },
  { assetId: 'nep141:eth.omft.near', decimals: 18, blockchain: 'eth', symbol: 'ETH', price: 1600 },
  { assetId: 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near', decimals: 6, blockchain: 'eth', symbol: 'USDT', contractAddress: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
  { assetId: 'nep141:bnb.omdep.near', decimals: 18, blockchain: 'bsc', symbol: 'BNB(DEPRECATED)' },
  { assetId: 'x', decimals: 8, blockchain: 'btc', symbol: 'BTC(OMNI)' },
  { assetId: 'nep141:btc.omft.near', decimals: 8, blockchain: 'btc', symbol: 'BTC' },
  { assetId: 'y', decimals: 8, blockchain: 'xrp', symbol: 'XRP' }
]
const list = toBridgeTokens(RAW)
const DEP = 'UQDMOFUxobVeAT5YGee8sDBoWGSPkahog_Jf_aSiqQWnnH0Z'

describe('cross-chain token list', () => {
  it('maps provider tokens to Slint asset ids and drops deprecated, duplicate and unsupported rows', () => {
    expect(list.map(t => t.id).sort()).toEqual(['bitcoin:mainnet:native', 'ethereum:mainnet:0xdac17f958d2ee523a2206206994597c13d831ec7', 'ethereum:mainnet:native', 'ton:mainnet:native'])
    expect(findBridgeToken(list, 'ethereum:mainnet:0xDAC17F958D2EE523A2206206994597C13D831EC7')?.symbol).toBe('USDT')
    expect(list.find(t => t.id === 'ton:mainnet:native')?.symbol).toBe('TON') // listed as GRAM by the provider
  })
})

describe('quote verification', () => {
  const origin = findBridgeToken(list, 'ton:mainnet:native')!, dest = findBridgeToken(list, 'ethereum:mainnet:native')!
  const q = { origin, dest, amount: 5_000_000_000n, refundTo: 'EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8', recipient: '0x1111111111111111111111111111111111111111', slippageBps: 100, deadlineMs: 0 }
  const good = () => ({ quote: { amountIn: '5000000000', amountOut: '2673525407985187', minAmountOut: '2646790153905335', depositAddress: DEP, timeEstimate: 74 }, quoteRequest: { originAsset: origin.assetId, destinationAsset: dest.assetId, amount: '5000000000', recipient: q.recipient, refundTo: q.refundTo } })
  it('accepts a matching quote', () => expect(parseQuote(good(), q).depositAddress).toBe(DEP))
  it.each([
    ['other destination asset', (j: any) => { j.quoteRequest.destinationAsset = 'nep141:btc.omft.near' }],
    ['other amount', (j: any) => { j.quote.amountIn = '4000000000' }],
    ['other recipient', (j: any) => { j.quoteRequest.recipient = '0x2222222222222222222222222222222222222222' }],
    ['other refund address', (j: any) => { j.quoteRequest.refundTo = DEP }],
    ['deposit address invalid for the sell chain', (j: any) => { j.quote.depositAddress = '0x1111111111111111111111111111111111111111' }],
    ['no deposit address', (j: any) => { delete j.quote.depositAddress }],
    ['minimum above expected', (j: any) => { j.quote.minAmountOut = '9999999999999999' }]
  ])('rejects %s', (_n, mutate) => { const j = good(); mutate(j); expect(() => parseQuote(j, q)).toThrow(/does not match/) })
})

describe('cross-chain service', () => {
  const mk = () => {
    const svc = new WalletService(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-cc-')), 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
    const ton = svc.accounts().find(a => a.family === 'ton' && a.network === 'mainnet')!
    const sent: { to: string; amount: string }[] = []; let progress: any = { state: 'PENDING_DEPOSIT' }
    const send = {
      prepare: async (p: any) => { sent.push({ to: p.to, amount: p.amount }); return { id: 'r1', to: p.to, amountBase: '5000000000' } }, cancel: () => {}, confirm: async () => ({ hash: 'abc', explorerUrl: 'https://x/abc' })
    } as unknown as SendService
    const ports: BridgePorts = {
      tokens: async () => list, progress: async () => progress,
      quote: async r => ({ depositAddress: DEP, amountIn: r.amount, amountOut: 2_000_000_000_000_000n, minAmountOut: 1_900_000_000_000_000n, timeEstimateSec: 74, deadline: null, amountInUsd: 4.4, amountOutUsd: 4.3 })
    }
    return { svc, ton, sent, setProgress: (p: any) => { progress = p }, cross: new CrossChainService(svc, send, ports, () => Date.now(), 5) }
  }
  it('quotes into your own account by default, flags a foreign recipient, and refuses bad addresses', async () => {
    const { cross, ton } = mk()
    const r = await cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })
    expect(r.recipientIsOwn).toBe(true); expect(r.depositAddress).toBe(DEP); expect(r.sell.amountBase).toBe('5000000000')
    const f = await cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5', recipient: '0x1111111111111111111111111111111111111111' })
    expect(f.recipientIsOwn).toBe(false); expect(f.warnings.join(' ')).toMatch(/not one of your accounts/)
    await expect(cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5', recipient: 'nonsense' })).rejects.toThrow(/valid/)
    await expect(cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ton:mainnet:native', amount: '5' })).rejects.toThrow(/different/)
    await expect(cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '0' })).rejects.toThrow()
  })
  it('sends exactly the quoted amount to the deposit address, follows the provider, and runs once', async () => {
    const { cross, ton, sent, setProgress } = mk()
    const r = await cross.quote({ accountId: ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })
    cross.confirm(r.id); expect(() => cross.confirm(r.id)).toThrow(/already started/)
    await new Promise(res => setTimeout(res, 30)); expect(sent).toEqual([{ to: DEP, amount: '5.05' }, { to: DEP, amount: '5' }]); // the quote's dry run (amount plus Slint's 1%), then the real transfer; expect(cross.status(r.id)).toMatchObject({ send: 'done', sendHash: 'abc', finished: false })
    setProgress({ state: 'SUCCESS', outHash: '0xfeed', outUrl: 'https://etherscan.io/tx/0xfeed' })
    await new Promise(res => setTimeout(res, 40)); expect(cross.status(r.id)).toMatchObject({ finished: true, ok: true, outHash: '0xfeed' })
  })
  it('reports a refund honestly and rejects a transfer that does not match the quote', async () => {
    const a = mk(); const r = await a.cross.quote({ accountId: a.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })
    a.setProgress({ state: 'REFUNDED' }); a.cross.confirm(r.id); await new Promise(res => setTimeout(res, 40))
    expect(a.cross.status(r.id)).toMatchObject({ finished: true, ok: false }); expect(a.cross.status(r.id).error).toMatch(/refunded/)
    const b = mk(); const q2 = await b.cross.quote({ accountId: b.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })
    ;(b.cross as any).send.prepare = async (p: any) => ({ id: 'z', to: 'EQ-other', amountBase: '5000000000' })
    b.cross.confirm(q2.id); await new Promise(res => setTimeout(res, 30)); expect(b.cross.status(q2.id)).toMatchObject({ send: 'failed', finished: true }); expect(b.cross.status(q2.id).error).toMatch(/does not match/)
  })
  it('charges Slint\'s own cross-chain fee as a separate transfer, shown in the review and requested at the bridge rate', async () => {
    const m = mk(); const opts: any[] = []
    ;(m.cross as any).send.prepare = async (p: any, o: any) => { opts.push(o); return { id: 'r1', to: p.to, amountBase: '5000000000' } }
    const r = await m.cross.quote({ accountId: m.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })
    expect(r.fee).toEqual({ bps: 100, amountBase: '50000000', to: FEES.tonAddress }) // 1% of 5 TON
    m.cross.confirm(r.id); await new Promise(res => setTimeout(res, 30))
    expect(opts[1]).toEqual({ fee: true, feeBps: 100 })
  })
  it('takes no fee for a chain with no fee address, or when the rate is 0', async () => {
    const m = mk(); const keep = { a: FEES.tonAddress, b: FEES.bridgeBps }
    try {
      ;(FEES as any).tonAddress = ''; expect((await m.cross.quote({ accountId: m.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })).fee).toBeNull()
      ;(FEES as any).tonAddress = keep.a; ;(FEES as any).bridgeBps = 0; expect((await m.cross.quote({ accountId: m.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '5' })).fee).toBeNull()
    } finally { (FEES as any).tonAddress = keep.a; (FEES as any).bridgeBps = keep.b }
  })
  it('refuses a quote the balance cannot pay for, before anything is confirmed', async () => {
    const m = mk(); let real = 0
    ;(m.cross as any).send.prepare = async () => { real++; throw new Error('Insufficient balance for the amount plus network fee') }
    await expect(m.cross.quote({ accountId: m.ton.id, from: 'ton:mainnet:native', to: 'ethereum:mainnet:native', amount: '18' })).rejects.toThrow(/Insufficient balance.*Sell a little less/); expect(real).toBe(1)
  })
})
