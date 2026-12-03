import { describe, expect, it } from 'vitest'
import { parseBlockscoutNfts, parseTonNfts } from '../../src/core/nft'
import { getJson } from '../../src/core/providers/pool'

describe('live: collectibles indexers', () => {
  it('blockscout lists and our parser accepts the real shape', async () => {
    const A = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
    const items = parseBlockscoutNfts(await getJson(`https://eth.blockscout.com/api/v2/addresses/${A}/nft?type=ERC-721,ERC-1155`), 'ethereum', A)
    expect(items.length).toBeGreaterThan(5); expect(items.every(i => /^0x[0-9a-fA-F]{40}$/.test(i.contract) && /^\d+$/.test(i.tokenId))).toBe(true)
  }, 40_000)
  it('tonapi lists and our parser accepts the real shape', async () => {
    const A = 'EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8'
    const items = parseTonNfts(await getJson(`https://tonapi.io/v2/accounts/${A}/nfts?limit=20&indirect_ownership=false`), 'ton', A)
    expect(items.length).toBeGreaterThan(0); expect(items[0].contract).toMatch(/^EQ/)
  }, 40_000)
})
