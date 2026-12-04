import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PortfolioService } from '../src/main/portfolio'
import type { AccountMeta } from '../src/main/service'
import type { PriceProvider } from '../src/core/providers/prices'

const prices: PriceProvider = { id: 'f', quotes: async () => ({ quotes: {}, missing: [] }), history: async () => ({ points: [], source: 'f' }) }
const acct = (id: string, family: string, address: string, network = 'mainnet', kind = 'seed') => ({ id, family, address, network, kind, name: id }) as unknown as AccountMeta

describe('balances per account for the swap "From account" picker', () => {
  it('reports each signing mainnet account of the chain, so the one that holds the coins can be told apart', () => {
    const accts = [acct('ton1', 'ton', 'UQempty'), acct('ton2', 'ton', 'UQfunded'), acct('tonW', 'ton', 'UQwatch', 'mainnet', 'watch'), acct('tonT', 'ton', 'UQtest', 'testnet'), acct('sol1', 'solana', 'SoL')]
    const p = new PortfolioService(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-fa-')), prices, () => accts)
    const entries = (p as unknown as { entries: Map<string, object> }).entries
    entries.set('ton|UQempty', { native: '0', held: [] }); entries.set('ton|UQfunded', { native: '20000000000', held: [{ address: 'EQjetton', balance: '5' }] })
    const r = p.balancesFor('ton:mainnet:native')
    expect(r).toEqual([{ accountId: 'ton1', balanceBase: '0' }, { accountId: 'ton2', balanceBase: '20000000000' }])
    expect(p.balancesFor('ton:mainnet:EQjetton')).toEqual([{ accountId: 'ton1', balanceBase: '0' }, { accountId: 'ton2', balanceBase: '5' }])
    expect(p.balancesFor('nonsense')).toEqual([]); expect(p.balancesFor('ton:testnet:native')).toEqual([])
  })
  it('an account never read yet is null, not zero', () => {
    const p = new PortfolioService(fs.mkdtempSync(path.join(os.tmpdir(), 'slint-fa-')), prices, () => [acct('ton1', 'ton', 'UQnew')])
    expect(p.balancesFor('ton:mainnet:native')).toEqual([{ accountId: 'ton1', balanceBase: null }])
  })
})
