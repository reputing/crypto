import { describe, expect, it } from 'vitest'
import { earnOptions } from '../src/main/earn'

describe('staking options', () => {
  it('attaches the biggest matching pool, ignores absurd rates, and still lists options when rates fail', async () => {
    const pools = { data: [
      { project: 'lido', symbol: 'STETH', chain: 'Ethereum', apy: 4.2, tvlUsd: 1e10 }, { project: 'lido', symbol: 'STETH', chain: 'Ethereum', apy: 9, tvlUsd: 5 },
      { project: 'jito-liquid-staking', symbol: 'JITOSOL', chain: 'Solana', apy: 5000, tvlUsd: 1e8 }, { project: 'rocket-pool', symbol: 'RETH', chain: 'Arbitrum', apy: 3, tvlUsd: 1e9 }
    ] }
    const o = await earnOptions(async () => pools)
    expect(o.find(x => x.id === 'lido')?.apy).toBe(4.2); expect(o.find(x => x.id === 'jito')?.apy).toBeNull(); expect(o.find(x => x.id === 'rocketpool')?.apy).toBeNull(); expect(o.length).toBe(4)
    for (const x of o) expect(x.to.split(':')[0]).toBe(x.network)
  })
})


