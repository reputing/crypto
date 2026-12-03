import { useCallback, useEffect, useState } from 'react'
import { Eye, Heart, Search, UserCheck, UserPlus, UserX } from 'lucide-react'
import type { PeopleState, PersonLookup, PublicAddr } from '../preload'
import { Field, PageHead } from './components/ui'
import { FAMILY_LABEL, type Acct } from './types'

const short = (a: string) => (a.length > 18 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a)
const FAMILIES = ['evm', 'bitcoin', 'solana', 'ton', 'litecoin'] as const

/**
 * People: claim a public @name, choose which of your addresses to show next to it, find other people, follow them privately, look at
 * the public wallets they chose to share and send them a tip. A name is for fun and for being found; it never holds or moves money.
 */
export function PeoplePage({ accts, preview, onTip, onWatched }: { accts: Acct[]; preview: boolean; onTip: (family: PublicAddr['family'], address: string) => void; onWatched: (a: Acct[]) => void }) {
  const [st, setSt] = useState<PeopleState | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [q, setQ] = useState(''); const [hits, setHits] = useState<{ handle: string; display: string }[]>([]); const [view, setView] = useState<PersonLookup | null>(null)
  const [f, setF] = useState({ handle: '', display: '', bio: '' }); const [chosen, setChosen] = useState<string[]>([]); const [editing, setEditing] = useState(false)
  // one public address per chain family, taken from your own signing accounts on the main network
  const mine = accts.filter(a => a.network === 'mainnet' && a.kind !== 'watch')
  const load = useCallback(() => void window.slint.peopleGet().then(s => { setSt(s); if (s.mine) { setF({ handle: s.mine.handle, display: s.mine.display, bio: s.mine.bio }); setChosen(s.mine.addresses.map(a => a.address)) } }).catch(e => setErr((e as Error).message)), [])
  useEffect(() => { if (!preview) load() }, [preview, load])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="People"/><div className="notice">Not available in preview mode.</div></div></div>
  const run = async (fn: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const addrs = (): PublicAddr[] => mine.filter(a => chosen.includes(a.address)).map(a => ({ family: a.family, address: a.address }))
  const search = (text: string) => { setQ(text); setView(null); if (text.trim().replace(/^@/, '').length < 2) { setHits([]); return }; void window.slint.peopleSearch(text).then(setHits).catch(() => setHits([])) }
  const open = (h: string) => run(async () => { const r = await window.slint.peopleLookup(h); if (!r) throw new Error('Nobody has that name'); setView(r); setHits([]) })
  const setState = (s: PeopleState) => { setSt(s); if (view) void window.slint.peopleLookup(view.profile.handle).then(setView).catch(() => {}) }

  if (st && !st.configured) return <div className="page"><div className="page-in panel"><PageHead title="People" sub="Claim a name, find friends and tip them."/><div className="notice">Usernames are not switched on in this version of Slint yet. Nothing else is affected.</div></div></div>
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="People" sub="A public @name is just for fun and for being found. It never holds or moves your money, and you choose exactly which addresses people can see."/>
      {st && (!st.mine || editing) && (
        <div style={{ marginBottom: 12 }}>
          <div className="sec">{st.mine ? 'Your profile' : 'Claim your name'}</div>
          {!st.mine && <Field label="Name" hint="3 to 20 letters, numbers or underscores, starting with a letter. Tied to your recovery phrase, so the same phrase gets the same name on any computer."><input value={f.handle} maxLength={21} onChange={e => setF({ ...f, handle: e.target.value })} placeholder="@yourname" autoComplete="off" spellCheck={false}/></Field>}
          <Field label="Display name (optional)"><input value={f.display} maxLength={32} onChange={e => setF({ ...f, display: e.target.value })}/></Field>
          <Field label="About you (optional)"><input value={f.bio} maxLength={160} onChange={e => setF({ ...f, bio: e.target.value })}/></Field>
          <div className="muted" style={{ margin: '6px 0' }}>Addresses to show on your profile (people use them to tip you). Anyone can read these, and everything sent to them is visible on the blockchain.</div>
          {FAMILIES.map(fam => mine.filter(a => a.family === fam).map(a => (
            <label className="list-row" key={a.id} style={{ cursor: 'pointer' }}><input type="checkbox" checked={chosen.includes(a.address)} onChange={e => setChosen(e.target.checked ? [...chosen, a.address] : chosen.filter(x => x !== a.address))} aria-label={`Show ${a.name}`}/>
              <div className="grow"><b>{a.name}</b><small>{FAMILY_LABEL[a.family]} · {short(a.address)}</small></div></label>)))}
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn-primary" disabled={busy || (!st.mine && !f.handle.trim())} onClick={() => void run(async () => { setState(st.mine ? await window.slint.peopleUpdate(f.display, f.bio, addrs()) : await window.slint.peopleClaim(f.handle, f.display, f.bio, addrs())); setEditing(false) })}>{st.mine ? 'Save profile' : 'Claim name'}</button>
            {editing && <button className="ghost-btn" onClick={() => { setEditing(false); load() }}>Cancel</button>}
          </div>
        </div>)}
      {st?.mine && !editing && (
        <div className="list-row" style={{ marginBottom: 12 }}><div className="grow"><b>@{st.mine.handle}</b><small>{st.mine.display || 'No display name'} · {st.mine.addresses.length} public address{st.mine.addresses.length === 1 ? '' : 'es'}</small></div>
          <button className="ghost-btn" onClick={() => setEditing(true)}>Edit</button>
          <button className="ghost-btn" disabled={busy} onClick={() => { if (confirm(`Give up @${st.mine!.handle}? Anyone could claim it afterwards.`)) void run(async () => { setState(await window.slint.peopleRelease()); setF({ handle: '', display: '', bio: '' }); setChosen([]) }) }}>Release name</button></div>)}

      <div className="sec"><Search size={15} style={{ verticalAlign: '-2px' }}/> Find someone</div>
      <form className="row" style={{ gap: 8 }} onSubmit={e => { e.preventDefault(); if (q.trim()) void open(q) }}>
        <input value={q} onChange={e => search(e.target.value)} placeholder="@name" aria-label="Find someone" style={{ flex: 1 }} autoComplete="off" spellCheck={false}/>
        <button className="ghost-btn" disabled={busy || !q.trim()}>Open</button></form>
      {hits.map(h => <button key={h.handle} className="list-row" style={{ width: '100%', textAlign: 'left' }} onClick={() => void open(h.handle)}><div className="grow"><b>@{h.handle}</b><small>{h.display}</small></div></button>)}

      {view && (
        <div className="panel" style={{ marginTop: 12, padding: 12 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}><div className="grow"><b style={{ fontSize: '1.1em' }}>@{view.profile.handle}{view.you && ' (you)'}</b><div>{view.profile.display}</div></div>
            {!view.you && (view.following
              ? <button className="ghost-btn" disabled={busy} onClick={() => void run(async () => setState(await window.slint.peopleUnfollow(view.profile.handle)))}><UserX size={15}/> Unfollow</button>
              : <button className="btn-primary" disabled={busy} onClick={() => void run(async () => setState(await window.slint.peopleFollow(view.profile.handle)))}><UserPlus size={15}/> Follow</button>)}</div>
          {view.keyChanged && <div className="notice warn" role="alert"><b>This name now belongs to a different person.</b> You followed @{view.profile.handle} before, and it has been released and claimed again. Do not send money to these addresses unless you have checked with them another way.
            <div style={{ marginTop: 6 }}><button className="ghost-btn" disabled={busy} onClick={() => void run(async () => setState(await window.slint.peopleTrust(view.profile.handle)))}>I checked, trust this</button></div></div>}
          {view.profile.bio && <p style={{ margin: '8px 0' }}>{view.profile.bio}</p>}
          {view.profile.addresses.length === 0 && <div className="muted" style={{ marginTop: 8 }}>They have not shared any public addresses.</div>}
          {view.profile.addresses.map(a => (
            <div className="list-row" key={a.address}><div className="grow"><b>{FAMILY_LABEL[a.family]}{a.label ? ` · ${a.label}` : ''}</b><small className="mono" style={{ userSelect: 'all' }}>{a.address}</small></div>
              {!view.you && <button className="ghost-btn" onClick={() => onTip(a.family, a.address)}><Heart size={15}/> Tip</button>}
              <button className="ghost-btn" disabled={busy} title="Add as a watch-only account, to see its balance" onClick={() => void run(async () => { onWatched(await window.slint.addWatch(a.family, 'mainnet', a.address, `@${view.profile.handle}`) as Acct[]) })}><Eye size={15}/> Watch</button></div>))}
        </div>)}

      {st && st.following.length > 0 && <><div className="sec"><UserCheck size={15} style={{ verticalAlign: '-2px' }}/> Following (private, only on this computer)</div>
        {st.following.map(p => <button key={p.handle} className="list-row" style={{ width: '100%', textAlign: 'left' }} onClick={() => void open(p.handle)}><div className="grow"><b>@{p.handle}</b></div></button>)}</>}
      {err && <div className="err" role="alert">{err}</div>}
    </div></div>
  )
}
