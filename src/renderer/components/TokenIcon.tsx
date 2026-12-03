import type { AssetView } from '../../shared/types'

/** Recognisable BTC / ETH / SOL marks, and deliberately designed monograms for every other asset. Never remote artwork. */
export function TokenIcon({ asset, size = 42 }: { asset: Pick<AssetView, 'symbol' | 'color' | 'native' | 'chain' | 'listed'>; size?: number }) {
  const key = asset.native ? asset.chain : asset.symbol
  const common = { width: size, height: size, viewBox: '0 0 32 32', 'aria-hidden': true, focusable: false } as const
  if (key === 'bitcoin') return (
    <svg {...common}><defs><linearGradient id="gbtc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffb340"/><stop offset="1" stopColor="#f08a14"/></linearGradient></defs>
      <circle cx="16" cy="16" r="16" fill="url(#gbtc)"/>
      <path fill="#fff" d="M21.2 14.2c.3-2.1-1.3-3.2-3.5-4l.7-2.8-1.7-.4-.7 2.7-1.4-.3.7-2.7-1.7-.4-.7 2.8-3.4-.8-.5 1.8s1.3.3 1.2.3c.7.2.8.6.8 1l-.8 3.3-1.2 4.7c-.1.2-.3.6-.8.4 0 0-1.2-.3-1.2-.3l-.8 1.9 3.2.8-.7 2.8 1.7.4.7-2.8 1.4.4-.7 2.8 1.7.4.7-2.8c2.9.5 5.1.3 6-2.3.7-2.1 0-3.3-1.5-4.1 1.1-.3 1.9-1 2.1-2.5zm-3.9 5.4c-.5 2.1-4.1 1-5.2.7l.9-3.7c1.1.3 4.8.8 4.3 3zm.5-5.4c-.5 1.9-3.4.9-4.4.7l.8-3.4c1 .3 4 .7 3.6 2.7z"/></svg>)
  if (key === 'evm') return (
    <svg {...common}><circle cx="16" cy="16" r="16" fill="#eceaf2"/>
      <path d="M16 5 9.6 16.2 16 13.3Z" fill="#6b6f8c"/><path d="M16 5v8.3l6.4 2.9Z" fill="#454a6b"/><path d="M16 13.3 9.6 16.2 16 20Z" fill="#555a7c"/><path d="M16 13.3v6.7l6.4-3.8Z" fill="#383d5c"/>
      <path d="M16 21.3 9.6 17.4 16 27Z" fill="#6b6f8c"/><path d="M16 21.3v5.7l6.4-9.6Z" fill="#454a6b"/></svg>)
  if (key === 'solana') return (
    <svg {...common}><defs><linearGradient id="gsol" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#9945ff"/><stop offset="1" stopColor="#14f195"/></linearGradient></defs>
      <circle cx="16" cy="16" r="16" fill="#1c1b2a"/>
      <path fill="url(#gsol)" d="M10.4 9.6H24l-2.4 2.9H8Z M8 14.5h13.6L24 17.4H10.4Z M10.4 19.5H24l-2.4 2.9H8Z"/></svg>)
  const label = asset.symbol.length > 4 ? asset.symbol.slice(0, 3) : asset.symbol
  const fs = label.length <= 2 ? 12 : label.length === 3 ? 10 : 8.4
  return (
    <svg {...common}><circle cx="16" cy="16" r="16" fill={asset.listed ? asset.color : '#7d6c86'}/><circle cx="16" cy="16" r="13.2" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1"/>
      <text x="16" y="16" textAnchor="middle" dominantBaseline="central" fontFamily="var(--font)" fontWeight="800" fontSize={fs} fill="#fff" style={{ letterSpacing: '-.2px' }}>{asset.listed ? label : '?'}</text></svg>
  )
}
