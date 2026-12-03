import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

/** Modal dialog: role=dialog, focus trap, Esc to close, focus restored to the opener. */
export function Dialog({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose); closeRef.current = onClose
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current!
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    ;(el.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[1] ?? focusables()[0])?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab') return
      const f = focusables(); if (!f.length) return
      if (!el.contains(document.activeElement)) { f[0].focus(); e.preventDefault(); return }
      const first = f[0], last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault() }
      else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault() }
    }
    // On the document, not the dialog: if the focused button becomes disabled focus falls to <body> and Esc must still close.
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); prev?.focus?.() }
  }, [])
  return (
    <div className="scrim nodrag" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={18}/></button></header>
        <div className="dlg-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}
