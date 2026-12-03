import { useCallback, useEffect, useState } from 'react'
import { Plug, ShieldAlert } from 'lucide-react'
import { fmtUnits } from '../shared/format'
import type { Env } from '../shared/types'
import { Dialog } from './components/Dialog'
import { CopyButton, PageHead } from './components/ui'

export interface Pending {
  id: string; kind: 'connect' | 'switch' | 'message' | 'typed' | 'tx'; origin: string; insecure: boolean; expiresAt: number; env: Env; chainId: number; chainLabel: string
  account?: { id: string; name: string; address: string }
  choices?: { id: string; name: string; address: string; env: Env }[]
  switchTo?: { env: Env; chainId: number; chainLabel: string }
  message?: { text: string | null; hex: string; bytes: number; opaque: boolean }
  typed?: { primaryType: string; domainName: string; verifyingContract: string; json: string; permit: boolean; unlimited: boolean; summary: string }
  tx?: { to: string; valueBase: string; data: string; selector: string | null; decoded: { kind: string; text: string; unlimited?: boolean; spender?: string; token?: string; symbol?: string }; fee: { maxFeeBase: string; gas: string; gweiMax: string }; nonce: number; remainingBase: string; simulation: { status: 'ok' | 'reverted' | 'unavailable'; reason?: string } }
}

export function usePending(enabled: boolean) {
  const [list, setList] = useState<Pending[]>([])
  const refresh = useCallback(() => { window.slint.dappPending().then(setList as never).catch(() => setList([])) }, [])
  useEffect(() => { if (!enabled) return; refresh(); const off = window.slint.onDapp(refresh); const t = setInterval(refresh, 5000); return () => { off(); clearInterval(t) } }, [enabled, refresh])
  return { list, refresh }
}

const siteLine = (p: Pending) => <div className="site"><Plug size={18}/><b>{p.origin}</b>{p.insecure && <span className="tag watch">not secure (http)</span>}</div>

