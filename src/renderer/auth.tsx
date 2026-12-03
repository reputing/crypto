import { useEffect, useState } from 'react'
import { useT } from './prefs'
import cat from './assets/slint-logo.png'
import type { Family } from '../shared/types'
import type { Acct } from './types'

const FAM: Record<Family, string> = { bitcoin: 'Bitcoin', litecoin: 'Litecoin', evm: 'Ethereum networks (EVM)', solana: 'Solana', ton: 'TON' }
const useErr = () => { const [e, s] = useState(''); return [e, (x: unknown) => s(x instanceof Error ? x.message : String(x)), () => s('')] as const }

export function Welcome({ onCreate, onImport }: { onCreate: () => void; onImport: () => void }) {
  return (
    <div className="auth"><div className="panel auth-card">
      <img className="auth-cat" src={cat} alt=""/>
      <h1>Slint</h1>
      <p>A wallet that lives on this computer. Your keys are encrypted here and never leave it. No account, no server, no sign-up.</p>
      <div className="row" style={{ marginTop: 18 }}><button className="btn-primary" onClick={onCreate}>Create a new wallet</button><button className="ghost-btn" onClick={onImport}>I have a recovery phrase</button></div>
    </div></div>
  )
}

export function Unlock({ name, onDone, onRecover }: { name: string; onDone: (a: Acct[]) => void; onRecover: () => void }) {
  const t = useT(); const [pw, setPw] = useState(''); const [err, setErr, clr] = useErr(); const [busy, setBusy] = useState(false); const [quick, setQuick] = useState<{ enabled: boolean; biometric: boolean } | null>(null)
  useEffect(() => { void window.slint.quickGet().then(setQuick).catch(() => setQuick(null)) }, [])
  const fast = async () => { clr(); setBusy(true); try { onDone(await window.slint.quickUnlock() as Acct[]) } catch (x) { setErr(x); void window.slint.quickGet().then(setQuick).catch(() => {}) } finally { setBusy(false) } }
  const go = async (e: React.FormEvent) => { e.preventDefault(); clr(); setBusy(true); try { onDone(await window.slint.unlock(pw)) } catch (x) { setErr(x) } finally { setBusy(false); setPw('') } }
  return (
    <div className="auth"><form className="panel auth-card" onSubmit={go}>
      <img className="auth-cat" src={cat} alt=""/>
      <h1>{t('Welcome back')}</h1><p className="muted">Unlocking vault: <b>{name}</b>. It is stored on this device and works offline.</p>
      <label className="field"><span>{t('Password')}</span><input type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password"/></label>
      {err && <div className="err" role="alert">{err}</div>}
      {quick?.enabled && <button type="button" className="ghost-btn" disabled={busy} onClick={() => void fast()} style={{ width: '100%', marginBottom: 8 }}>{quick.biometric ? 'Unlock with Touch ID' : 'Unlock with this computer'}</button>}
      <div className="row sb"><button className="btn-primary" disabled={busy || !pw}>{busy ? 'Unlocking…' : t('Unlock')}</button><button type="button" className="ghost-btn" onClick={onRecover}>{t('Forgot password')}</button></div>
      <p className="muted" style={{ fontSize: 13 }}>Forgot it? Recover into a fresh vault with your recovery phrase. Your current vault file is kept aside, never deleted.</p>
    </form></div>
  )
}

