import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodeFunctionData, parseAbi, parseTransaction, recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import { WebSocket } from 'ws'
import { WalletService } from '../src/main/service'
import { ActivityService } from '../src/main/activity'
import { DappService, decodeTx, normalizeOrigin, RpcError } from '../src/main/dapp'
import { Bridge } from '../src/main/bridge'
import type { EvmClient } from '../src/core/chains/evm'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const SITE = 'https://app.example.org'
const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-dapp-'))
  const svc = new WalletService(path.join(dir, 'v'), { N: 2 ** 10, r: 8, p: 1 }); svc.finishImport(M, '', 'password number 1')
  const sent: string[] = []; const st = { nonce: 4, balance: 10n ** 18n, est: async () => 21000n }
  const client = { getBalance: async () => st.balance, getTransactionCount: async () => st.nonce, estimateFeesPerGas: async () => ({ maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
    estimateGas: async () => st.est(), sendRawTransaction: async ({ serializedTransaction }: any) => { sent.push(serializedTransaction); return '0x' },
    getTransactionReceipt: async () => { throw new Error('could not be found') }, getTransaction: async () => { throw new Error('could not be found') } } as unknown as EvmClient
  let t = 1_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms } }
  const activity = new ActivityService(path.join(dir, 's'), () => svc.accounts(), () => client, () => [], clock.now)
  const reads: string[] = []
  const dapp = new DappService(path.join(dir, 's'), svc, activity, () => client, async (_e, m) => { reads.push(m); return '0x10' }, clock.now)
  return { dir, svc, dapp, sent, st, clock, reads, activity }
}
const pend = async (m: ReturnType<typeof mk>) => { for (let i = 0; i < 100 && !m.dapp.pendingViews().length; i++) await new Promise(r => setTimeout(r, 10)); return m.dapp.pendingViews() }
const connect = async (m: ReturnType<typeof mk>, env: 'mainnet' | 'testnet' = 'testnet', origin = SITE) => {
  const p = m.dapp.request(origin, 'eth_requestAccounts', [])
  const [v] = m.dapp.pendingViews(); expect(v.kind).toBe('connect')
  const acct = v.choices!.find(c => c.env === env)!
  await m.dapp.approve(v.id, { accountId: acct.id, env }); return { addr: (await p as string[])[0], acct }
}

describe('origins', () => {
  it('accepts https and localhost, flags http, refuses file/null/other', () => {
    expect(normalizeOrigin('https://a.b').insecure).toBe(false); expect(normalizeOrigin('http://localhost:3000').insecure).toBe(false); expect(normalizeOrigin('http://evil.test').insecure).toBe(true)
    for (const bad of ['null', 'file:///x', 'chrome://x', undefined, 5]) expect(() => normalizeOrigin(bad)).toThrow(RpcError)
  })
})

