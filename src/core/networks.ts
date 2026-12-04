import type { Env, Family } from '../shared/types'

/**
 * Every network Slint can read. One account (one address) can exist on many networks: all EVM networks share the
 * same address, so funds sent on the "wrong" EVM network are still yours and still visible here.
 * Each network lists several public endpoints; calls fail over between them (see providers/pool.ts).
 */
export interface NativeDef { symbol: string; name: string; decimals: number; dp: number; cc: string | null; color: string }
export interface NetDef {
  key: string; family: Family; env: Env; label: string; chainId?: number
  native: NativeDef
  rpcs: string[]                 // JSON-RPC (EVM/Solana), esplora base URLs (UTXO), toncenter v2 base (TON)
  explorer: string               // base URL; see txUrl/addressUrl
  indexer?: { kind: 'blockscout'; url: string }
  /** UTXO chains */
  utxo?: { hrp: string; pubKeyHash: number; scriptHash: number; wif: number; coin: number; minRelayFee: number }
}
const ETH: NativeDef = { symbol: 'ETH', name: 'Ethereum', decimals: 18, dp: 8, cc: 'ETH', color: '#8a92b2' }
const evm = (key: string, label: string, chainId: number, env: Env, rpcs: string[], explorer: string, native: NativeDef = ETH, indexer?: string): NetDef =>
  ({ key, family: 'evm', env, label, chainId, native, rpcs, explorer, indexer: indexer ? { kind: 'blockscout', url: indexer } : undefined })

