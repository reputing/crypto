import { useCallback, useEffect, useRef, useState } from 'react'
import { Cat, Flower2, Ghost, Heart, Moon, Star, Trash2, Pencil, Send as SendIcon, Upload } from 'lucide-react'
import type { Env, Family } from '../shared/types'
import { wrongNetworkMessage } from '../core/address'
import { usePrefs, type Prefs } from './prefs'
import { CopyButton, Field, PageHead, Switch } from './components/ui'
import { FAMILY_LABEL, netLabel, type Acct } from './types'

type Profile = { name: string; avatar: { kind: 'preset'; id: string } | { kind: 'image'; dataUrl: string } }
export interface ContactRec { id: string; name: string; family: string; network: string; address: string; note?: string }

// ------------------------------------------------------------------ profile
const PRESETS = [
  { id: 'cat', Ic: Cat, bg: 'linear-gradient(135deg,#ffb3d9,#c59bff)' }, { id: 'heart', Ic: Heart, bg: 'linear-gradient(135deg,#ff9ec7,#ffd0e6)' },
  { id: 'star', Ic: Star, bg: 'linear-gradient(135deg,#ffe29a,#ffb3d9)' }, { id: 'moon', Ic: Moon, bg: 'linear-gradient(135deg,#8fd3ff,#c59bff)' },
  { id: 'flower', Ic: Flower2, bg: 'linear-gradient(135deg,#b6f0d3,#8fd3ff)' }, { id: 'ghost', Ic: Ghost, bg: 'linear-gradient(135deg,#d9cfff,#ffd0e6)' }
]
export function Avatar({ profile, size = 34 }: { profile: Profile | null; size?: number }) {
  if (profile?.avatar.kind === 'image') return <img className="avatar" src={profile.avatar.dataUrl} width={size} height={size} alt="" style={{ borderRadius: '50%', objectFit: 'cover' }}/>
  const pr = PRESETS.find(p => p.id === (profile?.avatar as { id?: string } | undefined)?.id) ?? PRESETS[0]
  return <span className="avatar" aria-hidden="true" style={{ width: size, height: size, borderRadius: '50%', background: pr.bg, display: 'inline-grid', placeItems: 'center', color: '#3a1840' }}><pr.Ic size={Math.round(size * 0.55)} strokeWidth={1.8}/></span>
}
/** Loads the local profile (stored in the encrypted vault). null in preview. */
export function useProfile(preview: boolean) {
  const [profile, setProfile] = useState<Profile | null>(null)
  useEffect(() => {
    if (preview) return
    const load = () => void window.slint.profileGet().then(setProfile).catch(() => {})
    load(); window.addEventListener('slint-profile', load); return () => window.removeEventListener('slint-profile', load)
  }, [preview])
  return profile
}

/** Re-encode any picked image to a small square-ish JPEG/PNG so only safe, bounded data is stored. */
async function reencode(dataUrl: string, maxW: number, maxH: number, mode: 'cover' | 'contain', type: 'image/jpeg' | 'image/png', q = 0.86): Promise<string> {
  const img = new Image(); img.decoding = 'async'
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('That image could not be read')); img.src = dataUrl })
  const sw = img.naturalWidth, sh = img.naturalHeight; if (!sw || !sh) throw new Error('That image could not be read')
  const k = mode === 'cover' ? Math.max(maxW / sw, maxH / sh) : Math.min(maxW / sw, maxH / sh, 1)
  const w = mode === 'cover' ? maxW : Math.round(sw * k), h = mode === 'cover' ? maxH : Math.round(sh * k)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d')!; const dw = sw * k, dh = sh * k; g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
  return c.toDataURL(type, q)
}

