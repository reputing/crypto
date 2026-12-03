import type { Env, Family } from '../shared/types'
export interface Acct { id: string; name: string; family: Family; network: Env; kind: 'hd' | 'watch' | 'imported'; index: number; address: string; path?: string; variant?: 'v4r2' | 'v5r1'; walletId?: string }
export const FAMILY_LABEL: Record<Family, string> = { bitcoin: 'Bitcoin', litecoin: 'Litecoin', evm: 'Ethereum networks', solana: 'Solana', ton: 'TON' }
export const netLabel = (a: { family: Family; network: Env }) =>
  a.network === 'mainnet' ? FAMILY_LABEL[a.family] : a.family === 'bitcoin' ? 'Bitcoin Testnet4' : a.family === 'evm' ? 'Ethereum Sepolia' : a.family === 'litecoin' ? 'Litecoin Testnet' : a.family === 'ton' ? 'TON Testnet' : 'Solana Devnet'
