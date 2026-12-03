import { getJson } from './pool'

/**
 * Public address-security flags (GoPlus). Only the sender's public address is sent; this is best effort:
 * many bad addresses are simply not listed, so "no flags" never means "safe".
 */
const BAD = ['cybercrime', 'money_laundering', 'financial_crime', 'darkweb_transactions', 'phishing_activities', 'fake_kyc', 'blacklist_doubt', 'stealing_attack', 'blackmail_activities', 'sanctioned', 'malicious_mining_activities', 'mixer', 'honeypot_related_address']
export async function evmAddressFlags(chainId: number, address: string): Promise<string[]> {
  const j = await getJson(`https://api.gopluslabs.io/api/v1/address_security/${address}?chain_id=${chainId}`, AbortSignal.timeout(10_000))
  const r = j?.result ?? {}
  return BAD.filter(k => r[k] === '1')
}
