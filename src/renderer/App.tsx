import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import cat from './assets/kuro-cat.png'

type Acct = { id: string; name: string; family: 'bitcoin' | 'evm' | 'solana'; network: 'mainnet' | 'testnet'; kind: 'hd' | 'watch'; address: string; path?: string }
type Status = { hasVault: boolean; unlocked: boolean; vaultName: string }
const FAM: Record<string, string> = { bitcoin: 'Bitcoin', evm: 'Ethereum (EVM)', solana: 'Solana' }
const NET = (a: Acct) => `${FAM[a.family]} ${a.network === 'mainnet' ? 'Mainnet' : a.family === 'bitcoin' ? 'Testnet' : a.family === 'evm' ? 'Sepolia' : 'Devnet'}`

function useErr() { const [e, s] = useState(''); return [e, (x: unknown) => s(x instanceof Error ? x.message : String(x)), () => s('')] as const }

export function App() {
  const [st, setSt] = useState<Status | null>(null)
  const [accts, setAccts] = useState<Acct[]>([])
  const [mode, setMode] = useState<'welcome' | 'create' | 'import'>('welcome')
  const [theme, setTheme] = useState(localStorage.getItem('theme') ?? 'light')
  const refresh = useCallback(async () => setSt(await window.slint.status()), [])
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme) }, [theme])
  useEffect(() => { void refresh(); return window.slint.onLocked(() => { setAccts([]); setMode('welcome'); void refresh() }) }, [refresh])
  const enter = (a: Acct[]) => { setAccts(a); setMode('welcome'); void refresh() }
  if (!st) return <div className="center">Loading…</div>
  if (st.unlocked) return <Wallet accts={accts} setAccts={setAccts} theme={theme} setTheme={setTheme} onLock={async () => { await window.slint.lock(); setAccts([]); setMode('welcome'); void refresh() }} />
  if (st.hasVault && mode === 'welcome') return <Unlock name={st.vaultName} onDone={enter} onRecover={() => setMode('import')} />
  if (mode === 'create') return <Create onDone={enter} back={() => setMode('welcome')} />
  if (mode === 'import') return <Import onDone={enter} back={() => setMode('welcome')} replacing={st.hasVault} />
  return (
    <div className="center"><div className="card">
      <img className="hero-cat" src={cat} alt="" /><h1>Slint</h1>
      <p>A wallet that lives on this computer. Your keys are encrypted here and never leave it.</p>
      <div className="row"><button className="btn" onClick={() => setMode('create')}>Create a new wallet</button>
        <button className="btn ghost" onClick={() => setMode('import')}>I have a recovery phrase</button></div>
    </div></div>
  )
}

function Unlock({ name, onDone, onRecover }: { name: string; onDone: (a: Acct[]) => void; onRecover: () => void }) {
  const [pw, setPw] = useState(''); const [err, setErr, clr] = useErr(); const [busy, setBusy] = useState(false)
  const go = async (e: React.FormEvent) => { e.preventDefault(); clr(); setBusy(true); try { onDone(await window.slint.unlock(pw)) } catch (x) { setErr(x) } finally { setBusy(false); setPw('') } }
  return (<div className="center"><form className="card" onSubmit={go}>
    <h1>Welcome back</h1><p className="muted">Unlocking vault: <b>{name}</b> (stored on this device, works offline)</p>
    <label htmlFor="pw">Password</label><input id="pw" type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" />
    {err && <div className="err" role="alert">{err}</div>}
    <div className="row spread"><button className="btn" disabled={busy || !pw}>{busy ? 'Unlocking…' : 'Unlock'}</button>
      <button type="button" className="btn ghost" onClick={onRecover}>Forgot password</button></div>
    <p className="muted">Forgot it? Recover into a fresh vault with your recovery phrase. Your current vault file is kept aside, never deleted.</p>
  </form></div>)
}

