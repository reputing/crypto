import { useEffect, useState } from 'react'
import { Gift, Smartphone, Wifi, Store } from 'lucide-react'
import { PageHead } from './components/ui'

const SECTIONS = [
  { id: 'gift-cards', title: 'Gift cards', Ic: Gift, text: 'Amazon, Steam, Uber, Netflix and thousands more, delivered as a code in minutes.' },
  { id: 'esims', title: 'eSIM data', Ic: Wifi, text: 'Data plans for travel in 170+ countries, no roaming bill, no SIM swap.' },
  { id: 'refill', title: 'Phone top-ups', Ic: Smartphone, text: 'Top up prepaid mobiles and data for yourself or anyone, almost anywhere.' },
  { id: 'home', title: 'Everything else', Ic: Store, text: 'Browse the whole shop, including bills and streaming.' }
] as const

/**
 * Shop: spend crypto on everyday things through Bitrefill. Slint's own window never loads remote pages (a security rule),
 * so Bitrefill opens in a small separate window that is locked to bitrefill.com and cannot reach the wallet. At checkout Bitrefill shows a crypto address and amount:
 * come back here, press Send, and pay it from your wallet like any other transfer, reviewed and confirmed as usual.
 */
export function ShopPage({ preview }: { preview: boolean }) {
  const [info, setInfo] = useState<{ countries: Record<string, string>; earns: boolean } | null>(null); const [country, setCountry] = useState(() => localStorage.getItem('slint.shop.country') ?? 'gb'); const [err, setErr] = useState('')
  useEffect(() => { if (!preview) void window.slint.shopInfo().then(setInfo).catch(e => setErr((e as Error).message)) }, [preview])
  const open = (id: string) => { setErr(''); localStorage.setItem('slint.shop.country', country); void window.slint.shopOpen(id, country).catch(e => setErr((e as Error).message)) }
  return (
    <div className="page"><div className="page-in panel">
      <PageHead title="Shop" sub="Spend your crypto on gift cards, eSIMs and phone top-ups through Bitrefill."/>
      {preview ? <div className="notice">The shop is not available in preview mode.</div> : <>
        <label className="row" style={{ gap: 10, marginBottom: 12 }}>Country site
          <select value={country} onChange={e => setCountry(e.target.value)} aria-label="Country site">{Object.entries(info?.countries ?? { gb: 'United Kingdom' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div className="cust-grid">
          {SECTIONS.map(s => (
            <div className="cust-card" key={s.id}><h3><s.Ic size={18} style={{ verticalAlign: '-3px', marginRight: 6 }}/>{s.title}</h3><p className="muted" style={{ marginTop: 0 }}>{s.text}</p>
              <button className="btn-primary" onClick={() => open(s.id)}>Open Bitrefill</button></div>
          ))}
        </div>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="sec">How paying works</div>
        <ol className="muted" style={{ marginTop: 0 }}>
          <li>Pick what you want on Bitrefill and choose crypto at checkout (Bitcoin, Ethereum, USDC, USDT, Litecoin, Solana, TON and others).</li>
          <li>Bitrefill shows an address and an exact amount. Copy them.</li>
          <li>Come back to Slint, press Send, paste the address and amount, check the review, confirm. Slint never sees your Bitrefill account.</li>
        </ol>
        <div className="notice">{info?.earns ? 'Disclosure: these links carry Slint’s referral code, so Bitrefill pays Slint a commission. You pay the same price as on bitrefill.com.' : 'These are plain Bitrefill links. Slint earns nothing from them yet.'} Bitrefill is a separate company: its prices, availability and refund rules apply, and gift cards are usually not refundable.</div>
      </>}
    </div></div>
  )
}
