import { Address, Cell } from '@ton/core'
import { decodeFunctionData } from 'viem'
import { describe, expect, it } from 'vitest'
import { NFT_ABI, encodeEvmNftTransfer, imageUrl, isPrivateIp, parseBlockscoutNfts, parseTonNfts, tonNftTransferBody } from '../src/core/nft'

const A = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', B = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
describe('nft', () => {
  it('parses blockscout items, drops malformed ones and flags spam', () => {
    const j = { items: [
      { token_type: 'ERC-721', id: '567', value: '1', image_url: 'ipfs://abc', metadata: { name: 'Cool #567' }, token: { address_hash: B.toLowerCase(), name: 'Cool', reputation: 'ok' } },
      { token_type: 'ERC-1155', id: '9', value: '5', metadata: null, token: { address_hash: A, name: 'Pass', reputation: 'scam' } },
      { token_type: 'ERC-20', id: '1', token: { address_hash: A } }, { token_type: 'ERC-721', id: 'x', token: { address_hash: A } }, { token_type: 'ERC-721', id: '1', token: { address_hash: 'nope' } }, { token_type: 'ERC-1155', id: '1', value: '0', token: { address_hash: A } }] }
    const r = parseBlockscoutNfts(j, 'ethereum', A); expect(r.map(x => [x.standard, x.tokenId, x.amount, x.spam])).toEqual([['ERC-721', '567', '1', false], ['ERC-1155', '9', '5', true]])
    expect(r[0].contract).toBe(B); expect(r[1].name).toBe('Pass #9'); expect(parseBlockscoutNfts(null, 'x', A)).toEqual([]); expect(parseBlockscoutNfts({ items: 'x' }, 'x', A)).toEqual([])
  })
  it('parses tonapi items with friendly addresses and trusted previews', () => {
    const j = { nft_items: [{ address: '0:79b49e9d8b6a216a17261f34bef49c8f87608ede8d944f17c38f233ce2e9c7ae', index: 398, collection: { name: 'Degenphone Voucher' }, metadata: { name: 'Voucher 15%', image: 'https://x.test/a.png' }, previews: [{ resolution: '5x5', url: 'https://cache.tonapi.io/a' }, { resolution: '500x500', url: 'https://cache.tonapi.io/b' }], trust: 'none' }, { address: 'garbage' }, { address: '0:79b49e9d8b6a216a17261f34bef49c8f87608ede8d944f17c38f233ce2e9c7ae', trust: 'blacklist', metadata: {} }] }
    const r = parseTonNfts(j, 'ton', 'UQx'); expect(r).toHaveLength(2); expect(r[0].image).toBe('https://cache.tonapi.io/b'); expect(r[0].contract).toMatch(/^EQ/); expect(r[1].spam).toBe(true); expect(r[1].name).toMatch(/No collection/)
  })
  it('encodes ERC-721 and ERC-1155 transfers with the right arguments', () => {
    const d721 = decodeFunctionData({ abi: NFT_ABI['ERC-721'], data: encodeEvmNftTransfer('ERC-721', A, B, 567n, 1n) }); expect(d721.functionName).toBe('safeTransferFrom'); expect(d721.args).toEqual([A, B, 567n])
    const d1155 = decodeFunctionData({ abi: NFT_ABI['ERC-1155'], data: encodeEvmNftTransfer('ERC-1155', A, B, 9n, 3n) }); expect(d1155.args).toEqual([A, B, 9n, 3n, '0x'])
  })
  it('builds a TEP-62 transfer body', () => {
    const me = Address.parse('EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8'), you = Address.parse('0:79b49e9d8b6a216a17261f34bef49c8f87608ede8d944f17c38f233ce2e9c7ae')
    const s = tonNftTransferBody(you, me, 7n).beginParse(); expect(s.loadUint(32)).toBe(0x5fcc3d14); expect(s.loadUintBig(64)).toBe(7n); expect(s.loadAddress().equals(you)).toBe(true); expect(s.loadAddress().equals(me)).toBe(true); expect(s.loadBit()).toBe(false); expect(s.loadCoins()).toBe(1n)
    expect(Cell.EMPTY).toBeDefined()
  })
  it('only ever fetches public https images', () => {
    expect(imageUrl('ipfs://QmX/1.png')).toBe('https://ipfs.io/ipfs/QmX/1.png'); expect(imageUrl('ipfs://ipfs/QmX')).toBe('https://ipfs.io/ipfs/QmX'); expect(imageUrl('http://a.example/x.png')).toBe('https://a.example/x.png')
    for (const bad of ['file:///etc/passwd', 'data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', 'https://user:pw@a.example/x', '', 'not a url']) expect(imageUrl(bad), bad).toBeNull(); expect(imageUrl(null)).toBeNull()
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '172.16.5.5', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) expect(isPrivateIp(ip), ip).toBe(true)
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111']) expect(isPrivateIp(ip), ip).toBe(false)
  })
})

