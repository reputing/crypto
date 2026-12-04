// Slint card-purchase link service (Cloudflare Worker).
//
// Transak only loads its widget from a one-time link that a partner SERVER creates with the partner API secret. The secret cannot live in the
// wallet app (anyone can extract it from an installed app), so this tiny service holds it and hands the app a link for one purchase.
//
// Secrets (Cloudflare dashboard > the Worker > Settings > Variables and Secrets; NEVER commit or paste them anywhere else):
//   TRANSAK_API_KEY      the partner API key
//   TRANSAK_API_SECRET   the partner API secret (type: Secret)
// Variable:
//   TRANSAK_ENV          "production" or "staging" (default staging, so a mistake never spends real money)
//   REFERRER_DOMAIN      the website or app name registered with Transak (default "slint")

const COINS = {
  BTC: ['mainnet'], LTC: ['mainnet'], ETH: ['ethereum'], USDC: ['ethereum'], USDT: ['ethereum'], SOL: ['solana'], TON: ['ton']
}
const HOSTS = {
  production: { auth: 'https://api.transak.com/partners/api/v2/refresh-token', session: 'https://api-gateway.transak.com/api/v2/auth/session' },
  staging: { auth: 'https://api-stg.transak.com/partners/api/v2/refresh-token', session: 'https://api-gateway-stg.transak.com/api/v2/auth/session' }
}
/** Transak's own error text (never our secrets), so a refusal can be diagnosed instead of reading "not available". */
const snippet = t => String(t || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
const upstream = j => (j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '')) ? `: ${String(j?.error?.message || j?.message || j?.error).slice(0, 160)}` : ''
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

// The access token lasts 7 days and asking for a new one cancels the old one, so keep it and only renew when Transak says it expired.
let token = null
async function accessToken(env, h, force = false) {
  if (token && !force && token.expiresAt * 1000 > Date.now() + 60_000) return token.value
  const r = await fetch(h.auth, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'slint-card/1.0', 'x-api-key': env.TRANSAK_API_KEY, 'api-secret': env.TRANSAK_API_SECRET }, body: JSON.stringify({ apiKey: env.TRANSAK_API_KEY }) })
  const raw = await r.text(); let j = null; try { j = JSON.parse(raw) } catch { /* not JSON: a firewall or error page */ }
  if (!r.ok || !j?.data?.accessToken) throw new Error(`Transak refused the partner key or secret (${r.status}${upstream(j) || (j ? '' : ': ' + snippet(raw))})`)
  token = { value: j.data.accessToken, expiresAt: j.data.expiresAt || Math.floor(Date.now() / 1000) + 3600 }
  return token.value
}

async function createSession(env, h, params, force) {
  const t = await accessToken(env, h, force)
  return fetch(h.session, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'access-token': t }, body: JSON.stringify({ widgetParams: params }) })
}

export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!env.TRANSAK_API_KEY || !env.TRANSAK_API_SECRET) return json({ error: 'The payment service is not configured yet' }, 503)
    let b; try { b = await req.json() } catch { return json({ error: 'Bad request' }, 400) }
    const { coin, network, address, side } = b ?? {}
    if (typeof coin !== 'string' || !COINS[coin] || !COINS[coin].includes(network)) return json({ error: 'Unsupported coin' }, 400)
    if (side !== 'buy' && side !== 'sell') return json({ error: 'Bad request' }, 400)
    if (typeof address !== 'string' || address.length < 20 || address.length > 120 || /[\s&?#]/.test(address)) return json({ error: 'Invalid address' }, 400)

    const h = HOSTS[env.TRANSAK_ENV === 'production' ? 'production' : 'staging']
    const params = {
      apiKey: env.TRANSAK_API_KEY, referrerDomain: env.REFERRER_DOMAIN || 'slint',
      cryptoCurrencyCode: coin, network, walletAddress: address, disableWalletAddressForm: true,
      productsAvailed: side === 'buy' ? 'BUY' : 'SELL', themeColor: 'f5a6c8'
    }
    try {
      let r = await createSession(env, h, params, false)
      if (r.status === 401 || r.status === 403) r = await createSession(env, h, params, true) // token expired or replaced: renew once
      const j = await r.json().catch(() => null)
      const url = j?.data?.widgetUrl
      if (!r.ok || typeof url !== 'string') return json({ error: `Transak did not accept the request (${r.status}${upstream(j)})` }, 502)
      return json({ widgetUrl: url })
    } catch (e) { return json({ error: String(e?.message || '').startsWith('Transak') ? e.message : 'Transak is not available right now' }, 502) }
  }
}
