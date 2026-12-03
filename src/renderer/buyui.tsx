import { useEffect, useState } from 'react'
import { PageHead, Field, Segmented } from './components/ui'
import type { Acct } from './types'

const COINS = [['BTC', 'Bitcoin', 'bitcoin'], ['ETH', 'Ether', 'evm'], ['USDC', 'USDC (Ethereum)', 'evm'], ['USDT', 'USDT (Ethereum)', 'evm'], ['SOL', 'Solana', 'solana'], ['TON', 'Toncoin', 'ton'], ['LTC', 'Litecoin', 'litecoin']] as const

/** Buy or sell with a card or bank. Opens Transak in your browser with your address filled in; Slint never handles the payment. */
export function BuyPage({ accts, preview }: { accts: Acct[]; preview: boolean }) {
  const [on, setOn] = useState<boolean | null>(null); const [coin, setCoin] = useState<(typeof COINS)[number][0]>('BTC'); const [side, setSide] = useState<'buy' | 'sell'>('buy'); const [err, setErr] = useState('')
  useEffect(() => { if (!preview) void window.slint.onrampInfo().then(r => setOn(r.enabled)).catch(() => setOn(false)) }, [preview])
  const fam = COINS.find(c => c[0] === coin)![2]; const mine = accts.filter(a => a.family === fam && a.network === 'mainnet' && a.kind !== 'watch'); const [acct, setAcct] = useState('')
  const a = mine.find(x => x.id === acct) ?? mine[0]
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Buy and sell" sub="Pay with a card or bank transfer and receive crypto straight into your account, or cash out to your bank. The payment happens on Transak's page, not in Slint."/>
      {preview ? <div className="notice">Not available in preview mode.</div> : on === false ? <div className="notice warn">Card and bank payments are not switched on in this build yet. They need a Transak partner key, which is free to register; once it is set, this page works.</div> : <>
        <Field label="Action"><Segmented label="Action" value={side} onChange={v => setSide(v as 'buy' | 'sell')} options={[{ v: 'buy', l: 'Buy' }, { v: 'sell', l: 'Sell' }]}/></Field>
        <Field label="Coin"><select value={coin} onChange={e => { setCoin(e.target.value as typeof coin); setAcct('') }}>{COINS.map(c => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></Field>
        <Field label={side === 'buy' ? 'Receive into' : 'Sell from'}>{mine.length ? <select value={a?.id} onChange={e => setAcct(e.target.value)}>{mine.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <div className="notice warn">Add a compatible account first.</div>}</Field>
        {a && <div className="muted mono" style={{ marginBottom: 8 }}>{a.address}</div>}
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn-primary" disabled={!a || !on} onClick={() => { setErr(''); void window.slint.onrampOpen(a!.id, coin, side).catch(e => setErr((e as Error).message)) }}>{side === 'buy' ? 'Continue to Transak' : 'Continue to Transak to sell'}</button>
        <div className="notice" style={{ marginTop: 12 }}>Transak is a separate regulated company. It may ask you to verify your identity, charges its own fees (shown before you pay), and its rules apply. {side === 'sell' ? 'To sell, Transak shows you an address to send the coins to; come back here and use Send to pay it.' : 'Check that the address on Transak’s page is the one shown above.'}</div>
      </>}
    </div></div>
  )
}
