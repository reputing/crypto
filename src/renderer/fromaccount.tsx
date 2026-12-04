import { useEffect, useState } from 'react'
import { fmtUnits } from '../shared/format'
import { Field } from './components/ui'
import type { Acct } from './types'

/**
 * Which of your accounts a swap sells from. Several accounts can exist for one chain (for example two TON wallets), and only one may hold
 * the coins, so the account holding the most of the asset is chosen by default and you can change it. Picking "the first account" used to
 * send people to an empty one.
 */
export function useFromAccount(accts: Acct[], family: string, assetId: string | undefined, preview: boolean) {
  const [bals, setBals] = useState<{ accountId: string; balanceBase: string | null }[]>([]); const [pickId, setPickId] = useState('')
  const cands = accts.filter(a => a.family === family && a.network === 'mainnet' && a.kind !== 'watch')
  useEffect(() => {
    setBals([]); if (preview || !assetId) return
    let dead = false; void window.slint.accountBalances(assetId).then(b => { if (!dead) setBals(b) }).catch(() => {})
    return () => { dead = true }
  }, [assetId, preview])
  const bal = (id: string) => BigInt(bals.find(b => b.accountId === id)?.balanceBase ?? '0')
  const best = [...cands].sort((a, b) => (bal(b.id) > bal(a.id) ? 1 : bal(b.id) < bal(a.id) ? -1 : 0))[0]
  const acct = cands.find(a => a.id === pickId) ?? best
  return { acct, cands, bal, setPickId }
}

export function FromAccountField({ h, decimals, symbol }: { h: ReturnType<typeof useFromAccount>; decimals: number; symbol: string }) {
  if (h.cands.length < 2) return null
  return (
    <Field label="From account" hint="The account that pays. Only the one that holds the coins can sell them.">
      <select value={h.acct?.id ?? ''} onChange={e => h.setPickId(e.target.value)}>
        {h.cands.map(a => <option key={a.id} value={a.id}>{a.name} · {fmtUnits(h.bal(a.id).toString(), decimals, Math.min(decimals, 6))} {symbol}</option>)}
      </select>
    </Field>
  )
}
