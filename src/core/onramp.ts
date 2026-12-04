/**
 * Buy and sell with a card or bank through Transak. Slint does not touch the money: Transak's own page collects payment and
 * identity checks, then sends the coins to YOUR address (buy) or takes coins you send to a Transak address (sell).
 *
 * Transak no longer accepts a widget address built from query parameters. A widget link has to be created by the partner's SERVER with the
 * partner API secret (see server/transak-widget). The secret can never live in this app, where anyone could extract it, so the app asks
 * `ONRAMP.endpoint` (our small server function) for a one-time link and opens the link it returns, after checking it points at Transak.
 * Empty endpoint = the feature stays switched off.
 */
export const ONRAMP = { endpoint: '' as string } // the address of the deployed link service; kept out of public history on purpose
export const ONRAMP_COINS = {
  BTC: { code: 'BTC', network: 'mainnet', family: 'bitcoin' }, LTC: { code: 'LTC', network: 'mainnet', family: 'litecoin' }, ETH: { code: 'ETH', network: 'ethereum', family: 'evm' },
  USDC: { code: 'USDC', network: 'ethereum', family: 'evm' }, USDT: { code: 'USDT', network: 'ethereum', family: 'evm' }, SOL: { code: 'SOL', network: 'solana', family: 'solana' }, TON: { code: 'TON', network: 'ton', family: 'ton' }
} as const
export type OnrampCoin = keyof typeof ONRAMP_COINS
/** The only hosts a returned widget link may point at (live and test). Anything else is refused, so a wrong server answer cannot send someone to another site. */
export const ONRAMP_HOSTS = ['global.transak.com', 'global-stg.transak.com']

/** Ask our server for a one-time Transak link for this coin and address. The renderer never supplies a URL; only fixed parts reach the server. */
export async function widgetUrl(endpoint: string, coin: OnrampCoin, address: string, side: 'buy' | 'sell', doFetch: typeof fetch = fetch): Promise<string> {
  const c = ONRAMP_COINS[coin]; if (!c) throw new Error('Unknown coin')
  if (!/^https:\/\/[^\s]+$/.test(endpoint)) throw new Error('Buying with a card is not switched on yet')
  if (!address || address.length > 120 || /[\s&?#]/.test(address)) throw new Error('Invalid address')
  let r: Response
  try { r = await doFetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ coin: c.code, network: c.network, address, side }), signal: AbortSignal.timeout(15_000) }) }
  catch { throw new Error('Could not reach the payment service. Check your connection and try again.') }
  const j = await r.json().catch(() => null) as { widgetUrl?: unknown; error?: unknown } | null
  if (!r.ok || typeof j?.widgetUrl !== 'string') throw new Error(typeof j?.error === 'string' ? j.error.slice(0, 160) : 'The payment service did not return a link. Try again later.')
  let u: URL; try { u = new URL(j.widgetUrl) } catch { throw new Error('The payment service returned an invalid link') }
  if (u.protocol !== 'https:' || !ONRAMP_HOSTS.includes(u.host)) throw new Error('The payment service returned a link that is not Transak\'s. It was not opened.')
  return u.toString()
}
