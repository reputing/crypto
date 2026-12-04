import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { useT } from '../prefs'

/** The packaged app runs from a file:// page where the browser clipboard API is refused, so the main process does the copy (it falls back to the browser API in preview). */
export async function copyToClipboard(text: string) {
  try { await window.slint.copyText(text) } catch { await navigator.clipboard.writeText(text) }
}
export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [ok, setOk] = useState(false); const t = useT()
  return (
    <button className={`ghost-btn ${className}`} onClick={async () => { try { await copyToClipboard(text); setOk(true); setTimeout(() => setOk(false), 1500) } catch { /* clipboard blocked */ } }}>
      {ok ? <Check size={15}/> : <Copy size={15}/>}<span>{t(ok ? 'Copied' : label)}</span><span className="sr" role="status">{ok ? 'Copied to clipboard' : ''}</span>
    </button>
  )
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const t = useT()
  return <label className="field"><span>{t(label)}</span>{children}{hint && <small>{t(hint)}</small>}</label>
}
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return <div className="seg wide" role="radiogroup" aria-label={label}>{options.map(o => <button key={o.v} role="radio" aria-checked={value === o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>)}</div>
}
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="toggle" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}><i className="sw"><b/></i></button>
}
export const PageHead = ({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) => {
  const t = useT()
  return <div className="page-head"><div><h1>{t(title)}</h1>{sub && <p className="muted">{t(sub)}</p>}</div>{right}</div>
}
