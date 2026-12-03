import { describe, expect, it } from 'vitest'
import { handle, LIMITS, type Db, type Row } from '../supabase/usernames/functions/handles/logic'
import { cleanProfile, identityKey, profileFromRow, signRequest } from '../src/core/handles'

class Mem implements Db {
  rows = new Map<string, Row>(); nonces: { nonce: string; pubkey: string; op: string; t: number }[] = []; now = 1_000_000
  async byHandle(h: string) { return this.rows.get(h) ?? null }
  async byPubkey(pk: string) { return [...this.rows.values()].find(r => r.pubkey === pk) ?? null }
  async insert(r: Row) { if (this.rows.has(r.handle)) throw new Error('dup'); this.rows.set(r.handle, r) }
  async update(h: string, p: Partial<Row>) { this.rows.set(h, { ...this.rows.get(h)!, ...p }) }
  async remove(h: string) { this.rows.delete(h) }
  async useNonce(nonce: string, pubkey: string, op: string) { if (this.nonces.some(n => n.nonce === nonce)) return false; this.nonces.push({ nonce, pubkey, op, t: this.now }); return true }
  async countOps(pk: string, since: number, ops?: string[]) { return this.nonces.filter(n => n.pubkey === pk && n.t >= this.now - since && (!ops || ops.includes(n.op))).length }
}
const A = identityKey(new Uint8Array(64).fill(1)), B = identityKey(new Uint8Array(64).fill(2))
const EVM = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const prof = (extra = {}) => cleanProfile({ display: 'Kuro', bio: 'hi', addresses: [{ family: 'evm', address: EVM }], ...extra })
let n = 0; const nonce = () => (n++).toString(16).padStart(24, '0')

describe('handles edge function rules', () => {
  it('claims once, refuses taken names and a second name for the same wallet', async () => {
    const db = new Mem(), t = db.now
    expect((await handle(db, signRequest(A, 'claim', 'kuro', prof(), t, nonce()), t)).status).toBe(200)
    expect((await handle(db, signRequest(B, 'claim', 'kuro', prof(), t, nonce()), t)).body.error).toMatch(/taken/)
    expect((await handle(db, signRequest(A, 'claim', 'kuro2', prof(), t, nonce()), t)).body.error).toMatch(/already has @kuro/)
    expect(() => signRequest(B, 'claim', 'admin', prof(), t, nonce())).toThrow(/reserved/)
  })
  it('only the owner can update or release; replays, bad signatures and stale requests fail', async () => {
    const db = new Mem(), t = db.now; await handle(db, signRequest(A, 'claim', 'kuro', prof(), t, nonce()), t)
    expect((await handle(db, signRequest(B, 'update', 'kuro', prof({ display: 'evil' }), t, nonce()), t)).status).toBe(403)
    expect((await handle(db, signRequest(B, 'release', 'kuro', null, t, nonce()), t)).status).toBe(403)
    const up = signRequest(A, 'update', 'kuro', prof({ display: 'New' }), t, nonce()); expect((await handle(db, up, t)).status).toBe(200); expect(db.rows.get('kuro')!.display).toBe('New')
    expect((await handle(db, up, t)).status).toBe(409)
    expect((await handle(db, { ...signRequest(A, 'update', 'kuro', prof(), t, nonce()), sig: '0'.repeat(128) }, t)).status).toBe(401)
    expect((await handle(db, signRequest(A, 'update', 'kuro', prof(), t - 6 * 60_000, nonce()), t)).status).toBe(400)
    expect((await handle(db, signRequest(A, 'release', 'kuro', null, t, nonce()), t)).status).toBe(200); expect(db.rows.size).toBe(0)
  })
  it('rejects a payload that is not in canonical form (so a stored proof always matches the row)', async () => {
    const db = new Mem(), t = db.now
    expect((await handle(db, signRequest(A, 'claim', 'kuro', { display: ' Kuro ', bio: '', addresses: [] }, t, nonce()), t)).body.error).toMatch(/malformed profile/)
  })
  it('rate limits operations and name changes', async () => {
    const db = new Mem(), t = db.now
    for (let i = 0; i < LIMITS.changesPerDay; i++) { await handle(db, signRequest(A, 'claim', 'name_' + 'abc'[i % 3] + i, prof(), t, nonce()), t); await handle(db, signRequest(A, 'release', 'name_' + 'abc'[i % 3] + i, null, t, nonce()), t) }
    expect((await handle(db, signRequest(A, 'claim', 'late_one', prof(), t, nonce()), t)).status).toBe(429)
  })
  it('the stored row verifies on the client, and a tampered address does not', async () => {
    const db = new Mem(), t = db.now; await handle(db, signRequest(A, 'claim', 'kuro', prof(), t, nonce()), t)
    const row = db.rows.get('kuro')!; expect(profileFromRow(row)?.addresses[0].address).toBe(EVM)
    const evil = { ...row, proof: { ...(row.proof as object), payload: prof({ addresses: [{ family: 'evm', address: '0x' + '1'.repeat(40) }] }) } }; expect(profileFromRow(evil)).toBeNull()
    expect(profileFromRow({ ...row, handle: 'someone' })).toBeNull(); expect(profileFromRow({ ...row, pubkey: 'f'.repeat(64) })).toBeNull(); expect(profileFromRow({ handle: 'kuro' })).toBeNull()
  })
})
