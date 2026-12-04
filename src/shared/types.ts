export type Env = 'mainnet' | 'testnet'
export type Family = 'bitcoin' | 'litecoin' | 'evm' | 'solana' | 'ton'
export type Currency = 'USD' | 'EUR' | 'GBP'

export interface AssetView {
  id: string               // network:env:contract-or-native  (symbols are never identifiers)
  chain: Family
  network: string          // network key, e.g. 'base', 'ton'
  chainLabel: string       // e.g. "Base"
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
  listed: boolean          // verified by Slint's registry (false = "unverified": from a public list or discovered on-chain)
  source: 'native' | 'registry' | 'tokenlist' | 'custom' | 'discovered'
  group?: string           // verified assets with the same group (e.g. USDC on several networks) are shown as one row
  accountIds: string[]
  stale?: boolean          // last known value kept because the live read failed
  asOf?: number            // when the value was last read successfully
}
export interface NetStatus { status: 'ok' | 'stale' | 'error'; error?: string; asOf?: number; label: string }
export interface PortfolioView {
  env: Env
  currency: Currency
  assets: AssetView[]
  totalFiat: number | null     // sum of priced assets only
  complete: boolean            // false if any held asset or network is unpriced, unavailable or stale
  change24hPct: number | null
  fetchedAt: number | null
  priceSource: string | null
  priceAt: number | null
  nets: Record<string, NetStatus>
  offline?: boolean            // true when no network could be reached at all
  fromCache?: boolean          // true when this view came from disk (instant start) and is being refreshed
  preview?: boolean
}
export interface HistoryPoint { t: number; v: number }
export interface HistoryView { kind: 'snapshots' | 'market' | 'chain'; points: HistoryPoint[]; note?: string }

export type TxStatus = 'pending' | 'confirmed' | 'failed' | 'unknown' | 'replaced'
export interface ActivityItem {
  id: string
  accountId: string
  chain: Family
  network?: string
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
  note?: string
}
export interface ActivityView { items: ActivityItem[]; notes: string[] }

export interface FeeLine { label: string; amountBase: string; decimals: number; symbol: string; note?: string }
export interface SendReview {
  id: string; expiresAt: number
  family: Family; network: string; networkLabel: string; env: Env
  account: { id: string; name: string; address: string }
  to: string; symbol: string; contract?: string
  amountBase: string; decimals: number
  fees: FeeLine[]
  remaining?: { amountBase: string; decimals: number; symbol: string }
  lines: { label: string; value: string; mono?: boolean }[]     // chain-specific details (nonce, inputs, change, ...)
  warnings: string[]
  simulation: { status: 'ok' | 'reverted' | 'unavailable' | 'none'; reason?: string }
  chainId?: number; nonce?: number
  /** Address-poisoning guard: set when the recipient imitates an address you trust. The dialog makes the user acknowledge it. */
  guard?: { lookalikeOf: string | null; firstTime: boolean; known: 'own' | 'contact' | 'sent' | null }
  /** Set when the send is above the spending limit and has been released after its waiting period. */
  released?: boolean
  /** Slint's send fee, if one applies: sent as a separate transfer of the same asset after this one confirms. */
  slintFee?: { bps: number; amountBase: string; to: string }
}

// ---- sub-wallets: a main account with smaller accounts that each keep a target balance of one asset
export interface SubPlan { id: string; name: string; mainId: string; assetId: string; children: { accountId: string; target: string }[] }
export interface SubLine { accountId: string; name: string; address: string; balanceBase: string | null; targetBase: string; deltaBase: string; action: 'topup' | 'ok' | 'over' | 'unknown' }
export interface SubView { plan: SubPlan; symbol: string; decimals: number; main: { name: string; address: string; balanceBase: string | null }; lines: SubLine[]; networkLabel: string }
export interface SubResult { accountId: string; name: string; ok: boolean; hash?: string; explorerUrl?: string; error?: string; skipped?: string }

// ---- security (spending limits, time delay)
export interface SecuritySettings { sendLimit: { enabled: boolean; usd: number; delayMinutes: number } }
export const DEFAULT_SECURITY: SecuritySettings = { sendLimit: { enabled: false, usd: 1000, delayMinutes: 30 } }
export interface HeldSend {
  id: string; createdAt: number; releaseAt: number; expiresAt: number
  accountId: string; assetId: string; to: string; amount: string; speed?: 'slow' | 'normal' | 'fast'; memo?: string
  /** What the user asked for, as text, so the list reads well after a restart. */
  label: string; usd: number | null
}

// ---- swap
export interface SwapStepView { key: 'approve' | 'swap' | 'fee'; label: string; state: 'todo' | 'active' | 'done' | 'failed' | 'skipped'; hash?: string; explorerUrl?: string; error?: string }
export interface SwapReview {
  id: string; expiresAt: number
  network: string; networkLabel: string; chainId: number
  account: { id: string; name: string; address: string }
  sell: { symbol: string; decimals: number; contract?: string; amountBase: string }       // total the user gives up (swap + fee)
  swapAmountBase: string                                                                    // the part that is actually swapped
  buy: { symbol: string; decimals: number; contract?: string; expectedBase: string; minBase: string; verified: boolean }
  fee: { bps: number; amountBase: string; to: string } | null                               // Slint service fee, taken from the sell asset
  slippageBps: number
  spender: string; needsApproval: boolean
  gas: { amountBase: string; symbol: string; note: string }
  steps: SwapStepView[]
  warnings: string[]
}
export interface SwapStatus { id: string; steps: SwapStepView[]; finished: boolean; ok: boolean }
export interface SwapToken { address: string; symbol: string; name: string; decimals: number; native: boolean; verified: boolean }

// ---- Cross-chain swaps (NEAR Intents) ----
export interface BridgeAsset { id: string; net: string; networkLabel: string; symbol: string; name: string; decimals: number; native: boolean }
export interface BridgeReview {
  id: string; expiresAt: number
  account: { id: string; name: string; address: string }
  sell: { symbol: string; decimals: number; amountBase: string; networkLabel: string }
  buy: { symbol: string; decimals: number; expectedBase: string; minBase: string; networkLabel: string }
  recipient: string; recipientIsOwn: boolean; depositAddress: string
  timeEstimateSec: number | null; slippageBps: number; fee: { bps: number; amountBase: string; to: string } | null
  usdIn: number | null; usdOut: number | null; warnings: string[]
}
export interface BridgeStatus {
  id: string; send: 'todo' | 'active' | 'done' | 'failed'; sendHash?: string; sendUrl?: string; error?: string
  provider: 'WAITING' | 'PENDING_DEPOSIT' | 'KNOWN_DEPOSIT_TX' | 'PROCESSING' | 'SUCCESS' | 'REFUNDED' | 'FAILED' | 'INCOMPLETE_DEPOSIT' | 'UNKNOWN'
  outHash?: string; outUrl?: string; finished: boolean; ok: boolean
}
