import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Small accessible popover menu: button + role=menu, arrow keys, Esc, outside click. */
export function Menu({ trigger, label, children, align = 'left', className = '' }: { trigger: (open: boolean) => ReactNode; label: string; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off)
  }, [open])
  useEffect(() => { if (open) root.current?.querySelector<HTMLElement>('[role=menuitemradio],[role=menuitem],input')?.focus() }, [open])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); root.current?.querySelector<HTMLElement>('button')?.focus(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = [...root.current!.querySelectorAll<HTMLElement>('[role=menuitemradio],[role=menuitem]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); e.preventDefault()
  }
  return (
    <div className={`menu ${className}`} ref={root} onKeyDown={key}>
      <button type="button" className="menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen(o => !o)}>{trigger(open)}</button>
      {open && <div className={`menu-pop ${align}`} role="menu" aria-label={label}>{children(() => setOpen(false))}</div>}
    </div>
  )
}
