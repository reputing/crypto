import { useCallback, useEffect, useState } from 'react'
import { Field } from './components/ui'
import type { Acct } from './types'

interface W { id: string; name: string; accounts: number }

/**
 * Wallets: the main wallet plus any number of extra wallets, each with its own 12 or 24 word recovery phrase. All of them live
 * in the same encrypted vault and open with the same password; each phrase restores only its own wallet.
 */
export function WalletsCard({ setAccts, pick, onPick }: { setAccts: (a: Acct[]) => void; pick: string | undefined; onPick: (id: string | undefined) => void }) {
  const [list, setList] = useState<W[]>([]); const [err, setErr] = useState(''); const [mode, setMode] = useState<'none' | 'create' | 'import' | 'confirm'>('none')
  const [name, setName] = useState(''); const [phrase, setPhrase] = useState(''); const [pp, setPp] = useState(''); const [words, setWords] = useState<string[]>([]); const [idx, setIdx] = useState<number[]>([]); const [ans, setAns] = useState<Record<number, string>>({})
  const [revealFor, setRevealFor] = useState<{ id: string; kind: 'show' | 'remove' } | null>(null); const [pw, setPw] = useState(''); const [shown, setShown] = useState<{ id: string; mnemonic: string; pp: boolean } | null>(null); const [busy, setBusy] = useState(false)
  const load = useCallback(() => void window.slint.walletList().then(setList).catch(e => setErr((e as Error).message)), [])
  useEffect(load, [load])
  const done = (r: { wallets: W[]; accounts: unknown[]; id?: string }) => { setList(r.wallets); setAccts(r.accounts as Acct[]); setMode('none'); setName(''); setPhrase(''); setPp(''); setWords([]); setAns({}); if (r.id) onPick(r.id) }
  const guard = async (fn: () => Promise<void>) => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const begin = () => guard(async () => { const r = await window.slint.walletBegin(12); const w = r.mnemonic.split(' '); setWords(w); const pickIdx = [...new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].sort(() => Math.random() - 0.5).slice(0, 3))].sort((a, b) => a - b); setIdx(pickIdx); setAns({}); setMode('confirm') })
  const money = (n: number) => `${n} account${n === 1 ? '' : 's'}`
  return (
    <>
      <div className="sec">Wallets</div>
      <p className="muted" style={{ marginTop: 0 }}>Keep savings and spending apart: each wallet has its own recovery phrase. Pick which one new accounts are added to.</p>
      <Field label="Add new accounts to"><select value={pick ?? 'main'} onChange={e => onPick(e.target.value === 'main' ? undefined : e.target.value)}>{list.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      {list.map(w => (
        <div className="list-row" key={w.id}><div className="grow"><b>{w.name}</b><small>{w.id === 'main' ? 'Main wallet' : 'Own recovery phrase'} · {money(w.accounts)} per network</small></div>
          <button className="ghost-btn" onClick={() => { setRevealFor({ id: w.id, kind: 'show' }); setPw(''); setShown(null) }}>Recovery phrase</button>
          {w.id !== 'main' && <button className="ghost-btn" onClick={() => { setRevealFor({ id: w.id, kind: 'remove' }); setPw('') }}>Remove</button>}</div>
      ))}
      {revealFor && <form className="row" style={{ gap: 8, margin: '8px 0' }} onSubmit={e => { e.preventDefault(); void guard(async () => {
        if (revealFor.kind === 'show') { const r = await window.slint.reveal(pw, revealFor.id === 'main' ? undefined : revealFor.id); setShown({ id: revealFor.id, mnemonic: r.mnemonic, pp: r.passphraseUsed }) }
        else { done(await window.slint.walletRemove(revealFor.id, pw)); setRevealFor(null); if (pick === revealFor.id) onPick(undefined) }
        setPw('') }) }}>
        <input type="password" autoFocus placeholder="Your password" value={pw} onChange={e => setPw(e.target.value)} aria-label="Password" style={{ flex: 1 }}/>
        <button className="btn-primary" disabled={busy || !pw}>{revealFor.kind === 'show' ? 'Show phrase' : 'Remove wallet'}</button><button type="button" className="ghost-btn" onClick={() => { setRevealFor(null); setShown(null) }}>Close</button></form>}
      {revealFor?.kind === 'remove' && <div className="notice warn">Removing a wallet only takes it out of Slint. Its coins stay on the blockchain and come back if you add the recovery phrase again. Make sure you have the phrase first.</div>}
      {shown && <div className="notice warn"><b>Write this down and keep it offline.</b><div className="mono" style={{ margin: '6px 0', userSelect: 'all' }}>{shown.mnemonic}</div>{shown.pp && 'This wallet also uses a passphrase, which you need as well.'}</div>}

      {mode === 'none' && <div className="row" style={{ gap: 8, marginTop: 8 }}><button className="ghost-btn" onClick={() => setMode('create')}>+ New wallet</button><button className="ghost-btn" onClick={() => setMode('import')}>+ Import with a phrase</button></div>}
      {mode === 'create' && <div style={{ marginTop: 8 }}><Field label="Wallet name"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="Savings"/></Field>
        <div className="row" style={{ gap: 8 }}><button className="btn-primary" disabled={busy || !name.trim()} onClick={() => void begin()}>Generate recovery phrase</button><button className="ghost-btn" onClick={() => setMode('none')}>Cancel</button></div></div>}
      {mode === 'confirm' && <div style={{ marginTop: 8 }}>
        <div className="notice warn"><b>Write these 12 words down, in order, and keep them offline.</b> Anyone with them controls this wallet, and nobody can recover them for you.<div className="mono" style={{ margin: '8px 0', userSelect: 'all' }}>{words.map((w, i) => `${i + 1}. ${w}`).join('   ')}</div></div>
        <p className="muted">Prove you saved them: type words {idx.map(i => i + 1).join(', ')}.</p>
        <div className="row" style={{ gap: 8 }}>{idx.map(i => <input key={i} placeholder={`Word ${i + 1}`} value={ans[i] ?? ''} onChange={e => setAns({ ...ans, [i]: e.target.value })} autoComplete="off" spellCheck={false} style={{ flex: 1 }}/>)}</div>
        <div className="row" style={{ gap: 8, marginTop: 8 }}><button className="btn-primary" disabled={busy || idx.some(i => !ans[i])} onClick={() => void guard(async () => done(await window.slint.walletFinish(name, ans)))}>Create wallet</button><button className="ghost-btn" onClick={() => { setMode('none'); setWords([]) }}>Cancel</button></div></div>}
      {mode === 'import' && <div style={{ marginTop: 8 }}><Field label="Wallet name"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="Old wallet"/></Field>
        <Field label="Recovery phrase" hint="12 or 24 words separated by spaces. It is stored encrypted in your vault and never leaves this computer."><textarea value={phrase} onChange={e => setPhrase(e.target.value)} rows={3} autoComplete="off" spellCheck={false} style={{ width: '100%' }}/></Field>
        <Field label="Passphrase (optional)"><input type="password" value={pp} onChange={e => setPp(e.target.value)} autoComplete="off"/></Field>
        <div className="row" style={{ gap: 8 }}><button className="btn-primary" disabled={busy || !name.trim() || !phrase.trim()} onClick={() => void guard(async () => done(await window.slint.walletImport(name, phrase, pp || undefined)))}>Import wallet</button><button className="ghost-btn" onClick={() => { setMode('none'); setPhrase('') }}>Cancel</button></div></div>}
      {err && <div className="err" role="alert">{err}</div>}
    </>
  )
}
