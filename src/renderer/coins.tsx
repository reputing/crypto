import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { AssetView, Env } from '../shared/types'
import { NETS, type NetDef } from '../core/networks'
import { VERIFIED } from '../core/tokens'
import { CopyButton, PageHead } from './components/ui'
import { TokenIcon } from './components/TokenIcon'
import type { Acct } from './types'

/**
 * The default asset list: every coin and token Slint can hold, whether or not you hold any yet, each with the address
 * that receives it. Built from the bundled registry (no network). Tokens are verified against the chain by
 * `npm run verify:tokens`; Binance-Peg rows are labelled as pegs and are NOT the native coin of their own chain.
 */
export interface Coin { key: string; symbol: string; name: string; color: string; peg: boolean; members: AssetView[] }

export function catalog(env: Env): Coin[] {
  const nets = NETS.filter(n => n.env === env); const byNet = new Map<string, NetDef>(nets.map(n => [n.key, n]))
  const out = new Map<string, Coin>()
  const stub = (n: NetDef, symbol: string, name: string, decimals: number, dp: number, color: string, native: boolean, contract?: string, group?: string): AssetView => ({
    id: native ? `${n.key}:${env}:native` : `${n.key}:${env}:${contract}`, chain: n.family, network: n.key, chainLabel: n.label, symbol, name, decimals, dp, balanceBase: null, priceTicker: null, price: null, fiat: null,
    change24hPct: null, allocation: null, native, contract, color, listed: true, source: native ? 'native' : 'registry', group: group ?? symbol, accountIds: []
  })
  const add = (a: AssetView) => { const c = out.get(a.symbol) ?? { key: a.symbol, symbol: a.symbol, name: a.name, color: a.color, peg: false, members: [] }; c.members.push(a); if (a.native) { c.name = a.name; c.color = a.color }; out.set(a.symbol, c) }
  for (const n of nets) add(stub(n, n.native.symbol, n.native.name, n.native.decimals, n.native.dp, n.native.color, true))
  for (const t of VERIFIED) { const n = byNet.get(t.net); if (n) add(stub(n, t.symbol, t.name, t.decimals, t.dp, t.color, false, t.address, t.group)) }
  // A row is a peg only when every member is a Binance-Peg token (BTCB-style rows next to a real BTC are not).
  for (const c of out.values()) c.peg = c.members.every(m => /Binance-Peg/.test(m.name))
  return [...out.values()].sort((a, b) => a.symbol.localeCompare(b.symbol))
}

const short = (a: string) => (a.length > 22 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a)

export function CoinsPage({ accts, env, preview, onReceive }: { accts: Acct[]; env: Env; preview: boolean; onReceive: (asset: AssetView, members: AssetView[]) => void }) {
  const [q, setQ] = useState('')
  const coins = useMemo(() => catalog(env), [env])
  const list = coins.filter(c => !q.trim() || `${c.symbol} ${c.name} ${c.members.map(m => m.chainLabel).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
  const addrFor = (c: Coin) => { const m = c.members[0]; return accts.find(a => a.family === m.chain && a.network === env && a.kind !== 'watch')?.address ?? null }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="All coins" sub={`${coins.length} coins and tokens, each with the address that receives it. Slint supports ${new Set(coins.flatMap(c => c.members.map(m => m.network))).size} networks; pick the network when you receive.`}/>
      <label style={{ position: 'relative', display: 'block', marginBottom: 14 }}><Search size={16} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--ink3)' }}/><input className="input" style={{ paddingLeft: 34 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search a coin, token or network" aria-label="Search coins"/></label>
      {list.map(c => {
        const addr = preview ? null : addrFor(c)
        return (
          <div className="list-row" key={c.key} style={{ alignItems: 'center' }}>
            <TokenIcon asset={{ symbol: c.symbol, color: c.color, native: c.members[0].native, chain: c.members[0].chain, listed: true }} size={38}/>
            <div className="grow"><b>{c.name}</b> <span className="muted">{c.symbol}</span>
              {c.peg && <span className="tag" title="A token on BNB Chain that tracks this coin. It is not the coin on its own network, which Slint does not support yet.">Binance-Peg</span>}
              <div>{c.members.map(m => <span className="tag" key={m.id}>{m.chainLabel}</span>)}</div>
              {addr && <small className="mono" title={addr}>{short(addr)}</small>}
            </div>
            {addr && <CopyButton text={addr} label="Copy"/>}
            <button className="ghost-btn" disabled={preview} onClick={() => onReceive(c.members[0], c.members)}>Receive</button>
          </div>
        )
      })}
      {!list.length && <div className="notice">Nothing matches “{q}”.</div>}
      <div className="notice" style={{ marginTop: 12 }}>Coins whose own networks Slint does not support yet (XRP, Cardano, Dogecoin, Polkadot, TRON, Cosmos, Filecoin and others) appear here only as Binance-Peg tokens on BNB Chain. Send those to the BNB Chain address, never to a native XRP or Dogecoin address.</div>
    </div></div>
  )
}
