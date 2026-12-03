/**
 * Buy and sell with a card or bank through Transak. Slint does not touch the money: Transak's own page collects payment and
 * identity checks, then sends the coins to YOUR address (buy) or takes coins you send to a Transak address (sell).
 * The renderer only names an account and a coin; this builds the address from fixed parts in the privileged process.
 * Needs a Transak partner key (free to register at transak.com); with no key the feature stays switched off.
 */
export const ONRAMP = { transakKey: '' as string }
export const ONRAMP_COINS = {
  BTC: { code: 'BTC', network: 'mainnet', family: 'bitcoin' }, LTC: { code: 'LTC', network: 'mainnet', family: 'litecoin' }, ETH: { code: 'ETH', network: 'ethereum', family: 'evm' },
  USDC: { code: 'USDC', network: 'ethereum', family: 'evm' }, USDT: { code: 'USDT', network: 'ethereum', family: 'evm' }, SOL: { code: 'SOL', network: 'solana', family: 'solana' }, TON: { code: 'TON', network: 'ton', family: 'ton' }
} as const
export type OnrampCoin = keyof typeof ONRAMP_COINS
export const ONRAMP_HOST = 'global.transak.com'

export function transakUrl(key: string, coin: OnrampCoin, address: string, side: 'buy' | 'sell'): string {
  const c = ONRAMP_COINS[coin]; if (!c) throw new Error('Unknown coin')
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw new Error('Buying with a card is not switched on yet')
  if (!address || address.length > 120 || /[\s&?#]/.test(address)) throw new Error('Invalid address')
  const u = new URL(`https://${ONRAMP_HOST}/`)
  u.searchParams.set('apiKey', key); u.searchParams.set('cryptoCurrencyCode', c.code); u.searchParams.set('network', c.network); u.searchParams.set('walletAddress', address)
  u.searchParams.set('disableWalletAddressForm', 'true'); u.searchParams.set('productsAvailed', side === 'buy' ? 'BUY' : 'SELL'); u.searchParams.set('themeColor', 'f5a6c8')
  return u.toString()
}
