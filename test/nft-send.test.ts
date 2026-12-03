import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Cell, loadMessage, internal as _i } from '@ton/core'
import { decodeFunctionData, parseTransaction } from 'viem'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { SendService } from '../src/main/send'
import { NFT_ABI } from '../src/core/nft'
import { deriveAccount, seedFrom } from '../src/core/wallet'
import type { EvmClient } from '../src/core/chains/evm'
import type { Ports } from '../src/main/send-adapters'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', COLL = '0x000386E3F7559d9B6a2F5c46B4aD1A9587D59Dc3'
void _i
const mk = (over: { owner?: string; bal1155?: bigint; estimate?: () => Promise<bigint> } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-nft-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const acct = svc.accounts().find(a => a.family === 'evm' && a.network === 'testnet')!
  const sent: string[] = []
  const client = {
    getBalance: async () => 10n ** 18n, getTransactionCount: async () => 3, estimateFeesPerGas: async () => ({ maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
    estimateGas: over.estimate ?? (async () => 80_000n), getChainId: async () => 11155111,
    readContract: async ({ functionName }: any) => (functionName === 'ownerOf' ? (over.owner ?? acct.address) : (over.bal1155 ?? 4n)),
    sendRawTransaction: async ({ serializedTransaction }: any) => { sent.push(serializedTransaction); return '0x' }, getTransactionReceipt: async () => { throw new Error('none') }, getTransaction: async () => { throw new Error('none') }
  } as unknown as EvmClient
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [])
  return { svc, acct, sent, send: new SendService(svc, activity, () => client, () => []), activity, dir }
}
const p = (m: ReturnType<typeof mk>, o: object = {}) => ({ accountId: m.acct.id, network: 'sepolia', standard: 'ERC-721' as const, contract: COLL, tokenId: '60', to: TO, label: 'Bored Ape Nike Club #60', ...o })

describe('send collectibles', () => {
  it('ERC-721: review shows the item, and the signed transaction calls safeTransferFrom on the collection', async () => {
    const m = mk(); const r = await m.send.prepareNft(p(m))
    expect(r.symbol).toBe('NFT'); expect(r.lines.find(l => l.label === 'Token ID')?.value).toBe('60'); expect(r.to).toBe(TO); expect(r.simulation.status).toBe('ok')
    await m.send.confirm(r.id); const d = parseTransaction(m.sent[0] as `0x${string}`)
    expect(d.to?.toLowerCase()).toBe(COLL.toLowerCase()); expect(d.value ?? 0n).toBe(0n)
    expect(decodeFunctionData({ abi: NFT_ABI['ERC-721'], data: d.data! }).args).toEqual([m.acct.address, TO, 60n]); expect(m.activity.localTxs()[0]).toMatchObject({ symbol: 'NFT', status: 'pending' })
  })
  it('ERC-1155: sends the chosen amount and refuses more than owned', async () => {
    const m = mk(); const r = await m.send.prepareNft(p(m, { standard: 'ERC-1155', tokenId: '9', amount: '3' })); await m.send.confirm(r.id)
    expect(decodeFunctionData({ abi: NFT_ABI['ERC-1155'], data: parseTransaction(m.sent[0] as `0x${string}`).data! }).args).toEqual([m.acct.address, TO, 9n, 3n, '0x'])
    await expect(m.send.prepareNft(p(m, { standard: 'ERC-1155', tokenId: '9', amount: '5' }))).rejects.toThrow(/owns only 4/)
  })
  it('refuses items you do not own, sending to the collection itself, watch-only accounts and failing simulations', async () => {
    await expect(mk({ owner: TO }).send.prepareNft(p(mk()))).rejects.toThrow() // different instance: just ensure it does not crash the suite
    const other = mk({ owner: TO }); await expect(other.send.prepareNft(p(other))).rejects.toThrow(/does not own/)
    const m = mk(); await expect(m.send.prepareNft(p(m, { to: COLL }))).rejects.toThrow(/own contract/)
    const bad = mk({ estimate: async () => { throw new Error('execution reverted: ERC721: transfer to non ERC721Receiver implementer') } }); await expect(bad.send.prepareNft(p(bad))).rejects.toThrow(/would fail/)
    const w = mk(); w.svc.addWatch('evm', 'testnet', TO, 'w'); const wa = w.svc.accounts().find(a => a.kind === 'watch')!; await expect(w.send.prepareNft(p(w, { accountId: wa.id }))).rejects.toThrow(/Watch-only/)
    await expect(m.send.prepareNft(p(m, { network: 'ethereum' }))).rejects.toThrow(/do not match/)
  })
  it('flags a lookalike recipient like any other send', async () => {
    const m = mk(); const known = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; m.svc.saveContact?.({ name: 'Friend', family: 'evm', network: 'testnet', address: known } as never)
    const r = await m.send.prepareNft(p(m, { to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'.slice(0, 8) + '0'.repeat(30) + known.slice(-4) })); expect(r.guard).toBeDefined()
  })
})

describe('send TON collectibles', () => {
  it('builds a TEP-62 message to the item and refuses when the indexer says someone else owns it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-nft-')); const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
    const acct = svc.accounts().find(a => a.family === 'ton' && a.network === 'testnet')!; const dest = deriveAccount(seedFrom(M), 'ton', 'testnet', 1).address
    let boc = ''; const ports = { tonInfo: async () => ({ seqno: 2, state: 'active' }), tonBalances: async () => ({ native: 5_000_000_000n, jettons: [] }), tonSendBoc: async (_n: string, b: string) => { boc = b; return {} }, tonMessage: async () => 'notfound' } as unknown as Ports
    const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => ({}) as never, () => [])
    const send = new SendService(svc, activity, () => ({}) as never, () => [], () => 1_000_000, ports)
    const item = 'EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8'; const other = deriveAccount(seedFrom(M), 'ton', 'testnet', 2).address
    send.nftOwner = async () => other; await expect(send.prepareNft({ accountId: acct.id, network: 'ton-testnet', standard: 'TON', contract: item, tokenId: '', to: dest })).rejects.toThrow(/does not own/)
    send.nftOwner = async () => acct.address
    const r = await send.prepareNft({ accountId: acct.id, network: 'ton-testnet', standard: 'TON', contract: item, tokenId: '', to: dest, label: 'My NFT' }); expect(r.symbol).toBe('NFT')
    await send.confirm(r.id); expect(loadMessage(Cell.fromBase64(boc).beginParse()).info.type).toBe('external-in')
  })
})
