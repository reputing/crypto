import type { Env, Family } from '../shared/types'
export interface Acct { id: string; name: string; family: Family; network: Env; kind: 'hd' | 'watch'; index: number; address: string; path?: string }
export const FAMILY_LABEL: Record<Family, string> = { bitcoin: 'Bitcoin', evm: 'Ethereum', solana: 'Solana' }
export const netLabel = (a: { family: Family; network: Env }) =>
  a.network === 'mainnet' ? FAMILY_LABEL[a.family] : a.family === 'bitcoin' ? 'Bitcoin Testnet4' : a.family === 'evm' ? 'Ethereum Sepolia' : 'Solana Devnet'
