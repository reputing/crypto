import { useCallback, useEffect, useState } from 'react'
import type { HeldSend, SecuritySettings } from '../shared/types'
import { Field, Switch } from './components/ui'

const when = (t: number) => new Date(t).toLocaleString([], { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' })

/** Spending limit + time delay. Raising the limit or turning it off asks for the password again. */
export function SendLimitCard() {
  const [s, setS] = useState<SecuritySettings | null>(null); const [usd, setUsd] = useState('1000'); const [mins, setMins] = useState('30'); const [pw, setPw] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('')
  const load = useCallback(() => void window.slint.securityGet().then(x => { setS(x); setUsd(String(x.sendLimit.usd)); setMins(String(x.sendLimit.delayMinutes)) }).catch(e => setErr((e as Error).message)), [])
  useEffect(load, [load])
  if (!s) return null
  const save = async (enabled: boolean) => {
    setErr(''); setMsg('')
    try { setS(await window.slint.securitySet({ sendLimit: { enabled, usd: Number(usd), delayMinutes: Math.round(Number(mins)) } }, pw || undefined)); setPw(''); setMsg(enabled ? 'Saved' : 'Spending limit turned off') }
    catch (e) { setErr((e as Error).message) }
  }
  const on = s.sendLimit.enabled
  return (
    <>
      <div className="sec">Spending limit and time delay</div>
      <p className="muted" style={{ marginTop: 0 }}>A send worth at least the limit is not sent straight away. It waits, you get a notification, and you can cancel it. If someone ever gets into your unlocked computer, they cannot finish a big send before you see it. Sends between your own accounts are not delayed, and a send that cannot be priced counts as above the limit.</p>
      <div className="list-row"><div className="grow"><b>Hold large sends</b><small>{on ? `On: sends of $${s.sendLimit.usd.toLocaleString('en-US')} or more wait ${s.sendLimit.delayMinutes} minutes.` : 'Off'}</small></div><Switch checked={on} onChange={v => void save(v)} label="Hold large sends"/></div>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Limit (USD)"><input type="number" min={1} value={usd} onChange={e => setUsd(e.target.value)} style={{ width: 140 }}/></Field>
        <Field label="Wait (minutes)"><input type="number" min={1} max={10080} value={mins} onChange={e => setMins(e.target.value)} style={{ width: 120 }}/></Field>
        <Field label="Password (to loosen)"><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" style={{ width: 180 }}/></Field>
        <button className="ghost-btn" style={{ marginBottom: 2 }} onClick={() => void save(on)}>Save</button>
      </div>
      {err && <div className="err" role="alert">{err}</div>}<div role="status" className="muted">{msg}</div>
    </>
  )
}

/** Sends waiting out their delay. Cancel any of them; after the time passes, review it again from Send. */
export function HeldSendsCard() {
  const [list, setList] = useState<HeldSend[]>([]); const [now, setNow] = useState(Date.now())
  const load = useCallback(() => void window.slint.heldList().then(setList).catch(() => {}), [])
  useEffect(() => { load(); const t = setInterval(() => { setNow(Date.now()); load() }, 15_000); return () => clearInterval(t) }, [load])
  useEffect(() => window.slint.onHeld(load), [load])
  if (!list.length) return <><div className="sec">Sends on hold</div><small className="muted">Nothing is waiting.</small></>
  return (
    <>
      <div className="sec">Sends on hold</div>
      {list.map(h => (
        <div className="list-row" key={h.id}>
          <div className="grow"><b>{h.label}</b><small>{now >= h.releaseAt ? `Ready since ${when(h.releaseAt)}. Open Send and review it again to finish.` : `Waiting until ${when(h.releaseAt)}`}{h.usd !== null ? ` · about $${Math.round(h.usd).toLocaleString('en-US')}` : ' · value unknown'}</small></div>
          <button className="ghost-btn" onClick={() => void window.slint.heldCancel(h.id).then(setList)}>Cancel send</button>
        </div>
      ))}
    </>
  )
}

/** Panic lock: one global hotkey that locks the wallet, clears the clipboard and minimises the window. */
export function PanicCard() {
  const [key, setKey] = useState<string | null>(null); const [draft, setDraft] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('')
  useEffect(() => { void window.slint.panicGet().then(r => { setKey(r.key); setDraft(r.key ?? '') }).catch(() => {}) }, [])
  const save = async () => { setErr(''); setMsg(''); try { const r = await window.slint.panicSet(draft.trim()); setKey(r.key); setMsg('Saved') } catch (e) { setErr((e as Error).message) } }
  return (
    <>
      <div className="sec">Panic lock</div>
      <p className="muted" style={{ marginTop: 0 }}>{key ? <>Press <b>{key}</b> anywhere</> : 'The shortcut is not registered (another app may own it)'} to lock the wallet, clear the clipboard and hide Slint at once. It works while Slint is in the background.</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Shortcut" hint="A modifier plus a letter, number or F-key, for example Ctrl+Alt+L"><input value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} style={{ width: 220 }}/></Field>
        <button className="ghost-btn" style={{ marginBottom: 2 }} onClick={() => void save()}>Save shortcut</button>
        <button className="ghost-btn" style={{ marginBottom: 2 }} onClick={() => void window.slint.panicNow()}>Panic now</button>
      </div>
      {err && <div className="err" role="alert">{err}</div>}<div role="status" className="muted">{msg}</div>
    </>
  )
}

/** Duress wallet: a second password that opens a different, empty wallet. For when someone makes you unlock. */
export function DuressCard() {
  const [on, setOn] = useState<boolean | null>(null); const [real, setReal] = useState(''); const [d1, setD1] = useState(''); const [d2, setD2] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false)
  useEffect(() => { void window.slint.duressGet().then(r => setOn(r.enabled)).catch(() => setOn(null)) }, [])
  if (on === null) return null
  const run = (fn: () => Promise<{ enabled: boolean }>) => { setErr(''); setBusy(true); void fn().then(r => { setOn(r.enabled); setOpen(false); setReal(''); setD1(''); setD2('') }).catch(e => setErr((e as Error).message)).finally(() => setBusy(false)) }
  return (
    <>
      <div className="sec">Duress wallet</div>
      <p className="muted" style={{ marginTop: 0 }}>A second password that opens a different, separate wallet instead of this one. If someone forces you to unlock Slint, type the duress password: they see a plausible wallet with none of your real accounts, history or contacts. Slint restarts when it opens.</p>
      {on ? <div className="row" style={{ gap: 8 }}><span className="tag">On</span><button className="ghost-btn" onClick={() => setOpen(o => !o)}>Turn off</button></div>
        : <button className="ghost-btn" onClick={() => setOpen(o => !o)}>Set up a duress wallet</button>}
      {open && <form style={{ marginTop: 8, display: 'grid', gap: 8, maxWidth: 420 }} onSubmit={e => { e.preventDefault(); if (on) run(() => window.slint.duressOff(real)); else if (d1 !== d2) setErr('The two duress passwords do not match'); else run(() => window.slint.duressOn(real, d1)) }}>
        <input type="password" placeholder="Your real password" aria-label="Your real password" value={real} onChange={e => setReal(e.target.value)} autoComplete="off"/>
        {!on && <><input type="password" placeholder="New duress password (10+ characters, different)" aria-label="Duress password" value={d1} onChange={e => setD1(e.target.value)} autoComplete="off"/><input type="password" placeholder="Repeat the duress password" aria-label="Repeat the duress password" value={d2} onChange={e => setD2(e.target.value)} autoComplete="off"/></>}
        <button className="btn-primary" disabled={busy || !real || (!on && (!d1 || !d2))}>{on ? 'Turn off and delete the decoy wallet' : 'Create the duress wallet'}</button>
      </form>}
      {err && <div className="err" role="alert">{err}</div>}
      <div className="notice" style={{ marginTop: 8 }}>This protects against being made to type a password. It does not hide that the feature exists from someone who can read your disk, and the restart is visible on screen. Fund the decoy a little if you want it to look used: open it once with the duress password and use its receive address.</div>
    </>
  )
}

/** Quick unlock with this computer (Touch ID where the system allows it). Off by default; says plainly what it protects. */
export function QuickCard() {
  const [s, setS] = useState<{ available: boolean; enabled: boolean; biometric: boolean } | null>(null); const [pw, setPw] = useState(''); const [open, setOpen] = useState(false); const [err, setErr] = useState('')
  useEffect(() => { void window.slint.quickGet().then(setS).catch(() => setS(null)) }, [])
  if (!s) return null
  return (
    <>
      <div className="sec">Quick unlock</div>
      <p className="muted" style={{ marginTop: 0 }}>{s.biometric ? 'Unlock with Touch ID instead of typing your password.' : 'Unlock by confirming on this computer instead of typing your password.'} Your password is kept encrypted by the operating system.</p>
      {!s.biometric && <div className="notice warn">Slint cannot ask for Windows Hello or a fingerprint on this system. Quick unlock here means anyone signed in to this computer as you could open Slint, so it is weaker than your password. Leave it off on a shared or unlocked computer. Sending still follows your spending limit.</div>}
      {!s.available ? <div className="notice">This computer has no secure place to keep the password, so quick unlock is not available.</div>
        : s.enabled ? <div className="row" style={{ gap: 8 }}><span className="tag">On</span><button className="ghost-btn" onClick={() => void window.slint.quickOff().then(setS)}>Turn off</button></div>
        : <><button className="ghost-btn" onClick={() => setOpen(o => !o)}>Turn on quick unlock</button>
          {open && <form className="row" style={{ gap: 8, marginTop: 8 }} onSubmit={e => { e.preventDefault(); setErr(''); void window.slint.quickOn(pw).then(r => { setS(r); setOpen(false); setPw('') }).catch(x => setErr((x as Error).message)) }}><input type="password" placeholder="Your password" aria-label="Your password" value={pw} onChange={e => setPw(e.target.value)} style={{ flex: 1 }}/><button className="btn-primary" disabled={!pw}>Turn on</button></form>}</>}
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}