export function ProfileCard({ preview }: { preview: boolean }) {
  const profile = useProfile(preview); const [name, setName] = useState(''); const [err, setErr] = useState(''); const [saved, setSaved] = useState(false)
  useEffect(() => { if (profile) setName(profile.name) }, [profile?.name]) // eslint-disable-line react-hooks/exhaustive-deps
  if (preview) return <div className="cust-card"><h3>Profile</h3><small className="muted">Not available in preview mode.</small></div>
  const save = async (p: Profile) => { setErr(''); try { await window.slint.profileSet(p); window.dispatchEvent(new Event('slint-profile')); setSaved(true); setTimeout(() => setSaved(false), 1500) } catch (e) { setErr((e as Error).message) } }
  const upload = async () => {
    setErr('')
    try { const raw = await window.slint.pickAvatar(); if (!raw) return; await save({ name: profile?.name ?? '', avatar: { kind: 'image', dataUrl: await reencode(raw, 160, 160, 'cover', 'image/jpeg', 0.85) } }) } catch (e) { setErr((e as Error).message) }
  }
  return (
    <div className="cust-card"><h3>Profile (stays on this device)</h3>
      <div className="row" style={{ marginBottom: 10 }}><Avatar profile={profile} size={52}/>
        <div className="grow"><Field label="Display name"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="What should Slint call you?" onBlur={() => profile && name !== profile.name && void save({ ...profile, name })}/></Field></div></div>
      <div className="sw-dots" role="radiogroup" aria-label="Avatar">{PRESETS.map(p => <button key={p.id} role="radio" aria-checked={profile?.avatar.kind === 'preset' && profile.avatar.id === p.id} aria-label={p.id} style={{ background: p.bg }} onClick={() => void save({ name, avatar: { kind: 'preset', id: p.id } })}/>)}
        <button className="ghost-btn" onClick={() => void upload()}><Upload size={15}/>Upload picture</button></div>
      <small className="muted">A local label only. It is stored encrypted in your vault, never sent anywhere, and is not an account: it changes nothing about your keys or addresses.{saved ? ' Saved.' : ''}</small>
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  )
}

// ------------------------------------------------------------------ background image
export function BackgroundCard({ preview }: { preview: boolean }) {
  const { p, set } = usePrefs(); const [has, setHas] = useState(false); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { if (!preview) void window.slint.getBackground().then(b => setHas(!!b)).catch(() => {}) }, [preview])
  if (preview) return <div className="cust-card"><h3>Background picture</h3><small className="muted">Not available in preview mode.</small></div>
  const pick = async () => {
    setErr(''); setBusy(true)
    try {
      const raw = await window.slint.pickBackground(); if (!raw) return
      const out = await reencode(raw, 1920, 1200, 'contain', raw.startsWith('data:image/png') ? 'image/png' : 'image/jpeg', 0.82) // bounded size, metadata stripped by the canvas
      if (out.length > 8_500_000) throw new Error('That image is too large even after shrinking. Try a smaller one.')
      await window.slint.saveBackground(out); setHas(true); window.dispatchEvent(new Event('slint-bg'))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="cust-card"><h3>Background picture</h3>
      <div className="row"><button className="ghost-btn" disabled={busy} onClick={() => void pick()}><Upload size={15}/>{has ? 'Change picture' : 'Choose picture'}</button>
        {has && <button className="ghost-btn" onClick={() => void window.slint.clearBackground().then(() => { setHas(false); window.dispatchEvent(new Event('slint-bg')) })}>Remove</button>}</div>
      <Field label={`Darken: ${p.bgDim}%`} hint="Keeps text readable on busy pictures."><input type="range" min={0} max={85} value={p.bgDim} onChange={e => set({ bgDim: +e.target.value })}/></Field>
      <Field label={`Blur: ${p.bgBlur}px`}><input type="range" min={0} max={28} value={p.bgBlur} onChange={e => set({ bgBlur: +e.target.value })}/></Field>
      <small className="muted">PNG, JPEG, WebP, GIF or BMP. The picture is shrunk and stored only in this app's data folder.</small>
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  )
}