describe('connect / sessions', () => {
  it('approval creates a session scoped to the chosen account + network; unconnected sites see nothing', async () => {
    const m = mk()
    expect(await m.dapp.request(SITE, 'eth_accounts', [])).toEqual([]); expect(await m.dapp.request(SITE, 'eth_chainId', [])).toBe('0x1')
    const { addr, acct } = await connect(m)
    expect(addr).toBe(acct.address); expect(await m.dapp.request(SITE, 'eth_chainId', [])).toBe('0xaa36a7')
    expect(await m.dapp.request(SITE, 'eth_accounts', [])).toEqual([addr])
    expect(await m.dapp.request('https://other.example', 'eth_accounts', [])).toEqual([])  // another origin is not connected
    expect(m.dapp.listSessions()[0]).toMatchObject({ origin: SITE, env: 'testnet', chainId: 11155111 })
  })
  it('reject returns 4001 and creates no session; mismatched account/network is refused', async () => {
    const m = mk(); const p = m.dapp.request(SITE, 'eth_requestAccounts', []); const [v] = m.dapp.pendingViews()
    m.dapp.rejectPending(v.id); await expect(p).rejects.toMatchObject({ code: 4001 }); expect(m.dapp.listSessions()).toEqual([])
    const p2 = m.dapp.request(SITE, 'eth_requestAccounts', []); const [v2] = m.dapp.pendingViews()
    const main = v2.choices!.find(c => c.env === 'mainnet')!
    await expect(m.dapp.approve(v2.id, { accountId: main.id, env: 'testnet' })).rejects.toThrow(); await expect(p2).rejects.toBeTruthy()
  })
  it('disconnect removes the session, fails pending requests and emits events; expiry prunes idle sessions', async () => {
    const m = mk(); const ev: string[] = []; m.dapp.onEvent = e => ev.push(e.name); await connect(m)
    const p = m.dapp.request(SITE, 'personal_sign', ['0x68656c6c6f', (m.svc.accounts().find(a => a.network === 'testnet' && a.family === 'evm')!).address]); void p.catch(() => {})
    m.dapp.disconnect(SITE); await expect(p).rejects.toMatchObject({ code: 4900 }); expect(ev).toContain('accountsChanged'); expect(await m.dapp.request(SITE, 'eth_accounts', [])).toEqual([])
    await connect(m); m.clock.advance(15 * 86_400_000); expect(m.dapp.listSessions()).toEqual([])
  })
  it('locked wallet: no accounts, requests fail with 4100, pending requests are rejected on lock', async () => {
    const m = mk(); const { addr } = await connect(m)
    const p = m.dapp.request(SITE, 'personal_sign', ['0x68656c6c6f', addr]); void p.catch(() => {})
    m.svc.lock(); m.dapp.onLock(); await expect(p).rejects.toMatchObject({ code: 4100 })
    expect(await m.dapp.request(SITE, 'eth_accounts', [])).toEqual([])
    await expect(m.dapp.request(SITE, 'personal_sign', ['0x68656c6c6f', addr])).rejects.toMatchObject({ code: 4100 })
    await expect(m.dapp.request(SITE, 'eth_requestAccounts', [])).rejects.toMatchObject({ code: 4100 })
  })
})

