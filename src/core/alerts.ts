/**
 * Suspicious-activity rules for money arriving in YOUR wallets. Pure and testable.
 * Everything here is informational: nothing is blocked. A flag means "look at this", not "this is a crime".
 */
export type Severity = 'info' | 'warning' | 'critical'
export type FlagKind = 'large' | 'first-sender' | 'dust' | 'lookalike' | 'scam-token' | 'unverified-token' | 'flagged-sender'
export interface Flag { kind: FlagKind; severity: Severity; text: string }
export interface AlertSettings { enabled: boolean; largeUsd: number }
export const DEFAULT_ALERT_SETTINGS: AlertSettings = { enabled: true, largeUsd: 10_000 }

export interface AssessInput {
  fiat: number | null                 // value of the deposit in USD (null = unpriced)
  portfolioBefore: number | null      // USD value of the wallet before the deposit
  sender: string | null               // counterparty address if known
  knownAddresses: string[]            // your accounts, address book and previous counterparties
  unverifiedToken: boolean
  tokenRisk?: 'low' | 'medium' | 'high' | 'unknown'
  senderFlags?: string[]              // names of flags from a public address-security database
  largeUsd: number
  first: boolean                      // first time this sender is seen
}

/** Same first and last characters but not the same address: the classic address-poisoning trick. */
export function lookalikeOf(sender: string, known: string[]): string | null {
  const s = sender.trim(); if (s.length < 20) return null
  const head = (x: string) => x.slice(0, x.startsWith('0x') ? 6 : 4).toLowerCase(), tail = (x: string) => x.slice(-4).toLowerCase()
  for (const k of known) {
    if (!k || k.toLowerCase() === s.toLowerCase()) continue
    if (head(k) === head(s) && tail(k) === tail(s)) return k
  }
  return null
}

export function assess(i: AssessInput): Flag[] {
  const f: Flag[] = []
  const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
  if (i.fiat !== null && i.fiat >= i.largeUsd) f.push({ kind: 'large', severity: 'critical', text: `Unusually large deposit (about ${usd(i.fiat)}). Check who sent it before you do anything with it.` })
  else if (i.fiat !== null && i.portfolioBefore !== null && i.fiat >= 500 && i.fiat > i.portfolioBefore * 0.5) f.push({ kind: 'large', severity: 'warning', text: `This deposit (about ${usd(i.fiat)}) is more than half of what the wallet held before.` })
  if (i.sender) {
    const twin = lookalikeOf(i.sender, i.knownAddresses)
    if (twin) f.push({ kind: 'lookalike', severity: 'critical', text: `The sender's address looks almost the same as ${twin} (same start and end). That is how address-poisoning scams work: never copy an address from your history. Use your address book.` })
    if (i.first) f.push({ kind: 'first-sender', severity: 'info', text: 'First time this address has sent you anything.' })
    if (i.first && i.fiat !== null && i.fiat < 1) f.push({ kind: 'dust', severity: 'warning', text: 'A tiny deposit from a new address is often a probe or the first step of an address-poisoning scam.' })
  }
  if (i.unverifiedToken) {
    if (i.tokenRisk === 'high') f.push({ kind: 'scam-token', severity: 'critical', text: 'This token is rated HIGH risk by public security data. Do not approve, swap or interact with it.' })
    else f.push({ kind: 'unverified-token', severity: 'warning', text: 'This is an unverified token. Airdropped tokens are a common scam; its value may be fake.' })
  }
  if (i.senderFlags?.length) f.push({ kind: 'flagged-sender', severity: 'critical', text: `The sender is flagged in a public security database: ${i.senderFlags.join(', ').replace(/_/g, ' ')}.` })
  return f
}
export const worst = (f: Flag[]): Severity => (f.some(x => x.severity === 'critical') ? 'critical' : f.some(x => x.severity === 'warning') ? 'warning' : 'info')