// ------------------------------------------------------------------ address book
const FAMS: Family[] = ['evm', 'bitcoin', 'litecoin', 'solana', 'ton']
export function AddressBookPage({ preview, onSend }: { preview: boolean; onSend: (c: ContactRec) => void }) {
  const [list, setList] = useState<ContactRec[]>([]); const [err, setErr] = useState('')
  const blank = { id: undefined as string | undefined, name: '', family: 'evm' as Family, network: 'mainnet' as Env, address: '', note: '' }
  const [f, setF] = useState(blank)
  const load = useCallback(() => { if (!preview) void window.slint.contacts().then(setList).catch(e => setErr((e as Error).message)) }, [preview])
  useEffect(load, [load])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Address book"/><div className="notice">The address book is not available in preview mode.</div></div></div>
  const bad = f.address.trim() ? wrongNetworkMessage(f.address, f.family, f.network) : null
  const save = async () => { setErr(''); try { setList(await window.slint.contactSave({ ...f, note: f.note || undefined })); setF(blank) } catch (e) { setErr((e as Error).message) } }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Address book" sub="Saved recipients, stored encrypted in your vault. Each entry is tied to a network, so Slint can stop you sending to the wrong one."/>
      {err && <div className="err" role="alert">{err}</div>}
      {list.map(c => (
        <div className="list-row" key={c.id}>
          <div className="grow"><b>{c.name}</b><span className="tag">{netLabel(c as { family: Family; network: Env })}</span>{c.network === 'testnet' && <span className="tag test">test</span>}<div className="mono muted">{c.address}</div>{c.note && <small>{c.note}</small>}</div>
          <CopyButton text={c.address}/>
          <button className="ghost-btn" onClick={() => onSend(c)}><SendIcon size={15}/>Send</button>
          <button className="icon-btn" aria-label={`Edit ${c.name}`} onClick={() => setF({ id: c.id, name: c.name, family: c.family as Family, network: c.network as Env, address: c.address, note: c.note ?? '' })}><Pencil size={16}/></button>
          <button className="icon-btn" aria-label={`Delete ${c.name}`} onClick={() => void window.slint.contactDelete(c.id).then(setList)}><Trash2 size={16}/></button>
        </div>))}
      {!list.length && <div className="notice">No saved addresses yet.</div>}
      <div className="sec">{f.id ? 'Edit contact' : 'Add a contact'}</div>
      <div className="cust-grid">
        <Field label="Name"><input value={f.name} maxLength={40} onChange={e => setF({ ...f, name: e.target.value })}/></Field>
        <Field label="Network"><div className="row"><select value={f.family} onChange={e => setF({ ...f, family: e.target.value as Family })}>{FAMS.map(x => <option key={x} value={x}>{FAMILY_LABEL[x]}</option>)}</select>
          <select value={f.network} onChange={e => setF({ ...f, network: e.target.value as Env })}><option value="mainnet">Mainnet</option><option value="testnet">Test network</option></select></div></Field>
      </div>
      <Field label="Address"><input value={f.address} onChange={e => setF({ ...f, address: e.target.value })} spellCheck={false} autoComplete="off"/></Field>
      {bad && <div className="notice warn" role="alert">{bad}</div>}
      <Field label="Note (optional)"><input value={f.note} maxLength={120} onChange={e => setF({ ...f, note: e.target.value })}/></Field>
      <div className="row"><button className="btn-primary" disabled={!f.name.trim() || !f.address.trim() || !!bad} onClick={() => void save()}>{f.id ? 'Save changes' : 'Add contact'}</button>{f.id && <button className="ghost-btn" onClick={() => setF(blank)}>Cancel</button>}</div>
    </div></div>
  )
}

