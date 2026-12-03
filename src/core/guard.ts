import { lookalikeOf } from './alerts'

/**
 * Address-poisoning guard. The scam: an attacker sends you a dust transaction from an address whose first and last
 * characters match one you really use, hoping you copy it from your history next time. A wallet cannot tell you an
 * address is "bad", but it can tell you "this is not an address you have used, and it looks like one you have".
 *
 * `trusted` must only hold addresses the user vouched for or paid before (own accounts, address book, past sends).
 * Incoming transfers are NOT trusted: that is exactly where the poisoned address comes from.
 */
export interface GuardResult {
  /** Exact match with a trusted address (own / contact / already paid), so no extra warning is needed. */
  known: 'own' | 'contact' | 'sent' | null
  /** A trusted address this one imitates (same start and end, different middle). */
  lookalikeOf: string | null
  /** Never sent to this address before and it is not in the address book. */
  firstTime: boolean
}
export interface TrustedSets { own: string[]; contacts: string[]; sent: string[] }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function checkRecipient(to: string, t: TrustedSets): GuardResult {
  const hit = (list: string[]) => list.some(x => same(x, to))
  const known = hit(t.own) ? 'own' : hit(t.contacts) ? 'contact' : hit(t.sent) ? 'sent' : null
  const twin = known ? null : lookalikeOf(to, [...t.own, ...t.contacts, ...t.sent])
  return { known, lookalikeOf: twin, firstTime: !known }
}

export function guardWarnings(g: GuardResult): string[] {
  const w: string[] = []
  if (g.lookalikeOf) w.push(`This address looks almost the same as ${g.lookalikeOf} (same start and end) but it is a different address. That is how address-poisoning scams work. Compare every character, or pick the address from your address book instead.`)
  else if (g.firstTime) w.push('First time you send to this address. Check it character by character, or save it to your address book once you have confirmed it with the recipient.')
  return w
}
