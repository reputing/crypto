import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, BookUser, Coins, History, Layers, Receipt, Sprout, CreditCard, Wallet, Bell, CircleDollarSign, ShoppingBag, Users, Image as ImageIcon, LayoutGrid, Lock, Moon, Palette, Plug, ShieldCheck, Sun } from 'lucide-react'
import cat from './assets/slint-logo.png'
import { NAV_ITEMS, usePrefs, useT } from './prefs'
import { Avatar, useProfile } from './settingsui'

const ICONS: Record<string, typeof Coins> = { portfolio: LayoutGrid, assets: Coins, coins: CircleDollarSign, subwallets: Wallet, bridge: ArrowLeftRight, earn: Sprout, buy: CreditCard, pnl: Receipt, watch: Bell, people: Users, collectibles: ImageIcon, shop: ShoppingBag, swap: ArrowLeftRight, activity: History, connections: Plug, accounts: Layers, contacts: BookUser, customize: Palette, settings: ShieldCheck }

/**
 * Dynamic sidebar: hidden (peeks when you touch the left edge or focus it), rail (icons) or expanded (labels).
 * Pinned modes push the content; hidden mode overlays it, so the portfolio keeps its exact composition.
 */
export function Sidebar({ page, setPage, pending, onLock, locked, preview }: { page: string; setPage: (p: string) => void; pending: number; onLock: () => void; locked: boolean; preview: boolean }) {
  const { p, set } = usePrefs(); const t = useT()
  const profile = useProfile(preview)
  const [peek, setPeek] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const order = [...p.navOrder, ...NAV_ITEMS.map(n => n.id).filter(id => !p.navOrder.includes(id))] // items added in newer versions appear for existing users
  const items = order.filter(id => !p.navHidden.includes(id) || id === 'customize').map(id => NAV_ITEMS.find(n => n.id === id)!).filter(Boolean)
  const idx = Math.max(0, items.findIndex(i => i.id === page))
  const expanded = p.sidebar === 'expanded' || (p.sidebar === 'hidden' && peek)
  useEffect(() => { if (p.sidebar !== 'hidden') setPeek(false) }, [p.sidebar])
  return (
    <>
      {p.sidebar === 'hidden' && <div className="side-hot nodrag" onMouseEnter={() => setPeek(true)} aria-hidden="true"/>}
      <aside className={`side ${p.sidebar} ${peek ? 'peek' : ''}`} ref={ref} aria-label="Sidebar"
        onMouseLeave={() => { // mouse-driven auto-hide; keyboard focus (focus-visible) keeps it open
          const a = document.activeElement as HTMLElement | null
          if (p.sidebar === 'hidden' && !(a && ref.current?.contains(a) && a.matches(':focus-visible'))) setPeek(false)
        }}
        onFocus={() => { if (p.sidebar === 'hidden') setPeek(true) }}
        onBlur={e => { if (p.sidebar === 'hidden' && !e.currentTarget.contains(e.relatedTarget as Node)) setPeek(false) }}>
        <div className={`panel side-inner ${expanded ? 'open' : 'closed'} nodrag`}>
          <div className="side-brand"><img src={cat} alt="" width={34} height={34}/><span className="lbl">Slint</span></div>
          {profile?.name && <div className="side-me" title={profile.name}><Avatar profile={profile} size={26}/><span className="lbl">{profile.name}</span></div>}
          <nav aria-label="Main" className="side-nav" style={{ ['--i' as string]: idx, ['--n' as string]: items.length }}>
            <i className="side-glide" aria-hidden="true"/>
            {items.map(n => {
              const Ic = ICONS[n.id]
              return (
                <button key={n.id} className={page === n.id ? 'on' : ''} aria-current={page === n.id ? 'page' : undefined} title={t(n.label)} onClick={() => { setPage(n.id); if (p.sidebar === 'hidden') setPeek(false) }}>
                  <Ic size={19} strokeWidth={1.7}/><span className="lbl">{t(n.label)}</span>
                  {n.id === 'activity' && pending > 0 && <em className="badge" aria-label={`${pending} pending`}>{pending}</em>}
                </button>
              )
            })}
          </nav>
          <div className="sp"/>
          <div className="side-foot">
            <button title="Switch theme" onClick={() => set({ theme: p.theme === 'cotton' ? 'blackberry' : 'cotton' })}>
              {p.theme === 'cotton' ? <Moon size={18} strokeWidth={1.7}/> : <Sun size={18} strokeWidth={1.7}/>}<span className="lbl">{p.theme === 'cotton' ? 'Blackberry' : 'Cotton candy'}</span>
            </button>
            {!preview && !locked && <button title="Lock wallet" onClick={onLock}><Lock size={18} strokeWidth={1.7}/><span className="lbl">Lock</span></button>}
          </div>
        </div>
      </aside>
    </>
  )
}