// ------------------------------------------------------------------ backup
const PREF_KEYS: (keyof Prefs)[] = ['theme', 'accent', 'blur', 'glass', 'radius', 'density', 'fontScale', 'motion', 'clasp', 'charm', 'folds', 'sidebar', 'navOrder', 'navHidden', 'layout', 'hideBalance', 'currency', 'chartStyle', 'chartFill', 'range', 'bgDim', 'bgBlur', 'txDetails']
export function BackupCard({ setAccts }: { setAccts: (a: Acct[]) => void }) {
  const { p, set } = usePrefs(); const [pw, setPw] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('')
  const run = async (fn: () => Promise<string>) => { setErr(''); setMsg(''); try { setMsg(await fn()) } catch (e) { setErr((e as Error).message) } }
  return (
    <>
      <div className="sec">Backup (labels and settings)</div>
      <div className="notice">A backup holds your account names, address book, custom tokens, profile and preferences, encrypted with the password below. It does <b>not</b> contain your recovery phrase or any private key: your phrase alone restores the wallet itself.</div>
      <Field label="Backup password (10+ characters, can differ from your wallet password)"><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password"/></Field>
      <div className="row">
        <button className="ghost-btn" disabled={pw.length < 10} onClick={() => void run(async () => { const f = await window.slint.backupExport(pw, JSON.stringify(Object.fromEntries(PREF_KEYS.map(k => [k, p[k]])))); return f ? `Backup saved to ${f}` : '' })}>Export backup</button>
        <button className="ghost-btn" disabled={!pw} onClick={() => void run(async () => { const r = await window.slint.backupImport(pw); if (!r) return ''; setAccts(r.accounts); if (r.prefs && typeof r.prefs === 'object') set(Object.fromEntries(Object.entries(r.prefs as Record<string, unknown>).filter(([k]) => (PREF_KEYS as string[]).includes(k))) as Partial<Prefs>); window.dispatchEvent(new Event('slint-profile')); return 'Backup restored' })}>Import backup</button>
      </div>
      {err && <div className="err" role="alert">{err}</div>}<div role="status" className="muted">{msg}</div>
    </>
  )
}