/** One approval at a time. Closing the dialog rejects: nothing is ever approved by dismissal. */
export function DappApproval({ p, onDone }: { p: Pending; onDone: () => void }) {
  const [acc, setAcc] = useState(p.choices?.find(c => c.env === 'mainnet')?.id ?? p.choices?.[0]?.id ?? '')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [left, setLeft] = useState(Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000)))
  useEffect(() => { const t = setInterval(() => setLeft(Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000))), 500); return () => clearInterval(t) }, [p.expiresAt])
  const choice = p.choices?.find(c => c.id === acc)
  const reject = async () => { try { await window.slint.dappReject(p.id) } finally { onDone() } }
  const approve = async () => { setBusy(true); setErr(''); try { await window.slint.dappApprove(p.id, p.kind === 'connect' ? { accountId: acc, env: choice?.env } : undefined); onDone() } catch (e) { setErr((e as Error).message); setBusy(false) } }
  const tx = p.tx
  const blocked = tx?.simulation.status === 'reverted'
  const title = p.kind === 'connect' ? 'Connection request' : p.kind === 'switch' ? 'Switch network' : p.kind === 'message' ? 'Signature request' : p.kind === 'typed' ? 'Signature request (typed data)' : 'Transaction request'
  const cta = p.kind === 'connect' ? 'Connect' : p.kind === 'switch' ? 'Switch network' : p.kind === 'tx' ? 'Confirm and send' : 'Sign'
  return (
    <Dialog title={title} onClose={reject} wide footer={<><button className="ghost-btn" onClick={reject}>Reject</button><button className="btn-primary" data-autofocus disabled={busy || left === 0 || blocked || (p.kind === 'connect' && !choice)} onClick={approve}>{busy ? 'Working…' : left === 0 ? 'Expired' : cta}</button></>}>
      {siteLine(p)}
      <p className="muted" style={{ margin: '6px 0 8px' }}>{left > 0 ? `Waiting for you. Expires in ${left}s.` : 'This request expired.'}</p>
      {p.kind === 'connect' && <>
        <p>This site wants to see your Ethereum address and ask you to approve signatures and transactions. It cannot move funds on its own: every action is approved here.</p>
        <label className="field"><span>Account to share</span>
          <select value={acc} onChange={e => setAcc(e.target.value)}>{p.choices!.map(c => <option key={c.id} value={c.id}>{c.name} · {c.env === 'mainnet' ? 'Ethereum mainnet' : 'Sepolia (test network)'} · {c.address.slice(0, 8)}…{c.address.slice(-6)}</option>)}</select></label>
        {choice && <div className="mono" aria-label="Account address">{choice.address}</div>}
        {choice?.env === 'testnet' && <div className="notice">Test network: no real value.</div>}
      </>}
      {p.kind === 'switch' && p.switchTo && <p>This site asks to switch your connection from <b>{p.chainLabel}</b> to <b>{p.switchTo.chainLabel}</b> (chain {p.switchTo.chainId}) using the same address.</p>}
      {p.kind !== 'connect' && p.account && <div className="review"><div><dt>Account</dt><dd>{p.account.name}<div className="mono">{p.account.address}</div></dd></div><div><dt>Network</dt><dd>{p.chainLabel} (chain {p.chainId}){p.env === 'testnet' && <span className="tag test">TEST NETWORK</span>}</dd></div></div>}
      {p.kind === 'message' && p.message && <>
        {p.message.opaque
          ? <div className="notice warn"><ShieldAlert size={15} style={{ verticalAlign: -3 }}/> This is not readable text ({p.message.bytes} bytes). Signing opaque data can authorise actions you cannot see. Only sign it if you fully trust this site.</div>
          : <p className="muted" style={{ margin: '4px 0' }}>This site asks you to sign this message. It is free and does not send a transaction.</p>}
        <pre className="msgbox" aria-label="Message to sign">{p.message.text ?? p.message.hex}</pre>
      </>}
      {p.kind === 'typed' && p.typed && <>
        {p.typed.permit && <div className="notice warn"><ShieldAlert size={15} style={{ verticalAlign: -3 }}/> {p.typed.unlimited ? 'Unlimited token spending permission. ' : 'Token spending permission. '}{p.typed.summary}</div>}
        {!p.typed.permit && <p className="muted">{p.typed.summary}</p>}
        <div className="review"><div><dt>Type</dt><dd>{p.typed.primaryType}</dd></div><div><dt>Domain</dt><dd>{p.typed.domainName || 'unnamed'}</dd></div><div><dt>Verifying contract</dt><dd className="mono">{p.typed.verifyingContract || 'none'}</dd></div></div>
        <pre className="msgbox" aria-label="Typed data">{p.typed.json}</pre>
      </>}
      {p.kind === 'tx' && tx && <>
        <div className={`notice ${tx.decoded.kind === 'unknown' || tx.decoded.unlimited ? 'warn' : ''}`}>{tx.decoded.unlimited && <b>Unlimited approval. </b>}{tx.decoded.text}</div>
        <dl className="review">
          <div><dt>To (full address)</dt><dd className="mono">{tx.to}</dd></div>
          <div><dt>Amount</dt><dd><b>{fmtUnits(tx.valueBase, 18, 8)} ETH</b></dd></div>
          {tx.selector && <div><dt>Function</dt><dd className="mono">{tx.selector} <CopyButton text={tx.data} label="Copy data"/></dd></div>}
          <div><dt>Network fee (max)</dt><dd>{fmtUnits(tx.fee.maxFeeBase, 18, 8)} ETH <small className="muted">gas {tx.fee.gas} × {tx.fee.gweiMax} gwei</small></dd></div>
          <div><dt>Remaining after</dt><dd>{fmtUnits(tx.remainingBase, 18, 8)} ETH</dd></div>
          <div><dt>Nonce</dt><dd>{tx.nonce}</dd></div>
        </dl>
        {tx.data !== '0x' && <details><summary>Raw call data</summary><pre className="msgbox">{tx.data}</pre></details>}
        {tx.simulation.status === 'ok' && <div className="notice">Gas estimation succeeded. That is not a guarantee the site or contract is safe.</div>}
        {tx.simulation.status === 'unavailable' && <div className="notice warn">Simulation unavailable ({tx.simulation.reason}). That does not mean this is safe.</div>}
        {tx.simulation.status === 'reverted' && <div className="notice warn">The network predicts this would fail: {tx.simulation.reason}. Approving is blocked.</div>}
      </>}
      {err && <div className="err" role="alert">{err}</div>}
    </Dialog>
  )
}