export function Create({ onDone, back }: { onDone: (a: Acct[]) => void; back: () => void }) {
  const [phrase, setPhrase] = useState<string[] | null>(null)
  const [step, setStep] = useState<'show' | 'confirm' | 'pw'>('show'); const [shown, setShown] = useState(false)
  const [pos] = useState(() => { const idx = [...Array(12).keys()]; const r = crypto.getRandomValues(new Uint32Array(12)); idx.sort((a, b) => r[a] - r[b]); return idx.slice(0, 3).sort((a, b) => a - b) })
  const [ans, setAns] = useState<Record<number, string>>({}); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr, clr] = useErr()
  useEffect(() => { window.slint.beginCreate(12).then(r => setPhrase(r.mnemonic.split(' '))).catch(setErr) }, [])
  const finish = async () => { clr(); try { onDone(await window.slint.finishCreate(pw, ans)); setPhrase(null) } catch (x) { setErr(x) } }
  return (
    <div className="auth"><div className="panel auth-card">
      {step === 'show' && <>
        <h2>Your recovery phrase</h2>
        <p>These 12 words are the only way to restore your wallet. Write them on paper. Anyone with them can take your funds; Slint cannot recover them for you.</p>
        {shown && phrase ? <div className="words" aria-label="Recovery phrase">{phrase.map((w, i) => <span key={i}><i>{i + 1}</i>{w}</span>)}</div>
          : <button className="ghost-btn" onClick={() => setShown(true)}>Reveal phrase (make sure nobody is watching)</button>}
        <div className="row sb" style={{ marginTop: 14 }}><button className="ghost-btn" onClick={back}>Cancel</button><button className="btn-primary" disabled={!shown} onClick={() => setStep('confirm')}>I wrote it down</button></div></>}
      {step === 'confirm' && <>
        <h2>Confirm your backup</h2>
        {pos.map(p => <label className="field" key={p}><span>Word #{p + 1}</span><input autoComplete="off" value={ans[p] ?? ''} onChange={e => setAns({ ...ans, [p]: e.target.value })}/></label>)}
        <button className="btn-primary" onClick={() => { if (pos.every(p => phrase![p] === (ans[p] ?? '').trim().toLowerCase())) { clr(); setStep('pw') } else setErr('Those words do not match your phrase') }}>Check</button>
        {err && <div className="err" role="alert">{err}</div>}</>}
      {step === 'pw' && <>
        <h2>Set a password</h2><p className="muted">Encrypts the vault on this device. It cannot be reset; your recovery phrase is the fallback. 10+ characters.</p>
        <label className="field"><span>Password</span><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password"/></label>
        <label className="field"><span>Repeat password</span><input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password"/></label>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={pw.length < 10 || pw !== pw2} onClick={finish}>Create wallet</button></>}
    </div></div>
  )
}

export function Import({ onDone, back, replacing }: { onDone: (a: Acct[]) => void; back: () => void; replacing: boolean }) {
  const [m, setM] = useState(''); const [pass, setPass] = useState(''); const [prev, setPrev] = useState<{ family: Family; address: string; path: string }[] | null>(null)
  const [pw, setPw] = useState(''); const [err, setErr, clr] = useErr()
  const preview = async () => { clr(); try { setPrev(await window.slint.previewImport(m, pass)) } catch (x) { setErr(x) } }
  const finish = async () => { clr(); try { onDone(await window.slint.finishImport(m, pass, pw)); setM('') } catch (x) { setErr(x) } }
  return (
    <div className="auth"><div className="panel auth-card">
      <h2>Import a recovery phrase</h2>
      {replacing && <div className="notice">A vault already exists on this device. It will be kept aside as a backup file, not deleted.</div>}
      {!prev ? <>
        <label className="field"><span>Recovery phrase (12 or 24 words)</span><input autoComplete="off" spellCheck={false} value={m} onChange={e => setM(e.target.value)}/></label>
        <label className="field"><span>Optional BIP39 passphrase</span><input type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="off"/><small>A different passphrase opens a completely different set of accounts. Leave empty unless you set one when you created your wallet.</small></label>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row sb"><button className="ghost-btn" onClick={back}>Cancel</button><button className="btn-primary" disabled={!m.trim()} onClick={preview}>Show my addresses</button></div></>
      : <>
        <p>Do these match the addresses you expect? If not, go back and check your phrase and passphrase.</p>
        {prev.map(a => <div key={a.family} className="list-row"><div className="grow"><b>{FAM[a.family]}</b> <span className="muted">{a.path}</span><div className="mono">{a.address}</div></div></div>)}
        <label className="field"><span>New vault password (10+ characters)</span><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password"/></label>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row sb"><button className="ghost-btn" onClick={() => setPrev(null)}>Back</button><button className="btn-primary" disabled={pw.length < 10} onClick={finish}>Import wallet</button></div></>}
    </div></div>
  )
}