// ------------------------------------------------------------------ network health + custom endpoints
export function NetworksCard() {
  const [nets, setNets] = useState<{ key: string; label: string; family: string }[]>([]); const [health, setHealth] = useState<Record<string, { url: string; fails: number; cooldownUntil: number; lastOk: number; latencyMs: number }[]>>({})
  const [rpc, setRpc] = useState<Record<string, string>>({}); const [sel, setSel] = useState('ethereum'); const [url, setUrl] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const load = useCallback(() => { void window.slint.networks().then(setNets as never).catch(() => {}); void window.slint.netHealth().then(setHealth).catch(() => {}); void window.slint.rpcGet().then(setRpc).catch(() => {}) }, [])
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [load])
  const apply = async (u: string | null) => { setErr(''); setBusy(true); try { setRpc(await window.slint.rpcSet(sel, u)); setUrl(''); load() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const host = (u: string) => { try { return new URL(u).host } catch { return u } }
  return (
    <>
      <div className="sec">Networks and endpoints</div>
      <p className="muted" style={{ marginTop: 0 }}>Slint reads each network through several public providers and switches automatically when one is down. You can add your own endpoint; it is tried first, and the public ones remain as backup.</p>
      {nets.filter(n => health[n.key]).map(n => { const hs = health[n.key]; const ok = hs.filter(h => h.cooldownUntil < Date.now())
        return <div className="list-row" key={n.key}><div className="grow"><b>{n.label}</b>{rpc[n.key] && <span className="tag">custom endpoint</span>}<small>{hs.map(h => `${host(h.url)}${h.latencyMs ? ` · ${Math.round(h.latencyMs)}ms` : ''}${h.cooldownUntil > Date.now() ? ' · paused' : ''}`).join('   ')}</small></div>
          <span className={`tag ${ok.length ? '' : 'watch'}`}>{ok.length ? `${ok.length}/${hs.length} healthy` : 'retrying'}</span></div> })}
      <div className="cust-grid">
        <Field label="Network"><select value={sel} onChange={e => { setSel(e.target.value); setUrl('') }}>{nets.map(n => <option key={n.key} value={n.key}>{n.label}</option>)}</select></Field>
        <Field label="Your endpoint (https://…)"><input value={url} onChange={e => setUrl(e.target.value)} placeholder={rpc[sel] ?? 'https://your-node.example'} spellCheck={false}/></Field>
      </div>
      <div className="row"><button className="ghost-btn" disabled={busy || !url.trim()} onClick={() => void apply(url)}>Test and use</button>{rpc[sel] && <button className="ghost-btn" onClick={() => void apply(null)}>Remove custom endpoint ({host(rpc[sel])})</button>}</div>
      <small className="muted">Slint tests the endpoint (right chain, answering) before using it. Your endpoint sees the addresses you query, so only use one you trust.</small>
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}

// ------------------------------------------------------------------ TON recovery phrase import
export function TonImportCard({ setAccts }: { setAccts: (a: Acct[]) => void }) {
  const [words, setWords] = useState(''); const [cands, setCands] = useState<{ variant: 'v4r2' | 'v5r1'; address: string }[]>([]); const [variant, setVariant] = useState<'v4r2' | 'v5r1'>('v4r2'); const [name, setName] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const find = async () => { setErr(''); setBusy(true); try { const c = await window.slint.tonPreview(words); setCands(c); setVariant(c[0].variant) } catch (e) { setErr((e as Error).message); setCands([]) } finally { setBusy(false) } }
  const imp = async () => { setErr(''); setBusy(true); try { setAccts(await window.slint.tonImport(words, variant, name)); setWords(''); setCands([]); setName('') } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <>
      <div className="sec">Import a TON wallet (24 words)</div>
      <div className="notice">TON wallets from Tonkeeper, Telegram Wallet and others use their own 24-word phrase, different from your Slint phrase. Importing stores it encrypted in your vault. Use it to reach TON (or tokens such as wETH on TON) that you cannot otherwise withdraw.</div>
      <Field label="24-word TON recovery phrase"><textarea ref={ref} rows={3} value={words} onChange={e => { setWords(e.target.value); setCands([]) }} spellCheck={false} autoComplete="off" autoCapitalize="off"/></Field>
      {!cands.length && <button className="ghost-btn" disabled={busy || words.trim().split(/\s+/).length !== 24} onClick={() => void find()}>Show the matching addresses</button>}
      {cands.length > 0 && <>
        <p className="muted">Pick the address your old wallet showed. Different wallet versions give different addresses from the same phrase.</p>
        {cands.map(c => <label className="list-row" key={c.variant} style={{ cursor: 'pointer' }}><input type="radio" name="tonv" checked={variant === c.variant} onChange={() => setVariant(c.variant)}/><div className="grow"><b>{c.variant === 'v5r1' ? 'Wallet v5 (newer)' : 'Wallet v4 (common)'}</b><div className="mono muted">{c.address}</div></div></label>)}
        <Field label="Name"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="Imported TON"/></Field>
        <button className="btn-primary" disabled={busy} onClick={() => void imp()}>Import this wallet</button>
      </>}
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}
export { Switch }

// ------------------------------------------------------------------ updates
export function UpdatesCard() {
  const [u, setU] = useState<{ phase: string; current: string; version?: string; progress?: number; message?: string; auto: boolean } | null>(null); const [err, setErr] = useState('')
  useEffect(() => { void window.slint.updateGet().then(setU).catch(() => {}); return window.slint.onUpdate(setU) }, [])
  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn() } catch (e) { setErr((e as Error).message) } }
  if (!u) return null
  const label = { unavailable: u.message ?? 'Not available', idle: 'Not checked yet', checking: 'Checking…', none: 'You have the latest version', available: `Version ${u.version} is available`, downloading: `Downloading… ${u.progress ?? 0}%`, ready: `Version ${u.version} is ready to install`, error: u.message ?? 'Could not check for updates' }[u.phase] ?? u.phase
  return (
    <>
      <div className="sec">Updates</div>
      <div className="list-row"><div className="grow"><b>Slint {u.current}</b><small role="status">{label}</small></div>
        {u.phase !== 'unavailable' && u.phase !== 'available' && u.phase !== 'ready' && <button className="ghost-btn" disabled={u.phase === 'checking' || u.phase === 'downloading'} onClick={() => void run(() => window.slint.updateCheck())}>Check for updates</button>}
        {u.phase === 'available' && <button className="btn-primary" onClick={() => void run(() => window.slint.updateDownload())}>Download</button>}
        {u.phase === 'ready' && <button className="btn-primary" onClick={() => void run(() => window.slint.updateInstall())}>Restart and install</button>}</div>
      {u.phase !== 'unavailable' && <div className="list-row"><div className="grow"><b>Check automatically on start</b><small>Only looks for a new version; nothing is downloaded or installed until you choose.</small></div><Switch label="Check for updates automatically" checked={u.auto} onChange={v => void run(() => window.slint.updateAuto(v))}/></div>}
      <small className="muted">Updates are fetched over HTTPS from the project's releases and checked against the checksum published with them. This build is not code-signed, so Windows may show an "unknown publisher" warning; compare the SHA-256 on the download page if you want to be sure.</small>
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}

// ------------------------------------------------------------------ private key import (e.g. exported from Exodus)
export function PrivateKeyImportCard({ setAccts }: { setAccts: (a: Acct[]) => void }) {
  const [key, setKey] = useState(''); const [hint, setHint] = useState<'auto' | 'evm' | 'solana' | 'ton'>('auto'); const [variant, setVariant] = useState<'v4r2' | 'v5r1'>('v4r2'); const [name, setName] = useState('')
  const [pv, setPv] = useState<null | { format: string; notes: string[]; candidates: { family: string; network: string; address: string; existing: boolean; variant?: 'v4r2' | 'v5r1' }[] }>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false)
  const clear = () => { setKey(''); setPv(null); setName('') }
  const look = async () => { setErr(''); setBusy(true); try { setPv(await window.slint.keyPreview(key, hint)) } catch (e) { setErr((e as Error).message); setPv(null) } finally { setBusy(false) } }
  const go = async () => { setErr(''); setBusy(true); try { setAccts(await window.slint.keyImport(key, name, hint, variant)); clear() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <>
      <div className="sec">Import a private key</div>
      <div className="notice">For wallets that only let you export keys, such as Exodus (open the asset, then its menu, then <b>View private key</b>). Supported: Ethereum-network hex keys, Bitcoin and Litecoin WIF keys, and Solana secret keys. The key is stored <b>encrypted in your vault</b>; it never leaves this computer. A recovery phrase is safer when you have one: once your funds are in, consider moving them to your main accounts (Move funds) and removing the imported one.</div>
      <Field label="Private key">
        <div className="row"><input style={{ flex: 1 }} type={show ? 'text' : 'password'} value={key} onChange={e => { setKey(e.target.value); setPv(null) }} spellCheck={false} autoComplete="off" aria-label="Private key"/><button className="ghost-btn" type="button" onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</button></div></Field>
      <Field label="Key type" hint="Leave on automatic unless the key is a 64-character hex string meant for Solana."><select value={hint} onChange={e => { setHint(e.target.value as 'auto' | 'evm' | 'solana' | 'ton'); setPv(null) }}><option value="auto">Detect automatically</option><option value="evm">Ethereum-network hex key</option><option value="solana">Solana 32-byte hex seed</option><option value="ton">TON private key (hex)</option></select></Field>
      {!pv && <button className="ghost-btn" disabled={busy || !key.trim()} onClick={() => void look()}>Show what this key controls</button>}
      {pv && <>
        <p className="muted">{pv.format}</p>
        {pv.candidates.filter(c => c.family !== 'ton' || c.network === 'mainnet').map(c => <label className="list-row" key={c.family + c.network + (c.variant ?? '')} style={c.variant ? { cursor: 'pointer' } : undefined}>{c.variant && <input type="radio" name="tonkv" checked={variant === c.variant} onChange={() => setVariant(c.variant!)}/>}<div className="grow"><b>{FAMILY_LABEL[c.family as Family]}{c.variant ? (c.variant === 'v5r1' ? ' · wallet v5' : ' · wallet v4') : ''}</b> <span className="tag">{c.network === 'testnet' ? 'test network' : 'main network'}</span>{c.existing && <span className="tag watch">already added</span>}<div className="mono muted">{c.address}</div></div></label>)}
        {pv.notes.map((n, i) => <div key={i} className="notice warn">{n}</div>)}
        <Field label="Name"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="Imported wallet"/></Field>
        <div className="row"><button className="btn-primary" disabled={busy || pv.candidates.every(c => c.existing)} onClick={() => void go()}>Import this key</button><button className="ghost-btn" onClick={clear}>Cancel</button></div>
      </>}
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}
