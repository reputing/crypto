import { useEffect, useState } from 'react'
import { Minus, Square, Copy, X, PanelLeft } from 'lucide-react'

/** One working set of window controls plus a draggable strip. The frame itself is hidden (frameless window). */
export function TitleBar({ onToggleSidebar, label, showSidebarToggle }: { onToggleSidebar?: () => void; label?: string; showSidebarToggle: boolean }) {
  const [max, setMax] = useState(false)
  useEffect(() => window.slint.onMaximized(setMax), [])
  return (
    <div className="titlebar">
      {showSidebarToggle && <button className="tb-btn tb-side nodrag" aria-label="Toggle sidebar (Ctrl+B)" title="Sidebar (Ctrl+B)" onClick={onToggleSidebar}><PanelLeft size={15} strokeWidth={1.8}/></button>}
      {label && <div className="tb-label" role="status">{label}</div>}
      <div className="tb-controls nodrag">
        <button className="tb-btn" aria-label="Minimize" onClick={() => void window.slint.winMinimize()}><Minus size={14} strokeWidth={1.6}/></button>
        <button className="tb-btn" aria-label={max ? 'Restore' : 'Maximize'} onClick={() => void window.slint.winToggleMaximize().then(setMax)}>{max ? <Copy size={12} strokeWidth={1.6}/> : <Square size={12} strokeWidth={1.6}/>}</button>
        <button className="tb-btn tb-close" aria-label="Close" onClick={() => void window.slint.winClose()}><X size={15} strokeWidth={1.6}/></button>
      </div>
    </div>
  )
}
