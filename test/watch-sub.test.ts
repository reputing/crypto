import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WatchService } from '../src/main/watch'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import { PortfolioService } from '../src/main/portfolio'
import { SubWalletService } from '../src/main/subwallets'
import type { PriceProvider } from '../src/core/providers/prices'
import type { EvmClient } from '../src/core/chains/evm'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slint-ws-'))
const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('watchlist and price alerts', () => {
  const px = { BTC: 50_000 } as Record<string, number>
  const prices: PriceProvider = { id: 'f', quotes: async t => ({ quotes: Object.fromEntries(t.filter(x => px[x] !== undefined).map(x => [x, { price: px[x], change24hPct: 0, at: 1, source: 'f' }])), missing: t.filter(x => px[x] === undefined) }), history: async () => ({ points: [], source: 'f' }) }
  it('fires once when the price crosses, never on a missing quote, and survives a restart', async () => {
    const d = tmp(); const w = new WatchService(d, prices, () => 1000); const hits: string[] = []; w.onFire = (a, p) => hits.push(`${a.ticker}@${p}`)
    w.addAlert('btc', 'above', 55_000); w.addAlert('btc', 'below', 40_000); w.addAlert('doge', 'above', 1)
    expect(await w.check()).toEqual([]); px.BTC = 56_000
    expect((await w.check()).map(a => a.dir)).toEqual(['above']); expect(await w.check()).toEqual([]); expect(hits).toEqual(['BTC@56000'])
    px.BTC = 39_000; expect((await w.check()).map(a => a.dir)).toEqual(['below'])
    const again = new WatchService(d, prices); expect(again.get().alerts.filter(a => a.firedAt).length).toBe(2); expect(again.get().alerts.find(a => a.ticker === 'DOGE')?.firedAt).toBeUndefined()
    px.BTC = 50_000
  })
  it('validates input and manages the list', () => {
    const w = new WatchService(tmp(), prices); expect(() => w.addWatch('bad ticker!')).toThrow(); expect(() => w.addAlert('BTC', 'above', 0)).toThrow(); expect(() => w.addAlert('BTC', 'above', NaN)).toThrow()
    w.addWatch('ada'); expect(w.get().watchlist).toContain('ADA'); w.addWatch('ADA'); expect(w.get().watchlist.filter(x => x === 'ADA').length).toBe(1); expect(w.removeWatch('ADA').watchlist).not.toContain('ADA')
  })
})

describe('sub-wallets', () => {
  const mk = () => {
    const dir = tmp(); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
    const sent: { to: string; value: bigint }[] = []; const bal: Record<string, bigint> = {}
    let nonce = 0
    const client = {
      getBalance: async ({ address }: any) => bal[address.toLowerCase()] ?? 0n, getTransactionCount: async () => nonce, estimateFeesPerGas: async () => ({ maxFeePerGas: 10n ** 9n, maxPriorityFeePerGas: 10n ** 8n }),
      estimateGas: async () => 21000n, readContract: async () => 0n, getChainId: async () => 11155111, getBlockNumber: async () => 1n, getTransactionReceipt: async () => { throw new Error('none') }, getTransaction: async () => { throw new Error('none') },
      sendRawTransaction: async ({ serializedTransaction }: any) => { const { parseTransaction } = await import('viem'); const t = parseTransaction(serializedTransaction); sent.push({ to: t.to!.toLowerCase(), value: t.value! }); nonce++; return '0x' }
    } as unknown as EvmClient
    svc.addAccount('evm', 'testnet', 'Kid A'); svc.addAccount('evm', 'testnet', 'Kid B')
    const accts = svc.accounts().filter(a => a.family === 'evm' && a.network === 'testnet'); const main = accts.find(a => a.index === 0)!; const kids = accts.filter(a => a.index > 0)
    const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [])
    const send = new SendService(svc, activity, () => client, () => [])
    const portfolio = { refreshNet: async () => {}, balanceOf: (_n: string, a: string) => bal[a.toLowerCase()] ?? null } as unknown as PortfolioService
    return { svc, send, sub: new SubWalletService(svc, portfolio, send), main, kids, bal, sent }
  }
  const E = 10n ** 18n
  it('shows what each wallet is missing and tops up only those below target, from the main account, to own accounts only', async () => {
    const m = mk(); m.bal[m.main.address.toLowerCase()] = 5n * E; m.bal[m.kids[0].address.toLowerCase()] = E / 2n; m.bal[m.kids[1].address.toLowerCase()] = 3n * E
    const plan = m.svc.saveSubPlan({ name: 'Spending', mainId: m.main.id, assetId: 'sepolia:testnet:native', children: [{ accountId: m.kids[0].id, target: '1' }, { accountId: m.kids[1].id, target: '2' }] })[0]
    const v = await m.sub.view(plan.id); expect(v.lines.map(l => l.action)).toEqual(['topup', 'over']); expect(v.lines[0].deltaBase).toBe((E / 2n).toString())
    const r = await m.sub.run(plan.id, 'topup'); expect(r.filter(x => x.ok && x.hash).length).toBe(1); expect(r.find(x => x.skipped)?.skipped).toBe('already at target')
    expect(m.sent).toEqual([{ to: m.kids[0].address.toLowerCase(), value: E / 2n }])
  })
  it('collect sends everything home; plan validation rejects bad shapes', async () => {
    const m = mk(); m.bal[m.kids[0].address.toLowerCase()] = E; m.bal[m.kids[1].address.toLowerCase()] = 0n; m.bal[m.main.address.toLowerCase()] = 0n
    const id = m.svc.saveSubPlan({ name: 'P', mainId: m.main.id, assetId: 'sepolia:testnet:native', children: [{ accountId: m.kids[0].id, target: '1' }, { accountId: m.kids[1].id, target: '1' }] })[0].id
    const r = await m.sub.run(id, 'collect'); expect(r.filter(x => x.hash).length).toBe(1); expect(m.sent[0].to).toBe(m.main.address.toLowerCase()); expect(m.sent[0].value).toBeGreaterThan(E - 10n ** 15n)
    const bad = (c: object[], main = m.main.id) => () => m.svc.saveSubPlan({ name: 'x', mainId: main, assetId: 'a', children: c as never })
    expect(bad([{ accountId: m.main.id, target: '1' }])).toThrow(/own smaller/); expect(bad([])).toThrow(/at least one/); expect(bad([{ accountId: m.kids[0].id, target: '1e3' }])).toThrow(/plain numbers/)
    const other = m.svc.accounts().find(a => a.family === 'evm' && a.network === 'mainnet')!; expect(bad([{ accountId: other.id, target: '1' }])).toThrow(/same chain/)
  })
  it('a hand-edited plan pointing at a foreign address cannot send: the destination must be an own account', async () => {
    const m = mk(); const id = m.svc.saveSubPlan({ name: 'P', mainId: m.main.id, assetId: 'sepolia:testnet:native', children: [{ accountId: m.kids[0].id, target: '1' }] })[0].id
    m.bal[m.main.address.toLowerCase()] = 5n * E; m.bal[m.kids[0].address.toLowerCase()] = 0n
    m.svc.removeAccount(m.kids[0].id) // the plan still names it; the run must refuse rather than guess
    await expect(m.sub.run(id, 'topup')).rejects.toThrow()
    expect(m.sent.length).toBe(0)
  })
})
