/**
 * Curated token registry. Assets are identified by chain + network + contract/mint, never by symbol.
 * Addresses and decimals are verified against live chains by `npm run verify:tokens`.
 * `cc` is the ticker used for market-price lookup; `dp` is the display precision (truncated, never rounded up).
 */
export interface TokenDef {
  chain: 'evm' | 'solana'; network: 'mainnet' | 'testnet'; address: string
  symbol: string; name: string; decimals: number; cc?: string; dp: number; color: string; stable?: boolean
  program?: 'token' | 'token-2022'
}
type E = Omit<TokenDef, 'chain' | 'network'>
const evm = (network: 'mainnet' | 'testnet', rows: E[]): TokenDef[] => rows.map(r => ({ chain: 'evm', network, ...r }))
const sol = (network: 'mainnet' | 'testnet', rows: E[]): TokenDef[] => rows.map(r => ({ chain: 'solana', network, ...r }))

export const EVM_TOKENS: TokenDef[] = [
  ...evm('mainnet', [
    { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', name: 'USD Coin', decimals: 6, cc: 'USDC', dp: 2, color: '#2775ca', stable: true },
    { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', name: 'Tether USD', decimals: 6, cc: 'USDT', dp: 2, color: '#26a17b', stable: true },
    { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', name: 'Dai', decimals: 18, cc: 'DAI', dp: 2, color: '#f5ac37', stable: true },
    { address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, cc: 'PYUSD', dp: 2, color: '#0070e0', stable: true },
    { address: '0x853d955aCEf822Db058eb8505911ED77F175b99e', symbol: 'FRAX', name: 'Frax', decimals: 18, cc: 'FRAX', dp: 2, color: '#6d6d6d', stable: true },
    { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, cc: 'ETH', dp: 6, color: '#8a92b2' },
    { address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, cc: 'BTC', dp: 8, color: '#f7931a' },
    { address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', decimals: 8, cc: 'BTC', dp: 8, color: '#2c5ff6' },
    { address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', symbol: 'stETH', name: 'Lido Staked Ether', decimals: 18, cc: 'ETH', dp: 6, color: '#00a3ff' },
    { address: '0xae78736Cd615f374D3085123A210448E74Fc6393', symbol: 'rETH', name: 'Rocket Pool ETH', decimals: 18, cc: 'ETH', dp: 6, color: '#ff8a65' },
    { address: '0x514910771AF9Ca656af840dff83E8264EcF986CA', symbol: 'LINK', name: 'Chainlink', decimals: 18, cc: 'LINK', dp: 4, color: '#2a5ada' },
    { address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', symbol: 'UNI', name: 'Uniswap', decimals: 18, cc: 'UNI', dp: 4, color: '#ff007a' },
    { address: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9', symbol: 'AAVE', name: 'Aave', decimals: 18, cc: 'AAVE', dp: 4, color: '#b6509e' },
    { address: '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2', symbol: 'MKR', name: 'Maker', decimals: 18, cc: 'MKR', dp: 4, color: '#1aab9b' },
    { address: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32', symbol: 'LDO', name: 'Lido DAO', decimals: 18, cc: 'LDO', dp: 4, color: '#f69988' },
    { address: '0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72', symbol: 'ENS', name: 'Ethereum Name Service', decimals: 18, cc: 'ENS', dp: 4, color: '#5298ff' },
    { address: '0xD533a949740bb3306d119CC777fa900bA034cd52', symbol: 'CRV', name: 'Curve DAO', decimals: 18, cc: 'CRV', dp: 4, color: '#c8453a' },
    { address: '0xc944E90C64B2c07662A292be6244BDf05Cda44a7', symbol: 'GRT', name: 'The Graph', decimals: 18, cc: 'GRT', dp: 4, color: '#6747ed' },
    { address: '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE', symbol: 'SHIB', name: 'Shiba Inu', decimals: 18, cc: 'SHIB', dp: 0, color: '#e42d22' },
    { address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933', symbol: 'PEPE', name: 'Pepe', decimals: 18, cc: 'PEPE', dp: 0, color: '#3e8b3a' }
  ]),
  ...evm('testnet', [
    { address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', symbol: 'USDC', name: 'USD Coin (Sepolia)', decimals: 6, dp: 2, color: '#2775ca', stable: true },
    { address: '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4', symbol: 'EURC', name: 'Euro Coin (Sepolia)', decimals: 6, dp: 2, color: '#3d6ee0', stable: true },
    { address: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14', symbol: 'WETH', name: 'Wrapped Ether (Sepolia)', decimals: 18, dp: 6, color: '#8a92b2' },
    { address: '0x779877A7B0D9E8603169DdbD7836e478b4624789', symbol: 'LINK', name: 'Chainlink (Sepolia)', decimals: 18, dp: 4, color: '#2a5ada' }
  ])
]

export const SOL_TOKENS: TokenDef[] = [
  ...sol('mainnet', [
    { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', decimals: 6, cc: 'USDC', dp: 2, color: '#2775ca', stable: true },
    { address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', symbol: 'USDT', name: 'Tether USD', decimals: 6, cc: 'USDT', dp: 2, color: '#26a17b', stable: true },
    { address: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, cc: 'PYUSD', dp: 2, color: '#0070e0', stable: true, program: 'token-2022' },
    { address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', decimals: 6, cc: 'JUP', dp: 4, color: '#2dc6a2' },
    { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', decimals: 5, cc: 'BONK', dp: 0, color: '#f5a524' },
    { address: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito', decimals: 9, cc: 'JTO', dp: 4, color: '#1db98a' },
    { address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', decimals: 6, cc: 'RAY', dp: 4, color: '#5b6ff0' },
    { address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat', decimals: 6, cc: 'WIF', dp: 4, color: '#b98a5c' },
    { address: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', symbol: 'mSOL', name: 'Marinade Staked SOL', decimals: 9, cc: 'SOL', dp: 6, color: '#2a9d8f' },
    { address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', symbol: 'JitoSOL', name: 'Jito Staked SOL', decimals: 9, cc: 'SOL', dp: 6, color: '#33c1a1' }
  ]),
  ...sol('testnet', [
    { address: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', symbol: 'USDC', name: 'USD Coin (Devnet)', decimals: 6, dp: 2, color: '#2775ca', stable: true }
  ])
]
export const ALL_TOKENS: TokenDef[] = [...EVM_TOKENS, ...SOL_TOKENS]