describe('signing', () => {
  it('personal_sign: text is shown, signature recovers the account, address must match', async () => {
    const m = mk(); const { addr } = await connect(m)
    const hex = '0x' + Buffer.from('Sign in to Example\nnonce 42').toString('hex')
    const p = m.dapp.request(SITE, 'personal_sign', [hex, addr]); const [v] = m.dapp.pendingViews()
    expect(v.message).toMatchObject({ text: 'Sign in to Example\nnonce 42', opaque: false })
    await m.dapp.approve(v.id); const sig = await p as `0x${string}`
    expect(await recoverMessageAddress({ message: 'Sign in to Example\nnonce 42', signature: sig })).toBe(addr)
    await expect(m.dapp.request(SITE, 'personal_sign', [hex, TO])).rejects.toMatchObject({ code: 4100 })
  })
  it('opaque bytes are flagged, not disguised as text', async () => {
    const m = mk(); const { addr } = await connect(m); void m.dapp.request(SITE, 'personal_sign', ['0x' + 'ab'.repeat(32), addr]).catch(() => {})
    expect(m.dapp.pendingViews()[0].message).toMatchObject({ text: null, opaque: true, bytes: 32 })
  })
  it('typed data: permit recognised, unlimited flagged, wrong chain refused, signature recovers', async () => {
    const m = mk(); const { addr } = await connect(m)
    const td = { types: { EIP712Domain: [], Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
      primaryType: 'Permit', domain: { name: 'USDC', version: '2', chainId: 11155111, verifyingContract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
      message: { owner: addr, spender: TO, value: (2n ** 256n - 1n).toString(), nonce: '0', deadline: '9999999999' } }
    const p = m.dapp.request(SITE, 'eth_signTypedData_v4', [addr, JSON.stringify(td)]); const [v] = m.dapp.pendingViews()
    expect(v.typed).toMatchObject({ primaryType: 'Permit', permit: true, unlimited: true }); expect(v.typed!.summary).toMatch(/UNLIMITED/)
    await m.dapp.approve(v.id); const sig = await p as `0x${string}`
    const { EIP712Domain, ...types } = td.types as any; void EIP712Domain
    expect(await recoverTypedDataAddress({ domain: td.domain as any, types, primaryType: 'Permit', message: td.message as any, signature: sig })).toBe(addr)
    await expect(m.dapp.request(SITE, 'eth_signTypedData_v4', [addr, JSON.stringify({ ...td, domain: { ...td.domain, chainId: 1 } })])).rejects.toMatchObject({ code: 4902 })
  })
  it('eth_sign and eth_signTransaction are refused; unknown methods are unsupported', async () => {
    const m = mk(); await connect(m)
    await expect(m.dapp.request(SITE, 'eth_sign', ['0x', '0x'])).rejects.toMatchObject({ code: 4200 })
    await expect(m.dapp.request(SITE, 'eth_signTransaction', [{}])).rejects.toMatchObject({ code: 4200 })
    await expect(m.dapp.request(SITE, 'wallet_addEthereumChain', [{}])).rejects.toMatchObject({ code: 4200 })
  })
})

describe('transactions', () => {
  it('signs exactly the reviewed tx once; duplicate approve rejected', async () => {
    const m = mk(); const { addr } = await connect(m)
    const p = m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr, to: TO, value: '0x16345785d8a0000' }]); const [v] = await pend(m)
    expect(v.tx).toMatchObject({ to: TO, valueBase: '100000000000000000', decoded: { kind: 'native' }, nonce: 4 }); expect(v.chainLabel).toMatch(/Sepolia/)
    const [a, b] = await Promise.allSettled([m.dapp.approve(v.id), m.dapp.approve(v.id)]); expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected'])
    const hash = await p; expect(hash).toMatch(/^0x[0-9a-f]{64}$/); expect(m.sent.length).toBe(1)
    const d = parseTransaction(m.sent[0] as `0x${string}`); expect(d.to?.toLowerCase()).toBe(TO.toLowerCase()); expect(d.value).toBe(10n ** 17n); expect(d.chainId).toBe(11155111)
    expect(m.activity.pendingCount()).toBe(1) // recorded as pending before broadcast (local records only; no network)
  })
  it('decodes ERC-20 approve and flags unlimited; unknown calldata is labelled undecodable', async () => {
    const abi = parseAbi(['function approve(address,uint256)', 'function transfer(address,uint256)'])
    const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
    const d1 = decodeTx(encodeFunctionData({ abi, functionName: 'approve', args: [TO, 2n ** 256n - 1n] }), usdc, 'sepolia'); expect(d1).toMatchObject({ kind: 'approve', unlimited: true, spender: TO }); expect(d1.text).toMatch(/UNLIMITED/)
    const d2 = decodeTx(encodeFunctionData({ abi, functionName: 'transfer', args: [TO, 2_500_000n] }), usdc, 'sepolia'); expect(d2.kind).toBe('transfer'); expect(d2.text).toMatch(/2\.5 USDC/)
    expect(decodeTx('0xdeadbeef', usdc, 'sepolia').kind).toBe('unknown')
  })
  it('wrong chain, foreign sender, no recipient, insufficient funds, reverting simulation are refused; stale nonce is refused at approval', async () => {
    const m = mk(); const { addr } = await connect(m)
    await expect(m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr, to: TO, chainId: '0x1' }])).rejects.toMatchObject({ code: 4902 })
    await expect(m.dapp.request(SITE, 'eth_sendTransaction', [{ from: TO, to: TO }])).rejects.toMatchObject({ code: 4100 })
    await expect(m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr }])).rejects.toMatchObject({ code: -32602 })
    await expect(m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr, to: TO, value: '0x' + (2n * 10n ** 18n).toString(16) }])).rejects.toMatchObject({ code: -32000 })
    m.st.est = async () => { throw new Error('execution reverted: no') }
    const p = m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr, to: TO, value: '0x1' }]); const [v] = await pend(m); expect(v.tx!.simulation.status).toBe('reverted')
    await expect(m.dapp.approve(v.id)).rejects.toThrow(/fail/); await expect(p).rejects.toBeTruthy(); expect(m.sent.length).toBe(0)
    m.st.est = async () => 21000n
    const p2 = m.dapp.request(SITE, 'eth_sendTransaction', [{ from: addr, to: TO, value: '0x1' }]); const [v2] = await pend(m); m.st.nonce = 9
    await expect(m.dapp.approve(v2.id)).rejects.toThrow(/nonce/); await expect(p2).rejects.toBeTruthy(); expect(m.sent.length).toBe(0)
  })
  it('requests expire; chain switch needs approval; reads are whitelisted', async () => {
    const m = mk(); const { addr } = await connect(m)
    const p = m.dapp.request(SITE, 'personal_sign', ['0x68656c6c6f', addr]); void p.catch(() => {}); m.clock.advance(3 * 60_000)
    expect(m.dapp.pendingViews()).toEqual([]); await expect(p).rejects.toMatchObject({ code: 4001 })
    await expect(m.dapp.request(SITE, 'wallet_switchEthereumChain', [{ chainId: '0x89' }])).rejects.toMatchObject({ code: 4902 })
    const sw = m.dapp.request(SITE, 'wallet_switchEthereumChain', [{ chainId: '0x1' }]); const [v] = m.dapp.pendingViews(); expect(v.kind).toBe('switch')
    await m.dapp.approve(v.id); await sw; expect(await m.dapp.request(SITE, 'eth_chainId', [])).toBe('0x1')
    expect(await m.dapp.request(SITE, 'eth_blockNumber', [])).toBe('0x10'); expect(m.reads).toEqual(['eth_blockNumber'])
  })
})

