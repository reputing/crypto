import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NET_BY_KEY } from '../src/core/networks'
import { EndpointPool } from '../src/core/providers/pool'
import { classifyAddress, wrongNetworkMessage } from '../src/core/address'
import { parseBlockscout, parseEsplora, parseTonActions } from '../src/main/activity'
import { toCsv, probeEndpoint } from '../src/main/extra-api'
import { groupAssets } from '../src/renderer/assets'
import { fmtCompact } from '../src/shared/format'
import { WalletService } from '../src/main/service'
import type { AssetView } from '../src/shared/types'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const fast = { N: 2 ** 10, r: 8, p: 1 }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slint-feat-'))

describe('failover pool', () => {
  it('skips a failing endpoint, remembers it, and prefers the healthy one next time', async () => {
    let t = 0; const calls: string[] = []
    const pool = new EndpointPool(['https://bad', 'https://good'], () => t)
    const fn = async (u: string) => { calls.push(u); if (u === 'https://bad') throw new Error('boom'); return 'ok' }
    expect(await pool.run(fn)).toBe('ok'); expect(calls).toEqual(['https://bad', 'https://good'])
    calls.length = 0; expect(await pool.run(fn)).toBe('ok'); expect(calls).toEqual(['https://good']) // bad is cooling down
    t += 120_000; calls.length = 0; await pool.run(fn); expect(calls[0]).toBe('https://good') // good has fewer failures
  })
  it('only fails when every endpoint failed, and a 4xx (our request is wrong) is not retried on others', async () => {
    const pool = new EndpointPool(['https://a', 'https://b'])
    await expect(pool.run(async () => { throw new Error('down') })).rejects.toThrow('down')
    const calls: string[] = []; await expect(pool.run(async u => { calls.push(u); throw Object.assign(new Error('bad request'), { status: 400 }) })).rejects.toThrow('bad request'); expect(calls.length).toBe(1)
  })
  it('times out a hung endpoint and moves on', async () => {
    const pool = new EndpointPool(['https://hang', 'https://ok'])
    const r = await pool.run((u, signal) => u === 'https://hang' ? new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) : Promise.resolve('fine'), { timeoutMs: 60 })
    expect(r).toBe('fine')
  })
})

describe('wrong-network protection', () => {
  const evm = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', ton = 'UQBkiFM5WfMUBRIqf2CG9hUgyHscSdKtBZvMZ60qKyCMm48s', sol = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk', btc = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', ltc = 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh'
  it('recognises which chain an address belongs to', () => {
    expect(classifyAddress(evm).matches[0].family).toBe('evm'); expect(classifyAddress(ton).matches[0].family).toBe('ton'); expect(classifyAddress(sol).matches[0].family).toBe('solana')
    expect(classifyAddress(btc).matches[0].family).toBe('bitcoin'); expect(classifyAddress(ltc).matches[0].family).toBe('litecoin'); expect(classifyAddress('nonsense').matches).toEqual([])
  })
  it('blocks sending to an address on a different chain, with a plain explanation', () => {
    expect(wrongNetworkMessage(evm, 'evm', 'mainnet')).toBeNull(); expect(wrongNetworkMessage(ton, 'ton', 'mainnet')).toBeNull()
    expect(wrongNetworkMessage(ton, 'evm', 'mainnet')).toMatch(/TON address.*Ethereum-network/)
    expect(wrongNetworkMessage(evm, 'ton', 'mainnet')).toMatch(/Ethereum-network \(EVM\) address.*TON/); expect(wrongNetworkMessage(btc, 'litecoin', 'mainnet')).toMatch(/Bitcoin/)
    expect(wrongNetworkMessage('tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl', 'bitcoin', 'mainnet')).toMatch(/test network/); expect(wrongNetworkMessage('nonsense', 'evm', 'mainnet')).toMatch(/does not look like a valid address/)
  })
})

