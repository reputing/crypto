import { Check, ChevronDown } from 'lucide-react'
import type { AssetView } from '../../shared/types'
import { Menu } from './Menu'
import { TokenIcon } from './TokenIcon'

export interface NetRow { key: string; label: string; amount: string; icon: Pick<AssetView, 'symbol' | 'color' | 'native' | 'chain' | 'listed'> }
/** Network dropdown: pick which network an asset lives on. Balances are shown per network, with an optional "Total" row. */
export function NetworkPicker({ rows, value, onChange, total, label = 'Network' }: { rows: NetRow[]; value: string; onChange: (k: string) => void; total?: { label: string; amount: string; icon: NetRow['icon'] }; label?: string }) {
  const cur = rows.find(r => r.key === value)
  return (
    <Menu label={label} className="netpick" trigger={open => (<>
      {cur ? <TokenIcon asset={cur.icon} size={26}/> : total ? <TokenIcon asset={total.icon} size={26}/> : null}
      <span className="np-name">{cur ? cur.label : total?.label ?? 'All networks'}</span>
      <ChevronDown size={16} className={open ? 'flip' : ''}/></>)}>
      {close => (<>
        {rows.map(r => (
          <button key={r.key} role="menuitemradio" aria-checked={value === r.key} className="np-row" onClick={() => { onChange(r.key); close() }}>
            <TokenIcon asset={r.icon} size={30}/><span className="np-l">{r.label}</span><span className="np-a num">{r.amount}</span>{value === r.key && <Check size={14}/>}
          </button>))}
        {total && <button role="menuitemradio" aria-checked={value === 'all'} className="np-row np-total" onClick={() => { onChange('all'); close() }}>
          <TokenIcon asset={total.icon} size={30}/><span className="np-l">{total.label}</span><span className="np-a num">{total.amount}</span>{value === 'all' && <Check size={14}/>}</button>}
      </>)}
    </Menu>
  )
}