describe('bridge', () => {
  it('rejects non-extension origins and bad tokens, accepts the paired extension, routes requests', async () => {
    const m = mk(); const b = new Bridge(path.join(m.dir, 'b'), m.dapp, 18900); await b.start()
    const code = b.createPairing(); const token = code.split('.')[2]
    const open = (origin?: string) => new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${b.port}`, { origin }); w.once('open', () => res(w)); w.once('error', rej); w.once('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))) })
    await expect(open('https://evil.example')).rejects.toThrow(/403/); await expect(open(undefined)).rejects.toThrow(/403/)
    const bad = await open('chrome-extension://abc'); const closed = new Promise<number>(r => bad.once('close', c => r(c))); bad.send(JSON.stringify({ t: 'hello', token: 'wrong' })); expect(await closed).toBe(4401)
    const ok = await open('chrome-extension://abc'); const msgs: any[] = []; ok.on('message', d => msgs.push(JSON.parse(d.toString())))
    ok.send(JSON.stringify({ t: 'hello', token })); await new Promise(r => setTimeout(r, 150)); expect(msgs[0]).toMatchObject({ t: 'ready' }); expect(b.status()).toMatchObject({ paired: true, connected: true })
    ok.send(JSON.stringify({ t: 'req', id: '1', origin: SITE, method: 'eth_chainId', params: [] })); await new Promise(r => setTimeout(r, 150)); expect(msgs[1]).toMatchObject({ t: 'res', id: '1', result: '0x1' })
    ok.send(JSON.stringify({ t: 'req', id: '2', origin: 'file:///x', method: 'eth_chainId' })); await new Promise(r => setTimeout(r, 150)); expect(msgs[2].error.code).toBe(-32602)
    b.resetPairing(); await new Promise(r => setTimeout(r, 150)); expect(b.status()).toMatchObject({ paired: false, connected: false })
    b.stop()
  })
})