import { NftService } from '../src/main/nft'
describe('NftService.image', () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const mk = (resolve: string[], resp: Response, calls: string[] = []) => new NftService({} as never, async () => ({}), async () => resolve, (async (u: string) => { calls.push(u); return resp.clone() }) as never)
  it('returns a data URL for a public image', async () => {
    const calls: string[] = []; const s = mk(['93.184.216.34'], new Response(png, { headers: { 'content-type': 'image/png' } }), calls)
    expect(await s.image('ipfs://QmX/a.png')).toMatch(/^data:image\/png;base64,/); expect(calls).toEqual(['https://ipfs.io/ipfs/QmX/a.png'])
  })
  it('refuses private hosts, redirects, wrong types, huge files and bad schemes without fetching', async () => {
    const calls: string[] = []
    expect(await mk(['127.0.0.1'], new Response(png, { headers: { 'content-type': 'image/png' } }), calls).image('https://evil.example/a.png')).toBeNull()
    expect(await mk(['93.184.216.34', '10.0.0.5'], new Response(png, { headers: { 'content-type': 'image/png' } }), calls).image('https://evil.example/a.png')).toBeNull(); expect(calls).toEqual([])
    expect(await mk(['93.184.216.34'], new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } })).image('https://a.example/a.png')).toBeNull()
    expect(await mk(['93.184.216.34'], new Response('<html>', { headers: { 'content-type': 'text/html' } })).image('https://a.example/a.png')).toBeNull()
    expect(await mk(['93.184.216.34'], new Response(Buffer.alloc(2_000_000), { headers: { 'content-type': 'image/png' } })).image('https://a.example/a.png')).toBeNull()
    expect(await mk([], new Response(png, { headers: { 'content-type': 'image/png' } }), calls).image('file:///etc/passwd')).toBeNull(); expect(await mk([], new Response(png), calls).image('https://127.0.0.1/a.png')).toBeNull(); expect(calls).toEqual([])
  })
  it('passes small inline images through and rejects script-bearing or oversized data URLs', async () => {
    const s = mk([], new Response(null)); const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
    expect(await s.image(svg)).toBe(svg); expect(await s.image('data:text/html;base64,AAAA')).toBeNull(); expect(await s.image('data:image/svg+xml,<svg onload=alert(1)>')).toBeNull()
  })
})

import { parseToncenterNfts } from '../src/core/nft'
import { tonNftOwner } from '../src/main/nft'
describe('toncenter fallback', () => {
  const j = { nft_items: [{ address: '0:04A7708F8488A3DD649284D9C59A05AD62439D78EC60BA6108F3EF711FA3D40E', index: '52', collection_address: '0:01858AD271D6B889FDC3373F2BBE7CC42BF8B0A0913C40EE8B134F8D26963DAC', owner_address: '0:5F00DECB7DA51881764DC3959CEC60609045F6CA1B89E646BDE49D492705D77F', content: { image: 'https://x.test/a.jpg', name: 'Voucher' } }, { address: 'junk' }],
    metadata: { '0:01858AD271D6B889FDC3373F2BBE7CC42BF8B0A0913C40EE8B134F8D26963DAC': { token_info: [{ name: 'Ton Weekly Raffle', is_scam: true }] } } }
  it('parses items, collection names and scam flags', () => {
    const r = parseToncenterNfts(j, 'ton', 'UQx'); expect(r).toHaveLength(1); expect(r[0]).toMatchObject({ name: 'Voucher', collection: 'Ton Weekly Raffle', spam: true, image: 'https://x.test/a.jpg' }); expect(r[0].contract).toMatch(/^EQ/); expect(parseToncenterNfts(null, 'ton', 'x')).toEqual([])
  })
  it('lists via toncenter when tonapi is unreachable, and shows why when both fail', async () => {
    const dead = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
    const mkSvc = (json: (u: string) => Promise<any>) => new NftService({ accounts: () => [{ id: 'a', family: 'ton', network: 'mainnet', kind: 'hd', address: 'UQANJH8FtEJ6f7D2O10tA3mOhpOtuhgZ3Pz0RhkGMs7EUtnD' }, { id: 'b', family: 'ton', network: 'mainnet', kind: 'hd', address: 'UQANJH8FtEJ6f7D2O10tA3mOhpOtuhgZ3Pz0RhkGMs7EUtnD' }] } as never, json)
    const ok = await mkSvc(async u => { if (u.includes('tonapi.io')) throw dead; return j }).list('mainnet'); expect(ok.errors).toEqual([]); expect(ok.items).toHaveLength(1)
    const bad = await mkSvc(async () => { throw dead }).list('mainnet'); expect(bad.errors).toHaveLength(1); expect(bad.errors[0]).toMatch(/fetch failed \(ECONNRESET\); fallback: fetch failed \(ECONNRESET\)/) // one line, not one per account
    expect(await tonNftOwner('ton', 'EQx', async u => { if (u.includes('tonapi.io')) throw dead; return j })).toBe('0:5F00DECB7DA51881764DC3959CEC60609045F6CA1B89E646BDE49D492705D77F')
  })
})
