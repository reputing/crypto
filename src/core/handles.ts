import { ed25519 } from '@noble/curves/ed25519.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Handles: a public @name for your wallet (claim it, add people, see the public addresses they chose to show, tip them).
 * Purely social. A handle never holds or moves money and never gets near your keys.
 *
 * Identity is a dedicated ed25519 key derived from your recovery phrase (so the same phrase claims the same handle anywhere), used
 * for nothing else. Every change is a signed request; the server only needs the PUBLIC key to check it, so the app never holds a
 * server secret. The same canonical message and checks run in the Supabase edge function (supabase/usernames/functions/handles).
 */
export const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/
export const RESERVED = new Set(['admin', 'administrator', 'slint', 'support', 'staff', 'official', 'help', 'security', 'wallet', 'root', 'system', 'team', 'mod', 'moderator', 'null', 'undefined'])
export const MAX_SKEW_MS = 5 * 60_000

export type HandleOp = 'claim' | 'update' | 'release'
export interface PublicAddress { family: 'bitcoin' | 'litecoin' | 'evm' | 'solana' | 'ton'; address: string; label?: string }
export interface HandleProfile { handle: string; display: string; bio: string; addresses: PublicAddress[]; pubkey: string }

export function checkHandle(raw: string): string {
  const h = raw.trim().replace(/^@/, '').toLowerCase()
  if (!HANDLE_RE.test(h)) throw new Error('Handles are 3 to 20 characters: lowercase letters, numbers and underscores, starting with a letter')
  if (RESERVED.has(h)) throw new Error('That name is reserved')
  return h
}
const trim = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n)
export function cleanProfile(p: { display?: string; bio?: string; addresses?: PublicAddress[] }) {
  const families = ['bitcoin', 'litecoin', 'evm', 'solana', 'ton']
  const addresses = (p.addresses ?? []).filter(a => families.includes(a.family) && typeof a.address === 'string' && a.address.length >= 20 && a.address.length <= 100 && !/\s/.test(a.address)).slice(0, 10).map(a => ({ family: a.family, address: a.address, ...(a.label ? { label: trim(a.label, 24) } : {}) }))
  return { display: trim(p.display, 32), bio: trim(p.bio, 160), addresses }
}

/** The exact bytes that are signed. Both sides build it the same way from the same fields. */
export function messageFor(op: HandleOp, handle: string, payload: unknown, ts: number, nonce: string): Uint8Array {
  return utf8ToBytes(['slint-handle', 'v1', op, handle, JSON.stringify(payload ?? null), String(ts), nonce].join('\n'))
}
export const identityKey = (seed: Uint8Array): Uint8Array => hkdf(sha256, seed, utf8ToBytes('slint-handle-v1'), utf8ToBytes('identity'), 32)
export const identityPub = (key: Uint8Array) => bytesToHex(ed25519.getPublicKey(key))

export interface SignedRequest { op: HandleOp; handle: string; payload: unknown; ts: number; nonce: string; pubkey: string; sig: string }
export function signRequest(key: Uint8Array, op: HandleOp, handle: string, payload: unknown, now = Date.now(), nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(12)))): SignedRequest {
  const h = checkHandle(handle)
  return { op, handle: h, payload, ts: now, nonce, pubkey: identityPub(key), sig: bytesToHex(ed25519.sign(messageFor(op, h, payload, now, nonce), key)) }
}
const OPS: HandleOp[] = ['claim', 'update', 'release']
/** Signature and shape only (no clock). Clients use this on stored proofs, which are legitimately old. */
export function verifySignature(r: SignedRequest): string | null {
  try {
    checkHandle(r.handle)
    if (!OPS.includes(r.op)) return 'unknown operation'
    if (!Number.isFinite(r.ts)) return 'malformed request'
    if (!/^[0-9a-f]{16,64}$/.test(r.nonce) || !/^[0-9a-f]{64}$/.test(r.pubkey) || !/^[0-9a-f]{128}$/.test(r.sig)) return 'malformed request'
    return ed25519.verify(hexToBytes(r.sig), messageFor(r.op, r.handle, r.payload, r.ts, r.nonce), hexToBytes(r.pubkey)) ? null : 'bad signature'
  } catch (e) { return (e as Error).message }
}
/** What the server does first. Returns the reason a request is refused, or null. */
export function verifyRequest(r: SignedRequest, now = Date.now()): string | null {
  if (!Number.isFinite(r.ts) || Math.abs(now - r.ts) > MAX_SKEW_MS) return 'the request is too old or the clock is wrong'
  return verifySignature(r)
}

/**
 * Every profile row the server returns carries the signed request that created it (`proof`). The app re-checks it, so a hacked or
 * mistaken server can hide a profile or serve an old version of it, but it cannot put a different address in someone's profile
 * (which is the only thing here that could cost money). Returns the clean profile, or null if the row does not check out.
 */
export function profileFromRow(row: unknown): HandleProfile | null {
  try {
    const r = row as { handle?: unknown; pubkey?: unknown; proof?: SignedRequest }; const pr = r?.proof
    if (!pr || (pr.op !== 'claim' && pr.op !== 'update') || verifySignature(pr) !== null) return null
    if (pr.handle !== r.handle || pr.pubkey !== r.pubkey) return null
    const c = cleanProfile(pr.payload as never)
    return { handle: pr.handle, pubkey: pr.pubkey, ...c }
  } catch { return null }
}
