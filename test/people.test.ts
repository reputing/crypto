import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PeopleService } from '../src/main/people'
import { handle, type Db, type Row } from '../supabase/usernames/functions/handles/logic'

// A fake Supabase that runs the real edge-function rules, so the client and server are tested against each other.
function backend() {
  const rows = new Map<string, Row>(); const nonces: { nonce: string; pubkey: string; op: string; t: number }[] = []
  const db: Db = {
    byHandle: async h => rows.get(h) ?? null, byPubkey: async pk => [...rows.values()].find(r => r.pubkey === pk) ?? null,
    insert: async r => { rows.set(r.handle, r) }, update: async (h, p) => { rows.set(h, { ...rows.get(h)!, ...p }) }, remove: async h => { rows.delete(h) },
    useNonce: async (n, pubkey, op) => { if (nonces.some(x => x.nonce === n)) return false; nonces.push({ nonce: n, pubkey, op, t: Date.now() }); return true },
    countOps: async (pk, since, ops) => nonces.filter(n => n.pubkey === pk && n.t >= Date.now() - since && (!ops || ops.includes(n.op))).length
  }
  const calls: string[] = []
  const f = (async (url: string, init?: RequestInit) => {
    const u = new URL(url); calls.push(u.pathname)
    if (u.pathname.startsWith('/functions/v1/handles')) { const r = await handle(db, JSON.parse(String(init?.body))); return new Response(JSON.stringify(r.body), { status: r.status }) }
    const q = u.searchParams; let out = [...rows.values()]
    const h = q.get('handle'); if (h?.startsWith('eq.')) out = out.filter(r => r.handle === h.slice(3)); if (h?.startsWith('like.')) out = out.filter(r => r.handle.startsWith(h.slice(5, -1)))
    const pk = q.get('pubkey'); if (pk?.startsWith('eq.')) out = out.filter(r => r.pubkey === pk.slice(3))
    return new Response(JSON.stringify(out), { status: 200 })
  }) as typeof fetch
  return { rows, f, calls }
}
const cfg = { url: 'https://abcdefghij.supabase.co', anonKey: 'x'.repeat(40) }
const EVM = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const mk = (b: ReturnType<typeof backend>, fill: number) => new PeopleService(fs.mkdtempSync(path.join(os.tmpdir(), 'ppl-')), cfg, () => new Uint8Array(64).fill(fill), b.f)

describe('PeopleService', () => {
  it('does nothing and says so when no backend is configured', async () => {
    const p = new PeopleService(fs.mkdtempSync(path.join(os.tmpdir(), 'ppl-')), { url: '', anonKey: '' }, () => new Uint8Array(64), (() => { throw new Error('no network') }) as never)
    expect((await p.state()).configured).toBe(false); await expect(p.lookup('kuro')).rejects.toThrow(/not switched on/)
  })
  it('claims, finds, follows, updates and releases', async () => {
    const b = backend(), kuro = mk(b, 1), mimi = mk(b, 2)
    const st = await kuro.claim('@Kuro', 'Kuro', 'cat person', [{ family: 'evm', address: EVM }]); expect(st.mine?.handle).toBe('kuro'); expect(st.mine?.addresses).toHaveLength(1)
    const l = await mimi.lookup('kuro'); expect(l?.profile.display).toBe('Kuro'); expect(l?.you).toBe(false); expect((await kuro.lookup('kuro'))?.you).toBe(true)
    expect(await mimi.lookup('nobody')).toBeNull(); expect((await mimi.search('ku')).map(x => x.handle)).toEqual(['kuro'])
    await mimi.follow('kuro'); expect((await mimi.state()).following.map(x => x.handle)).toEqual(['kuro']); await expect(kuro.follow('kuro')).rejects.toThrow(/that is you/i)
    await kuro.update('Kuro!', '', []); expect((await mimi.lookup('kuro'))?.profile).toMatchObject({ display: 'Kuro!', addresses: [] })
    await expect(mimi.claim('kuro', 'x', '', [])).rejects.toThrow(/taken/); await mimi.unfollow('kuro')
    await kuro.release(); expect(await mimi.lookup('kuro')).toBeNull()
  })
  it('refuses invalid addresses before anything is sent', async () => {
    const b = backend(), p = mk(b, 3)
    await expect(p.claim('abc', '', '', [{ family: 'evm', address: '0x' + 'z'.repeat(40) }])).rejects.toThrow(/valid/); expect(b.calls.some(c => c.includes('functions'))).toBe(false)
    await expect(p.claim('abc', '', '', [{ family: 'bitcoin', address: EVM }])).rejects.toThrow(/valid/)
  })
  it('ignores rows whose proof does not match, and warns if a followed name changes hands', async () => {
    const b = backend(), kuro = mk(b, 1), mimi = mk(b, 2); await kuro.claim('kuro', 'Kuro', '', [{ family: 'evm', address: EVM }]); await mimi.follow('kuro')
    const row = b.rows.get('kuro')!; b.rows.set('kuro', { ...row, addresses: [{ family: 'evm', address: '0x' + '1'.repeat(40) }] }) // the unsigned column is changed: proof still wins
    expect((await mimi.lookup('kuro'))?.profile.addresses[0].address).toBe(EVM)
    b.rows.set('kuro', { ...row, proof: { ...(row.proof as object), payload: { display: 'x', bio: '', addresses: [{ family: 'evm', address: '0x' + '1'.repeat(40) }] } } }); await expect(mimi.lookup('kuro')).rejects.toThrow(/signature/); b.rows.set('kuro', row)
    await kuro.release(); await mk(b, 9).claim('kuro', 'Impostor', '', []); const l = await mimi.lookup('kuro'); expect(l?.keyChanged).toBe(true)
    await mimi.trustNewKey('kuro'); expect((await mimi.lookup('kuro'))?.keyChanged).toBe(false)
  })
})