function Create({ onDone, back }: { onDone: (a: Acct[]) => void; back: () => void }) {
  const [phrase, setPhrase] = useState<string[] | null>(null)
  const [step, setStep] = useState<'show' | 'confirm' | 'pw'>('show'); const [shown, setShown] = useState(false)
  const [pos] = useState(() => [...Array(12).keys()].sort(() => crypto.getRandomValues(new Uint8Array(1))[0] - 128).slice(0, 3).sort((a, b) => a - b))
  const [ans, setAns] = useState<Record<number, string>>({}); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr, clr] = useErr()
  useEffect(() => { window.slint.beginCreate(12).then((r: { mnemonic: string }) => setPhrase(r.mnemonic.split(' '))) }, [])
  const finish = async () => { clr(); try { onDone(await window.slint.finishCreate(pw, ans)); setPhrase(null) } catch (x) { setErr(x) } }
  return (<div className="center"><div className="card">
    {step === 'show' && <>
      <h2>Your recovery phrase</h2>
      <p>These 12 words are the only way to restore your wallet. Write them on paper. Anyone with them can take your funds; Slint cannot recover them for you.</p>
      {shown && phrase ? <div className="words" aria-label="Recovery phrase">{phrase.map((w, i) => <span key={i}><i>{i + 1}</i>{w}</span>)}</div>
        : <button className="btn ghost" onClick={() => setShown(true)}>Reveal phrase (make sure nobody is watching)</button>}
      <div className="row spread"><button className="btn ghost" onClick={back}>Cancel</button><button className="btn" disabled={!shown} onClick={() => setStep('confirm')}>I wrote it down</button></div></>}
    {step === 'confirm' && <>
      <h2>Confirm your backup</h2>
      {pos.map(p => <div key={p}><label htmlFor={`w${p}`}>Word #{p + 1}</label><input id={`w${p}`} autoComplete="off" value={ans[p] ?? ''} onChange={e => setAns({ ...ans, [p]: e.target.value })} /></div>)}
      <button className="btn" onClick={() => { if (pos.every(p => phrase![p] === (ans[p] ?? '').trim().toLowerCase())) { clr(); setStep('pw') } else setErr('Those words do not match your phrase') }}>Check</button>
      {err && <div className="err" role="alert">{err}</div>}</>}
    {step === 'pw' && <>
      <h2>Set a password</h2><p className="muted">Encrypts the vault on this device. It cannot be reset; your recovery phrase is the fallback. 10+ characters.</p>
      <label htmlFor="p1">Password</label><input id="p1" type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" />
      <label htmlFor="p2">Repeat password</label><input id="p2" type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" />
      {err && <div className="err" role="alert">{err}</div>}
      <button className="btn" disabled={pw.length < 10 || pw !== pw2} onClick={finish}>Create wallet</button></>}
  </div></div>)
}

function Import({ onDone, back, replacing }: { onDone: (a: Acct[]) => void; back: () => void; replacing: boolean }) {
  const [m, setM] = useState(''); const [pass, setPass] = useState(''); const [prev, setPrev] = useState<Acct[] | null>(null)
  const [pw, setPw] = useState(''); const [err, setErr, clr] = useErr()
  const preview = async () => { clr(); try { setPrev(await window.slint.previewImport(m, pass)) } catch (x) { setErr(x) } }
  const finish = async () => { clr(); try { onDone(await window.slint.finishImport(m, pass, pw)); setM('') } catch (x) { setErr(x) } }
  return (<div className="center"><div className="card">
    <h2>Import a recovery phrase</h2>
    {replacing && <div className="banner">A vault already exists on this device. It will be kept aside as a backup file, not deleted.</div>}
    {!prev ? <>
      <label htmlFor="m">Recovery phrase (12 or 24 words)</label><input id="m" autoComplete="off" spellCheck={false} value={m} onChange={e => setM(e.target.value)} />
      <label htmlFor="bp">Optional BIP39 passphrase</label><input id="bp" type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="off" />
      <p className="muted">A different passphrase opens a completely different set of accounts. Leave empty unless you set one when you created your wallet.</p>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row spread"><button className="btn ghost" onClick={back}>Cancel</button><button className="btn" disabled={!m.trim()} onClick={preview}>Show my addresses</button></div></>
    : <>
      <p>Do these match the addresses you expect? If not, go back and check your phrase and passphrase.</p>
      {prev.map(a => <div key={a.family} className="acct"><div><b>{FAM[a.family]}</b> <span className="muted">{a.path}</span><div className="mono">{a.address}</div></div></div>)}
      <label htmlFor="ip">New vault password (10+ characters)</label><input id="ip" type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" />
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row spread"><button className="btn ghost" onClick={() => setPrev(null)}>Back</button><button className="btn" disabled={pw.length < 10} onClick={finish}>Import wallet</button></div></>}
  </div></div>)
}

function Wallet({ accts, setAccts, theme, setTheme, onLock }: { accts: Acct[]; setAccts: (a: Acct[]) => void; theme: string; setTheme: (t: string) => void; onLock: () => void }) {
  const [tab, setTab] = useState<'portfolio' | 'receive' | 'settings'>('portfolio')
  const [sel, setSel] = useState(accts[0]?.id)
  const [hidden, setHidden] = useState(localStorage.getItem('hide') === '1')
  const acct = accts.find(a => a.id === sel) ?? accts[0]
  return (<div className="shell">
    <nav aria-label="Main"><div className="brand"><img src={cat} alt="" />Slint</div>
      {(['portfolio', 'receive', 'settings'] as const).map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      <div style={{ flex: 1 }} /><button onClick={onLock}>Lock now</button></nav>
    <main>
      <div className="row spread"><label className="row" style={{ gap: 8 }}>Account
        <select value={acct?.id} onChange={e => setSel(e.target.value)} aria-label="Account" style={{ width: 'auto', margin: 0 }}>
          {accts.map(a => <option key={a.id} value={a.id}>{a.name} · {NET(a)}</option>)}</select></label>
        {acct?.network === 'testnet' && <span className="pill test">TEST NETWORK · no real value</span>}</div>
      {tab === 'portfolio' && <section>
        <div className="row spread"><h2>Portfolio</h2><button className="btn ghost" onClick={() => { localStorage.setItem('hide', hidden ? '0' : '1'); setHidden(!hidden) }}>{hidden ? 'Show' : 'Hide'} balances</button></div>
        <div className="banner">Balance and price providers are not connected in this build, so no balances are shown. Nothing here is estimated or faked. Receiving works now.</div>
        {accts.map(a => <div className="acct" key={a.id}><div><b>{a.name}</b> {a.kind === 'watch' && <span className="pill">watch-only</span>} <span className="pill">{NET(a)}</span>
          <div className="mono muted">{a.address}</div></div><span className="num muted">{hidden ? '•••' : 'unavailable'}</span></div>)}
      </section>}
      {tab === 'receive' && acct && <Receive a={acct} />}
      {tab === 'settings' && <Settings accts={accts} setAccts={setAccts} theme={theme} setTheme={setTheme} />}
    </main></div>)
}

function Receive({ a }: { a: Acct }) {
  const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false)
  useEffect(() => { void QRCode.toDataURL(a.address, { margin: 1, width: 240 }).then(setQr) }, [a.address])
  const nat = a.family === 'bitcoin' ? 'BTC' : a.family === 'evm' ? 'ETH and tokens' : 'SOL and SPL tokens'
  return (<section className="card">
    <h2>Receive {nat}</h2><p>Network: <b>{NET(a)}</b>. Only send assets on this network to this address.</p>
    {qr && <div className="qr"><img src={qr} width={240} height={240} alt={`QR code for ${a.address}`} /></div>}
    <div className="mono" aria-label="Full address">{a.address}</div>
    <p><button className="btn" onClick={async () => { await navigator.clipboard.writeText(a.address); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>Copy address</button> <span role="status">{copied ? 'Copied' : ''}</span></p>
  </section>)
}

function Settings({ accts, setAccts, theme, setTheme }: { accts: Acct[]; setAccts: (a: Acct[]) => void; theme: string; setTheme: (t: string) => void }) {
  const [pw, setPw] = useState(''); const [phrase, setPhrase] = useState(''); const [err, setErr, clr] = useErr(); const [idle, setIdle] = useState(5)
  const [np, setNp] = useState(''); const [msg, setMsg] = useState('')
  return (<section>
    <h2>Settings</h2>
    <div className="row"><button className="btn ghost" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>Theme: {theme}</button>
      <label className="row">Auto-lock after <input type="number" min={1} max={1440} value={idle} onChange={e => setIdle(+e.target.value)} style={{ width: 80, margin: 0 }} /> min
        <button className="btn ghost" onClick={() => window.slint.setIdleMinutes(idle).then(() => setMsg('Saved')).catch(setErr)}>Save</button></label></div>
    <h3>Accounts</h3>
    <div className="row">{(['bitcoin', 'evm', 'solana'] as const).map(f => <button key={f} className="btn ghost" onClick={async () => setAccts(await window.slint.addAccount(f, 'mainnet'))}>+ {FAM[f]}</button>)}</div>
    <h3>Recovery phrase</h3>
    <p className="muted">Re-enter your password to reveal. Recovery restores accounts derived from the phrase; account names and preferences stay on this device.</p>
    <label htmlFor="rp">Password</label><input id="rp" type="password" value={pw} onChange={e => setPw(e.target.value)} />
    <button className="btn" onClick={async () => { clr(); try { const r = await window.slint.reveal(pw); setPhrase(r.mnemonic); setTimeout(() => setPhrase(''), 30000) } catch { setErr('Wrong password') } setPw('') }}>Reveal for 30 seconds</button>
    {phrase && <div className="words">{phrase.split(' ').map((w, i) => <span key={i}><i>{i + 1}</i>{w}</span>)}</div>}
    <h3>Change password</h3>
    <label htmlFor="np">New password</label><input id="np" type="password" value={np} onChange={e => setNp(e.target.value)} autoComplete="new-password" />
    <button className="btn ghost" onClick={async () => { clr(); try { await window.slint.changePassword(pw, np); setMsg('Password changed') } catch (x) { setErr(x) } setNp('') }}>Change (uses password above)</button>
    {err && <div className="err" role="alert">{err}</div>}<div role="status">{msg}</div>
    <p className="muted">{accts.length} accounts</p>
  </section>)
}