export const NETS: NetDef[] = [
  { key: 'bitcoin', family: 'bitcoin', env: 'mainnet', label: 'Bitcoin', native: { symbol: 'BTC', name: 'Bitcoin', decimals: 8, dp: 8, cc: 'BTC', color: '#f7931a' },
    rpcs: ['https://mempool.space/api', 'https://blockstream.info/api', 'https://mempool.emzy.de/api'], explorer: 'https://mempool.space',
    utxo: { hrp: 'bc', pubKeyHash: 0x00, scriptHash: 0x05, wif: 0x80, coin: 0, minRelayFee: 1 } },
  { key: 'bitcoin-testnet', family: 'bitcoin', env: 'testnet', label: 'Bitcoin Testnet4', native: { symbol: 'BTC', name: 'Bitcoin', decimals: 8, dp: 8, cc: null, color: '#f7931a' },
    rpcs: ['https://mempool.space/testnet4/api'], explorer: 'https://mempool.space/testnet4',
    utxo: { hrp: 'tb', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef, coin: 1, minRelayFee: 1 } },
  { key: 'litecoin', family: 'litecoin', env: 'mainnet', label: 'Litecoin', native: { symbol: 'LTC', name: 'Litecoin', decimals: 8, dp: 8, cc: 'LTC', color: '#345d9d' },
    rpcs: ['https://litecoinspace.org/api'], explorer: 'https://litecoinspace.org',
    utxo: { hrp: 'ltc', pubKeyHash: 0x30, scriptHash: 0x32, wif: 0xb0, coin: 2, minRelayFee: 1 } },
  { key: 'litecoin-testnet', family: 'litecoin', env: 'testnet', label: 'Litecoin Testnet', native: { symbol: 'LTC', name: 'Litecoin', decimals: 8, dp: 8, cc: null, color: '#345d9d' },
    rpcs: ['https://litecoinspace.org/testnet/api'], explorer: 'https://litecoinspace.org/testnet',
    utxo: { hrp: 'tltc', pubKeyHash: 0x6f, scriptHash: 0x3a, wif: 0xef, coin: 1, minRelayFee: 1 } },

  evm('ethereum', 'Ethereum', 1, 'mainnet', ['https://ethereum-rpc.publicnode.com', 'https://cloudflare-eth.com', 'https://1rpc.io/eth', 'https://rpc.mevblocker.io'], 'https://etherscan.io', ETH, 'https://eth.blockscout.com'),
  evm('base', 'Base', 8453, 'mainnet', ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'], 'https://basescan.org', ETH),
  evm('optimism', 'Optimism', 10, 'mainnet', ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'], 'https://optimistic.etherscan.io', ETH),
  evm('arbitrum', 'Arbitrum One', 42161, 'mainnet', ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'], 'https://arbiscan.io', ETH),
  evm('polygon', 'Polygon', 137, 'mainnet', ['https://polygon-bor-rpc.publicnode.com'], 'https://polygonscan.com', { symbol: 'POL', name: 'POL', decimals: 18, dp: 6, cc: 'POL', color: '#8247e5' }),
  evm('bsc', 'BNB Chain', 56, 'mainnet', ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org'], 'https://bscscan.com', { symbol: 'BNB', name: 'BNB', decimals: 18, dp: 6, cc: 'BNB', color: '#f3ba2f' }),
  evm('avalanche', 'Avalanche C-Chain', 43114, 'mainnet', ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'], 'https://snowtrace.io', { symbol: 'AVAX', name: 'Avalanche', decimals: 18, dp: 6, cc: 'AVAX', color: '#e84142' }),
  evm('sepolia', 'Ethereum Sepolia', 11155111, 'testnet', ['https://ethereum-sepolia-rpc.publicnode.com', 'https://1rpc.io/sepolia'], 'https://sepolia.etherscan.io', { ...ETH, cc: null }, 'https://eth-sepolia.blockscout.com'),
  evm('base-sepolia', 'Base Sepolia', 84532, 'testnet', ['https://base-sepolia-rpc.publicnode.com', 'https://sepolia.base.org'], 'https://sepolia.basescan.org', { ...ETH, cc: null }, 'https://base-sepolia.blockscout.com'),

  { key: 'solana', family: 'solana', env: 'mainnet', label: 'Solana', native: { symbol: 'SOL', name: 'Solana', decimals: 9, dp: 8, cc: 'SOL', color: '#9945ff' },
    rpcs: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'], explorer: 'https://explorer.solana.com' },
  { key: 'solana-devnet', family: 'solana', env: 'testnet', label: 'Solana Devnet', native: { symbol: 'SOL', name: 'Solana', decimals: 9, dp: 8, cc: null, color: '#9945ff' },
    rpcs: ['https://api.devnet.solana.com'], explorer: 'https://explorer.solana.com' },

  { key: 'ton', family: 'ton', env: 'mainnet', label: 'TON', native: { symbol: 'TON', name: 'Toncoin', decimals: 9, dp: 8, cc: 'TON', color: '#0098ea' },
    rpcs: ['https://toncenter.com/api'], explorer: 'https://tonviewer.com' },
  { key: 'ton-testnet', family: 'ton', env: 'testnet', label: 'TON Testnet', native: { symbol: 'TON', name: 'Toncoin', decimals: 9, dp: 8, cc: null, color: '#0098ea' },
    rpcs: ['https://testnet.toncenter.com/api'], explorer: 'https://testnet.tonviewer.com' }
]
export const NET_BY_KEY: Record<string, NetDef> = Object.fromEntries(NETS.map(n => [n.key, n]))
export const netsFor = (family: Family, env: Env) => NETS.filter(n => n.family === family && n.env === env)
export const netByChainId = (id: number | bigint) => NETS.find(n => n.chainId !== undefined && BigInt(n.chainId) === BigInt(id))

export function txUrl(n: NetDef, hash: string): string {
  if (n.family === 'solana') return `${n.explorer}/tx/${hash}${n.env === 'testnet' ? '?cluster=devnet' : ''}`
  // Tonviewer's page is /transaction/<hash> (it takes the message hash Slint holds); /tx/ is a 404 there, which is the "Internal server error" people saw.
  if (n.family === 'ton') return `${n.explorer}/transaction/${hash}`
  return `${n.explorer}/tx/${hash}`
}
export const addressUrl = (n: NetDef, a: string) => (n.family === 'solana' ? `${n.explorer}/address/${a}${n.env === 'testnet' ? '?cluster=devnet' : ''}` : `${n.explorer}/address/${a}`)
