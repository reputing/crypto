// The whole server-side rule set, with no Deno or Supabase imports so it can be unit tested with the app's own test suite.
// It mirrors src/core/handles.ts on purpose: the signed message must be byte-for-byte the same on both sides.
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'

const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/
const RESERVED = new Set(['admin', 'administrator', 'slint', 'support', 'staff', 'official', 'help', 'security', 'wallet', 'root', 'system', 'team', 'mod', 'moderator', 'null', 'undefined'])
const MAX_SKEW_MS = 5 * 60_000
const FAMILIES = ['bitcoin', 'litecoin', 'evm', 'solana', 'ton']
export const LIMITS = { opsPerHour: 40, changesPerDay: 6 }

export interface Row { handle: string; pubkey: string; display: string; bio: string; addresses: unknown[]; proof: unknown }
export interface Db {
  byHandle(h: string): Promise<Row | null>
  byPubkey(pk: string): Promise<Row | null>
  insert(r: Row): Promise<void>            // must fail (return false from useNonce / throw) rather than overwrite
  update(handle: string, patch: Partial<Row>): Promise<void>
  remove(handle: string): Promise<void>
  /** Records the nonce. Returns false if it was already used. */
  useNonce(nonce: string, pubkey: string, op: string): Promise<boolean>
  countOps(pubkey: string, sinceMs: number, ops?: string[]): Promise<number>
}
export interface Req { op: string; handle: string; payload: unknown; ts: number; nonce: string; pubkey: string; sig: string }
export interface Res { status: number; body: Record<string, unknown> }
const no = (status: number, error: string): Res => ({ status, body: { error } })

const trim = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n)
export function canonical(p: any) {
  const addresses = (Array.isArray(p?.addresses) ? p.addresses : []).filter((a: any) => FAMILIES.includes(a?.family) && typeof a?.address === 'string' && a.address.length >= 20 && a.address.length <= 100 && !/\s/.test(a.address)).slice(0, 10).map((a: any) => ({ family: a.family, address: a.address, ...(a.label ? { label: trim(a.label, 24) } : {}) }))
  return { display: trim(p?.display, 32), bio: trim(p?.bio, 160), addresses }
}
function message(r: Req) { return utf8ToBytes(['slint-handle', 'v1', r.op, r.handle, JSON.stringify(r.payload ?? null), String(r.ts), r.nonce].join('\n')) }

export async function handle(db: Db, r: Req, now = Date.now()): Promise<Res> {
  if (!r || typeof r !== 'object') return no(400, 'malformed request')
  if (typeof r.handle !== 'string' || !HANDLE_RE.test(r.handle)) return no(400, 'That is not a valid name')
  if (!['claim', 'update', 'release'].includes(r.op)) return no(400, 'unknown operation')
  if (typeof r.ts !== 'number' || !Number.isFinite(r.ts) || Math.abs(now - r.ts) > MAX_SKEW_MS) return no(400, 'the request is too old or the clock is wrong')
  if (typeof r.nonce !== 'string' || !/^[0-9a-f]{16,64}$/.test(r.nonce) || typeof r.pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(r.pubkey) || typeof r.sig !== 'string' || !/^[0-9a-f]{128}$/.test(r.sig)) return no(400, 'malformed request')
  let ok = false; try { ok = ed25519.verify(hexToBytes(r.sig), message(r), hexToBytes(r.pubkey)) } catch { ok = false }
  if (!ok) return no(401, 'bad signature')

  // Rate limits are checked before the nonce is burned so a refused request can be retried later with a fresh nonce.
  if (await db.countOps(r.pubkey, 3_600_000) >= LIMITS.opsPerHour) return no(429, 'Too many requests, try again later')
  if (r.op !== 'update' && await db.countOps(r.pubkey, 86_400_000, ['claim', 'release']) >= LIMITS.changesPerDay) return no(429, 'You have changed names too often today, try again tomorrow')
  if (!(await db.useNonce(r.nonce, r.pubkey, r.op))) return no(409, 'This request was already used')

  const mine = await db.byPubkey(r.pubkey)
  if (r.op === 'claim') {
    if (RESERVED.has(r.handle)) return no(403, 'That name is reserved')
    const p = canonical(r.payload); if (JSON.stringify(p) !== JSON.stringify(r.payload)) return no(400, 'malformed profile')
    if (mine) return no(409, `This wallet already has @${mine.handle}. Release it first to claim another`)
    if (await db.byHandle(r.handle)) return no(409, 'That name is taken')
    try { await db.insert({ handle: r.handle, pubkey: r.pubkey, ...p, proof: r }) } catch { return no(409, 'That name is taken') }
    return { status: 200, body: { ok: true, handle: r.handle } }
  }
  if (!mine || mine.handle !== r.handle) return no(403, 'That name belongs to someone else')
  if (r.op === 'release') { await db.remove(r.handle); return { status: 200, body: { ok: true } } }
  const p = canonical(r.payload); if (JSON.stringify(p) !== JSON.stringify(r.payload)) return no(400, 'malformed profile')
  await db.update(r.handle, { ...p, proof: r })
  return { status: 200, body: { ok: true, handle: r.handle } }
}
export { bytesToHex }
