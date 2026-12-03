import { describe, expect, it } from 'vitest'
import { BalanceHistory } from '../../src/main/balancehistory'

describe('live: on-chain balance history', () => {
  it('rebuilds a busy Ethereum address and a Bitcoin address from real indexers', async () => {
    const px = { id: 'flat', quotes: async () => ({ quotes: {}, missing: [] }), history: async () => ({ source: 'flat', points: Array.from({ length: 200 }, (_, i) => ({ t: Date.now() - (199 - i) * 86_400_000, v: 1000 })) }) }
    const acct = (family: string, address: string) => ({ id: family, name: family, family, network: 'mainnet', kind: 'hd', index: 0, address }) as never
    const h = new BalanceHistory(() => [acct('evm', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'), acct('bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')], px)
    const v = await h.view('USD', Date.now() - 120 * 86_400_000, Date.now())
    expect(v?.kind).toBe('chain'); expect(v!.points.length).toBeGreaterThan(50); expect(v!.points.every(p => Number.isFinite(p.v) && p.v >= 0)).toBe(true)
  }, 90_000)
})