describe('history parsers (captured real data shapes)', () => {
  it('TON: the exact wETH jetton transfer that got stuck is parsed as an incoming unverified token', () => {
    const net = NET_BY_KEY.ton, me = 'UQBkiFM5WfMUBRIqf2CG9hUgyHscSdKtBZvMZ60qKyCMm48s'
    const actions = [{ type: 'jetton_transfer', success: true, start_utime: 1795817738, trace_id: 'rU/qYAd0xQCbg79NLL2ytnPWgTZ3u6nvFJ8zklUZu3s=', transactions: ['abc'], details: { asset: '0:5390B02112D7990918117BFC4CB39644D1B32B76E63129BCB3182A575D6F1D45', sender: '0:3CC1AF31236CA2DF3B5AB8C0DC5F266C35BF9E9325F327AB6BF69839A4E1AA0E', receiver: '0:6488533959F31405122A7F6086F61520C87B1C49D2AD059BCC67AD2A2B208C9B', amount: '12230137391609532' } }]
    const book = { '0:6488533959F31405122A7F6086F61520C87B1C49D2AD059BCC67AD2A2B208C9B': { user_friendly: me }, '0:5390B02112D7990918117BFC4CB39644D1B32B76E63129BCB3182A575D6F1D45': { user_friendly: 'EQBTkLAhEteZCRgRe_xMs5ZE0bMrduYxKbyzGCpXXW8dRWOT' } }
    const meta = { '0:5390B02112D7990918117BFC4CB39644D1B32B76E63129BCB3182A575D6F1D45': { token_info: [{ type: 'jetton_masters', name: 'Wrapped Ether', symbol: 'WETH', extra: { decimals: '18' } }] } }
    const [i] = parseTonActions(net, me, 'acc', actions, book, meta)
    expect(i).toMatchObject({ direction: 'in', symbol: 'WETH (unverified)', amountBase: '12230137391609532', decimals: 18, status: 'confirmed', network: 'ton' })
  })
  it('Ethereum Blockscout: incoming native, internal and token transfers; failed txs marked failed', () => {
    const net = NET_BY_KEY.ethereum, me = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
    const other = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
    const txs = [{ hash: '0x01', from: { hash: other }, to: { hash: me }, value: '250000000000000000', timestamp: '2026-01-31T10:24:00Z', status: 'ok' }, { hash: '0x02', from: { hash: me }, to: { hash: other }, value: '1', timestamp: '2026-01-30T10:24:00Z', status: 'error', result: 'out of gas' }, { hash: '0x03', from: { hash: other }, to: { hash: me }, value: '0', timestamp: '2026-01-29T10:24:00Z', status: 'ok' }]
    const internal = [{ transaction_hash: '0x04', index: 1, from: { hash: other }, to: { hash: me }, value: '5', timestamp: '2026-01-28T00:00:00Z', success: true }]
    const transfers = [{ transaction_hash: '0x05', log_index: 3, from: { hash: other }, to: { hash: me }, total: { value: '2500000', decimals: '6' }, token: { address_hash: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' }, timestamp: '2026-01-27T00:00:00Z' }]
    const out = parseBlockscout(net, me, 'a', txs, internal, transfers)
    expect(out.map(o => [o.hash, o.direction, o.status, o.symbol])).toEqual([['0x01', 'in', 'confirmed', 'ETH'], ['0x02', 'out', 'failed', 'ETH'], ['0x04', 'in', 'confirmed', 'ETH'], ['0x05', 'in', 'confirmed', 'USDC']])
    expect(out[0].explorerUrl).toBe('https://etherscan.io/tx/0x01')
  })
  it('esplora: net amount and direction for Bitcoin and Litecoin', () => {
    const addr = 'bc1qme'; const tx = { txid: 'a'.repeat(64), status: { confirmed: true, block_time: 1700000000 }, vin: [{ prevout: { scriptpubkey_address: addr, value: 10_000 } }], vout: [{ scriptpubkey_address: 'other', value: 6_000 }, { scriptpubkey_address: addr, value: 3_800 }] }
    const [o] = parseEsplora(NET_BY_KEY.bitcoin, addr, 'a', [tx], 0); expect(o).toMatchObject({ direction: 'out', amountBase: '6200', status: 'confirmed' }) // net out = 10000 - 3800
    expect(parseEsplora(NET_BY_KEY.litecoin, addr, 'a', [{ ...tx, status: { confirmed: false } }], 5000)[0].status).toBe('pending')
  })
})

describe('asset grouping', () => {
  const mk = (p: Partial<AssetView>): AssetView => ({ id: 'x', chain: 'evm', network: 'ethereum', chainLabel: 'Ethereum', symbol: 'ETH', name: 'Ethereum', decimals: 18, dp: 8, balanceBase: '0', priceTicker: 'ETH', price: 2000, fiat: 0, change24hPct: null, allocation: null, native: true, color: '#fff', listed: true, source: 'native', group: 'ETH', accountIds: [], ...p })
  it('merges the same asset across networks, sums across different decimals, hides empty non-primary networks', () => {
    const { groups } = groupAssets([
      mk({ id: 'ethereum:mainnet:native', balanceBase: '1000000000000000000', fiat: 2000 }), mk({ id: 'base:mainnet:native', network: 'base', chainLabel: 'Base', balanceBase: '500000000000000000', fiat: 1000 }), mk({ id: 'optimism:mainnet:native', network: 'optimism', chainLabel: 'Optimism' }),
      mk({ id: 'ethereum:mainnet:usdc', network: 'ethereum', native: false, symbol: 'USDC', name: 'USD Coin', group: 'USDC', decimals: 6, dp: 2, source: 'registry', balanceBase: '1500000', fiat: 1.5 }),
      mk({ id: 'bsc:mainnet:usdc', network: 'bsc', chainLabel: 'BNB Chain', native: false, symbol: 'USDC', name: 'USD Coin', group: 'USDC', decimals: 18, dp: 2, source: 'registry', balanceBase: '2000000000000000000', fiat: 2 }),
      mk({ id: 'polygon:mainnet:native', network: 'polygon', symbol: 'POL', group: 'POL', balanceBase: '0' })
    ], 'mainnet')
    const eth = groups.find(g => g.key === 'ETH')!, usdc = groups.find(g => g.key === 'USDC')!
    expect(eth.members.length).toBe(3); expect(eth.balance!.base).toBe(1500000000000000000n); expect(eth.fiat).toBe(3000)
    expect(usdc.balance).toEqual({ base: 3500000000000000000n, decimals: 18 }); expect(usdc.fiat).toBe(3.5); expect(groups.some(g => g.key === 'POL')).toBe(false)
  })
  it('an unavailable network makes the total partial, never zero; unverified tokens stay out of groups', () => {
    const { groups, unverified } = groupAssets([mk({ id: 'a', balanceBase: '1000000000000000000', fiat: 2000 }), mk({ id: 'b', network: 'base', balanceBase: null, fiat: null }), mk({ id: 'u', native: false, listed: false, source: 'discovered', group: undefined, symbol: 'WETH', balanceBase: '5' })], 'mainnet')
    expect(groups[0].partial).toBe(true); expect(groups[0].balance!.base).toBe(10n ** 18n); expect(unverified.length).toBe(1); expect(groups.some(g => g.symbol === 'WETH')).toBe(false)
  })
})

describe('formatting + csv safety', () => {
  it('small chart axis values are not rounded to $0', () => { expect(fmtCompact(0.02)).toBe('$0.0200'); expect(fmtCompact(12.5)).toBe('$12.50'); expect(fmtCompact(12800)).toBe('$12.8K'); expect(fmtCompact(0)).toBe('$0') })
  it('CSV quotes every field and neutralises spreadsheet formulas', () => { expect(toCsv([['=HYPERLINK("x")', 'a,b', '+1', 'ok']])).toBe(`"'=HYPERLINK(""x"")","a,b","'+1","ok"\r\n`) })
})

describe('custom endpoint probing', () => {
  it('rejects non-https, unknown networks and malformed URLs before any request', async () => {
    await expect(probeEndpoint('ethereum', 'http://example.com')).rejects.toThrow(/https/); await expect(probeEndpoint('nope', 'https://x.y')).rejects.toThrow(/Unknown network/); await expect(probeEndpoint('ethereum', 'not a url')).rejects.toThrow(/valid URL/)
  })
  it('refuses an endpoint on a different chain (mainnet/testnet mix-up)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ result: '0xaa36a7' })))
    await expect(probeEndpoint('ethereum', 'https://sepolia.example')).rejects.toThrow(/chain 11155111, not Ethereum/); spy.mockRestore()
  })
})

describe('vault features: profile, contacts, tokens, keys, backup, migration', () => {
  let svc: WalletService
  beforeEach(() => { svc = new WalletService(tmp(), fast); svc.finishImport(M, '', 'password number 1') })
  it('has accounts for all five chains on both environments; TON versions differ', () => {
    const a = svc.accounts(); for (const f of ['bitcoin', 'litecoin', 'evm', 'solana', 'ton']) for (const n of ['mainnet', 'testnet']) expect(a.some(x => x.family === f && x.network === n)).toBe(true)
    const ton = svc.previewImport(M).find(x => x.family === 'ton') as any; expect(ton.alts.map((x: any) => x.variant)).toEqual(['v4r2', 'v5r1']); expect(ton.alts[0].address).not.toBe(ton.alts[1].address)
  })
  it('profile name/avatar persist across lock/unlock and reject non-image avatars', () => {
    svc.setProfile({ name: '  Mochi  ', avatar: { kind: 'preset', id: 'cat' } }); expect(svc.profile().name).toBe('Mochi')
    expect(() => svc.setProfile({ name: 'x', avatar: { kind: 'image', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' } })).toThrow(/invalid/)
    svc.lock(); svc.unlock('password number 1'); expect(svc.profile().name).toBe('Mochi')
  })
  it('contacts are saved per network and survive restart; custom tokens too', () => {
    svc.saveContact({ name: 'Sam', family: 'evm', network: 'mainnet', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }); svc.addCustomToken({ net: 'base', address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 })
    svc.lock(); svc.unlock('password number 1'); expect(svc.contacts()[0]).toMatchObject({ name: 'Sam', network: 'mainnet' }); expect(svc.customTokens().length).toBe(1)
  })
  it('revealKey needs the password and returns wallet-compatible formats per chain', () => {
    const evm = svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet')!
    expect(() => svc.revealKey('wrong password!!', evm.id)).toThrow()
    expect(svc.revealKey('password number 1', evm.id).value).toMatch(/^0x[0-9a-f]{64}$/)
    expect(svc.revealKey('password number 1', svc.accounts().find(a => a.family === 'bitcoin' && a.network === 'mainnet')!.id).value).toMatch(/^[KL][1-9A-HJ-NP-Za-km-z]{51}$/) // compressed WIF
    expect(svc.revealKey('password number 1', svc.accounts().find(a => a.family === 'solana' && a.network === 'mainnet')!.id).value.length).toBeGreaterThan(80)
    expect(svc.revealKey('password number 1', svc.accounts().find(a => a.family === 'litecoin' && a.network === 'mainnet')!.id).value).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{51}$/) // LTC WIF prefix 0xb0 -> T
  })
  it('imports a 24-word TON phrase as a standalone signing account and refuses an invalid one', async () => {
    await expect(svc.previewTonPhrase('abandon '.repeat(23) + 'about')).rejects.toThrow(/valid 24-word/)
    const { mnemonicNew } = await import('@ton/crypto'); const words = await mnemonicNew(24)
    const prev = await svc.previewTonPhrase(words.join(' ')); expect(prev.length).toBe(2)
    const accts = await svc.importTonPhrase(words.join(' '), 'v4r2', 'My Telegram wallet'); const imp = accts.find(a => a.kind === 'imported' && a.network === 'mainnet')!
    expect(imp.address).toBe(prev[0].address); const k = svc._privateKey(imp.id); expect(k.length).toBe(32)
    expect(() => svc.revealKey('wrong password!!', imp.id)).toThrow(); expect(svc.revealKey('password number 1', imp.id).format).toMatch(/seed/)
  })
  it('backup round trip restores names, contacts, profile and watch-only accounts onto a fresh vault, never secrets', () => {
    svc.rename(svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet')!.id, 'Savings'); svc.saveContact({ name: 'Sam', family: 'evm', network: 'mainnet', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }); svc.addWatch('evm', 'mainnet', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'Friend'); svc.setProfile({ name: 'Mochi', avatar: { kind: 'preset', id: 'cat' } })
    const b = svc.backupPayload(); expect(JSON.stringify(b)).not.toMatch(/mnemonic|passphrase|seedHex|abandon/)
    const fresh = new WalletService(tmp(), fast); fresh.finishImport(M, '', 'password number 2'); fresh.restoreBackup(JSON.parse(JSON.stringify(b)))
    expect(fresh.accounts().find(a => a.family === 'evm' && a.network === 'mainnet' && a.kind === 'hd')!.name).toBe('Savings'); expect(fresh.accounts().some(a => a.kind === 'watch' && a.name === 'Friend')).toBe(true)
    expect(fresh.contacts()[0].name).toBe('Sam'); expect(fresh.profile().name).toBe('Mochi')
  })
  it('an older vault (no litecoin/ton/profile) is migrated on unlock without changing existing addresses', () => {
    const before = svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet')!.address
    const raw = (svc as any).store.unlock('password number 1') as any; raw.accounts = raw.accounts.filter((a: any) => a.family !== 'ton' && a.family !== 'litecoin'); delete raw.profile; delete raw.contacts; raw.schema = 1
    ;(svc as any).store.write(raw, 'password number 1'); svc.lock()
    const a = svc.unlock('password number 1'); expect(a.some(x => x.family === 'ton')).toBe(true); expect(a.some(x => x.family === 'litecoin')).toBe(true); expect(a.find(x => x.family === 'evm' && x.network === 'mainnet')!.address).toBe(before); expect(svc.profile()).toBeTruthy()
  })
})

import { parseTonFriendly } from '../src/core/address'
import { Address } from '@ton/core'
describe('pure TON address parser (renderer-safe) agrees with @ton/core', () => {
  it('accepts valid addresses in every flag combination and rejects corrupted ones', () => {
    const a = Address.parse('0:6488533959f31405122a7f6086f61520c87b1c49d2ad059bcc67ad2a2b208c9b')
    for (const bounceable of [true, false]) for (const testOnly of [true, false]) { const f = a.toString({ bounceable, testOnly }); expect(parseTonFriendly(f)).toMatchObject({ bounceable, testOnly, workchain: 0 }) }
    const f = a.toString({ bounceable: false }); expect(parseTonFriendly(f.slice(0, -2) + (f.endsWith('A') ? 'B' : 'A') + f.slice(-1))).toBeNull(); expect(parseTonFriendly('UQ' + 'x'.repeat(46))).toBeNull(); expect(parseTonFriendly('')).toBeNull()
  })
})