interface Session { origin: string; accountName: string | null; address: string | null; chainLabel: string; chainId: number; env: Env; connectedAt: number; lastUsed: number; expiresAt: number }
export function ConnectionsPage({ preview }: { preview: boolean }) {
  const [st, setSt] = useState<{ listening: boolean; port: number; paired: boolean; connected: boolean; extensionDir: string } | null>(null)
  const [sessions, setSessions] = useState<Session[]>([]); const [code, setCode] = useState(''); const [err, setErr] = useState('')
  const load = useCallback(() => { if (preview) return; window.slint.dappStatus().then(setSt as never).catch(e => setErr((e as Error).message)); window.slint.dappSessions().then(setSessions as never).catch(() => {}) }, [preview])
  useEffect(() => { load(); const off = window.slint.onDapp(load); const t = setInterval(load, 4000); return () => { off(); clearInterval(t) } }, [load])
  if (preview) return <div className="page"><div className="page-in panel"><PageHead title="Connections"/><div className="notice">Connections are not available in preview mode.</div></div></div>
  const when = (t: number) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Connections" sub="Let websites ask your wallet for approval through the Slint browser extension. The extension holds no keys."/>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="sec">Browser extension</div>
      <div className="list-row"><div className="grow"><b>{st?.connected ? 'Extension connected' : st?.paired ? 'Paired, extension not connected' : 'Not paired'}</b><small>{st?.listening ? `Local bridge listening on 127.0.0.1:${st.port} (this computer only)` : 'The local bridge is not running'}</small></div>
        <button className="ghost-btn" onClick={async () => { setErr(''); try { setCode((await window.slint.dappCreatePairing()).code); load() } catch (e) { setErr((e as Error).message) } }}>Create pairing code</button>
        {st?.paired && <button className="ghost-btn danger" onClick={async () => { await window.slint.dappResetPairing(); setCode(''); load() }}>Reset pairing</button>}</div>
      {code && <div className="notice"><div>Paste this into the Slint extension. It works once and replaces any earlier code:</div><div className="mono" style={{ margin: '8px 0' }} aria-label="Pairing code">{code}</div><CopyButton text={code} label="Copy code"/></div>}
      <ol className="steps muted"><li>Chrome, Edge or Brave: open <b>Extensions</b>, switch on <b>Developer mode</b>, choose <b>Load unpacked</b> and select the folder below.</li><li>Open the Slint extension, paste the pairing code, press <b>Pair</b>.</li><li>Visit a site and press its connect button; approve here.</li></ol>
      <div className="row"><div className="mono muted" style={{ flex: 1 }}>{st?.extensionDir}</div><button className="ghost-btn" onClick={() => void window.slint.showExtensionFolder()}>Show folder</button></div>
      <div className="sec">Connected sites</div>
      {sessions.map(s => (
        <div className="list-row" key={s.origin}>
          <div className="grow"><b>{s.origin}</b><span className={`tag ${s.env === 'testnet' ? 'test' : ''}`}>{s.chainLabel}</span>
            <small>{s.accountName ?? 'Account'} · <span className="mono">{s.address ?? 'locked'}</span></small>
            <small>Can: see this address, request signatures and transactions (each needs your approval). Connected {when(s.connectedAt)} · last used {when(s.lastUsed)} · expires if idle {when(s.expiresAt)}</small></div>
          <button className="ghost-btn danger" onClick={async () => setSessions(await window.slint.dappDisconnect(s.origin) as never)}>Disconnect</button>
        </div>))}
      {!sessions.length && <div className="notice">No sites are connected.</div>}
    </div></div>
  )
}
