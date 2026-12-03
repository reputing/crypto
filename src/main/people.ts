import fs from 'node:fs'
import path from 'node:path'
import { checkHandle, cleanProfile, identityKey, identityPub, profileFromRow, signRequest, type HandleProfile, type PublicAddress, type SignedRequest } from '../core/handles'
import { validateAddress } from '../core/address'

export interface PeopleCfg { url: string; anonKey: string }
export interface Followed { handle: string; pubkey: string }
export interface PeopleState { configured: boolean; mine: HandleProfile | null; following: Followed[] }
export interface Lookup { profile: HandleProfile; keyChanged: boolean; following: boolean; you: boolean }
type Fetch = typeof fetch

/**
 * Usernames. Purely social: a handle never touches your money or keys. The only secret involved is an identity key derived from your
 * recovery phrase and used for nothing else; the server needs only its public half.
 *
 * What a hostile or broken server can and cannot do: it can hide a profile or show an old version, but every row carries the signed
 * request that made it and we re-check that here, so it cannot slip a different address into someone's profile. We also remember each
 * followed person's key and warn if a name suddenly belongs to a different one.
 *
 * Following is private and kept only on this computer. Nothing here is called until the person opens the People page.
 */
export class PeopleService {
  private s: { mine: string | null; following: Followed[] } = { mine: null, following: [] }
  constructor(private dir: string, private cfg: PeopleCfg, private seed: () => Uint8Array, private f: Fetch = fetch) {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (typeof j.mine === 'string') this.s.mine = j.mine; if (Array.isArray(j.following)) this.s.following = j.following.filter((x: Followed) => typeof x?.handle === 'string' && /^[0-9a-f]{64}$/.test(x?.pubkey ?? '')) } catch { /* first run */ }
  }
  private get file() { return path.join(this.dir, 'people.json') }
  private save() { fs.mkdirSync(this.dir, { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.s), { mode: 0o600 }); fs.renameSync(t, this.file) }
  get configured() { return /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(this.cfg.url) && this.cfg.anonKey.length > 20 }
  private need() { if (!this.configured) throw new Error('Usernames are not switched on in this version of Slint yet') }
  private headers() { return { apikey: this.cfg.anonKey, authorization: `Bearer ${this.cfg.anonKey}` } }

  private async rows(query: string): Promise<unknown[]> {
    this.need()
    const r = await this.f(`${this.cfg.url}/rest/v1/profiles?${query}`, { headers: this.headers(), signal: AbortSignal.timeout(12_000) }).catch(() => { throw new Error('Could not reach the usernames service') })
    if (!r.ok) throw new Error('The usernames service did not answer')
    const j = await r.json().catch(() => null); return Array.isArray(j) ? j : []
  }
  private async post(req: SignedRequest): Promise<void> {
    this.need()
    const r = await this.f(`${this.cfg.url}/functions/v1/handles`, { method: 'POST', headers: { ...this.headers(), 'content-type': 'application/json' }, body: JSON.stringify(req), signal: AbortSignal.timeout(15_000) }).catch(() => { throw new Error('Could not reach the usernames service') })
    const j = await r.json().catch(() => ({})) as { error?: string }
    if (!r.ok) throw new Error(j.error ?? `The usernames service said no (${r.status})`)
  }
  private key() { return identityKey(this.seed()) }

  /** Addresses are shown and can be sent to, so an entry that is not a real address for its chain is dropped, not shown. */
  private sane(p: HandleProfile): HandleProfile { return { ...p, addresses: p.addresses.filter(a => validateAddress(a.family, 'mainnet', a.address)) } }

  async state(): Promise<PeopleState> {
    if (!this.configured) return { configured: false, mine: null, following: this.s.following }
    let mine: HandleProfile | null = null
    const pk = identityPub(this.key()); const r = (await this.rows(`pubkey=eq.${pk}&select=*`))[0]; mine = r ? profileFromRow(r) : null
    if (mine && mine.handle !== this.s.mine) { this.s.mine = mine.handle; this.save() } if (!mine && this.s.mine) { this.s.mine = null; this.save() }
    return { configured: true, mine: mine ? this.sane(mine) : null, following: this.s.following }
  }
  async lookup(raw: string): Promise<Lookup | null> {
    const h = checkHandle(raw); const r = (await this.rows(`handle=eq.${h}&select=*`))[0]; if (!r) return null
    const p = profileFromRow(r); if (!p) throw new Error('That profile failed its signature check and was ignored')
    const f = this.s.following.find(x => x.handle === h)
    let you = false; try { you = p.pubkey === identityPub(this.key()) } catch { /* locked */ }
    return { profile: this.sane(p), keyChanged: !!f && f.pubkey !== p.pubkey, following: !!f, you }
  }
  async search(prefix: string): Promise<{ handle: string; display: string }[]> {
    const q = prefix.trim().replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20); if (q.length < 2) return []
    return (await this.rows(`handle=like.${q}*&select=*&order=handle.asc&limit=15`)).map(profileFromRow).filter((p): p is HandleProfile => !!p).map(p => ({ handle: p.handle, display: p.display }))
  }
  private clean(display: string, bio: string, addresses: PublicAddress[]) {
    const c = cleanProfile({ display, bio, addresses }); if (c.addresses.length !== addresses.length) throw new Error('One of the addresses is not valid')
    for (const a of c.addresses) if (!validateAddress(a.family, 'mainnet', a.address)) throw new Error('One of the addresses is not a valid mainnet address')
    return c
  }
  async claim(handle: string, display: string, bio: string, addresses: PublicAddress[]) {
    const h = checkHandle(handle); await this.post(signRequest(this.key(), 'claim', h, this.clean(display, bio, addresses))); this.s.mine = h; this.save(); return this.state()
  }
  async update(display: string, bio: string, addresses: PublicAddress[]) {
    const st = await this.state(); if (!st.mine) throw new Error('You have not claimed a name yet')
    await this.post(signRequest(this.key(), 'update', st.mine.handle, this.clean(display, bio, addresses))); return this.state()
  }
  async release() {
    const st = await this.state(); if (!st.mine) throw new Error('You have not claimed a name yet')
    await this.post(signRequest(this.key(), 'release', st.mine.handle, null)); this.s.mine = null; this.save(); return this.state()
  }
  async follow(raw: string) {
    const l = await this.lookup(raw); if (!l) throw new Error('Nobody has that name')
    if (l.you) throw new Error('That is you')
    if (this.s.following.length >= 500) throw new Error('You are following the maximum (500)')
    this.s.following = [...this.s.following.filter(x => x.handle !== l.profile.handle), { handle: l.profile.handle, pubkey: l.profile.pubkey }]; this.save(); return this.state()
  }
  async unfollow(raw: string) { const h = checkHandle(raw); this.s.following = this.s.following.filter(x => x.handle !== h); this.save(); return this.state() }
  /** Accept a changed key for someone you follow (after checking with them some other way). */
  async trustNewKey(raw: string) {
    const l = await this.lookup(raw); if (!l) throw new Error('Nobody has that name')
    this.s.following = this.s.following.map(x => x.handle === l.profile.handle ? { handle: x.handle, pubkey: l.profile.pubkey } : x); this.save(); return this.state()
  }
}
