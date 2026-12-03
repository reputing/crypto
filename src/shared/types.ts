export type Env = 'mainnet' | 'testnet'
export type Family = 'bitcoin' | 'evm' | 'solana'
export type Currency = 'USD' | 'EUR' | 'GBP'

export interface AssetView {
  id: string               // chain:network:contract-or-native  (symbols are never identifiers)
  chain: Family
  chainLabel: string       // e.g. "Ethereum Sepolia"
  symbol: string
  name: string
  decimals: number
  dp: number               // display precision
  balanceBase: string | null   // bigint as string; null = unavailable (never 0)
  priceTicker: string | null
  price: number | null
  fiat: number | null
  change24hPct: number | null
  allocation: number | null
  native: boolean
  contract?: string
  color: string
  stable?: boolean
  listed: boolean
  accountIds: string[]
}
export interface ChainStatus { status: 'ok' | 'error'; error?: string }
export interface PortfolioView {
  env: Env
  currency: Currency
  assets: AssetView[]
  totalFiat: number | null     // sum of priced assets only
  complete: boolean            // false if any held asset or chain is unpriced/unavailable
  change24hPct: number | null
  fetchedAt: number | null
  priceSource: string | null
  priceAt: number | null
  chains: Record<Family, ChainStatus>
  preview?: boolean
}
export interface HistoryPoint { t: number; v: number }
export interface HistoryView { kind: 'snapshots' | 'market'; points: HistoryPoint[]; note?: string }

export type TxStatus = 'pending' | 'confirmed' | 'failed' | 'unknown' | 'replaced'
export interface ActivityItem {
  id: string
  accountId: string
  chain: Family
  env: Env
  direction: 'in' | 'out'
  symbol: string
  amountBase: string
  decimals: number
  dp: number
  fiat: number | null
  at: number
  status: TxStatus
  hash: string
  explorerUrl: string | null
  counterparty?: string
  origin: 'local' | 'chain'
}
export interface ActivityView { items: ActivityItem[]; notes: string[] }

export interface SendReview {
  id: string; expiresAt: number
  account: { id: string; name: string; address: string }
  chainLabel: string; env: Env; chainId: number
  to: string; symbol: string; contract?: string
  amountBase: string; decimals: number
  fee: { symbol: string; maxFeeBase: string; decimals: number; gas: string; maxFeePerGasGwei: string }
  remainingBase: string; remainingSymbol: string
  nonce: number
  simulation: { status: 'ok' | 'reverted' | 'unavailable'; reason?: string }
}
