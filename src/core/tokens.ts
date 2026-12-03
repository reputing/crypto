import { NETS, NET_BY_KEY } from './networks'
import evmList from './tokenlists/evm.json'
import solList from './tokenlists/solana.json'

/**
 * Token registry. Assets are identified by network + contract/mint, never by symbol.
 *  - VERIFIED: curated here; address and decimals are checked against live chains by `npm run verify:tokens`.
 *  - UNVERIFIED: bundled snapshots of public lists (Uniswap, Jupiter). Shown separately, never counted in your total.
 * `dp` is the display precision (truncated, never rounded up).
 */
export interface TokenDef {
  net: string; address: string; symbol: string; name: string; decimals: number
  cc?: string; dp: number; color: string; stable?: boolean; program?: 'token' | 'token-2022'
  group?: string; verified: boolean
}
type Row = Omit<TokenDef, 'net' | 'verified' | 'group'> & { group?: string }
const mk = (net: string, rows: Row[]): TokenDef[] => rows.map(r => ({ net, verified: true, group: r.group ?? r.symbol, ...r }))
const USDC = (address: string, decimals = 6): Row => ({ address, symbol: 'USDC', name: 'USD Coin', decimals, cc: 'USDC', dp: 2, color: '#2775ca', stable: true })
const USDT = (address: string, decimals = 6): Row => ({ address, symbol: 'USDT', name: 'Tether USD', decimals, cc: 'USDT', dp: 2, color: '#26a17b', stable: true })
const DAI = (address: string): Row => ({ address, symbol: 'DAI', name: 'Dai', decimals: 18, cc: 'DAI', dp: 2, color: '#f5ac37', stable: true })
const WETH = (address: string): Row => ({ address, symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, cc: 'ETH', dp: 6, color: '#8a92b2' })


/** Compact row for the default asset catalogue: [address, symbol, name, decimals, colour, display precision]. */
type Def = [string, string, string, number, string, number?]
const rows = (defs: Def[]): Row[] => defs.map(([address, symbol, name, decimals, color, dp]) => ({ address, symbol, name, decimals, cc: symbol, dp: dp ?? Math.min(decimals, 4), color }))
/** More verified Ethereum tokens so the default asset list is broad. Every address and decimals value is checked on chain by `npm run verify:tokens`. */
const ETH_MORE = rows([
  ['0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6', 'POL', 'POL (Polygon, on Ethereum)', 18, '#8247e5'],
  ['0xC011a73ee8576Fb46F5E1c5751cA3B9Fe0af2a6F', 'SNX', 'Synthetix', 18, '#00d1ff'],
  ['0xc00e94Cb662C3520282E6f5717214004A7f26888', 'COMP', 'Compound', 18, '#00d395'],
  ['0x6B3595068778DD592e39A122f4f5a5cF09C90fE2', 'SUSHI', 'SushiSwap', 18, '#fa52a0'],
  ['0x111111111117dC0aa78b770fA6A738034120C302', '1INCH', '1inch', 18, '#1b314f'],
  ['0xba100000625a3754423978a60c9317c58a424e3D', 'BAL', 'Balancer', 18, '#1e1e1e'],
  ['0x0bc529c00C6401aEF6D220BE8C6Ea1667F6Ad93e', 'YFI', 'yearn.finance', 18, '#006ae3'],
  ['0x0D8775F648430679A709E98d2b0Cb6250d2887EF', 'BAT', 'Basic Attention Token', 18, '#ff5000'],
  ['0xE41d2489571d322189246DaFA5ebDe1F4699F498', 'ZRX', '0x Protocol', 18, '#302c2c'],
  ['0xBBbbCA6A901c926F240b89EacB641d8Aec7AEafD', 'LRC', 'Loopring', 18, '#2ab6f6'],
  ['0x6De037ef9aD2725EB40118Bb1702EBb27e4Aeb24', 'RENDER', 'Render', 18, '#cf1011'],
  ['0xF57e7e7C23978C3cAEC3C3548E3D615c346e79fF', 'IMX', 'Immutable', 18, '#17b5cb'],
  ['0x3845badAde8e6dFF049820680d1F14bD3903a5d0', 'SAND', 'The Sandbox', 18, '#04adef'],
  ['0x0F5D2fB29fb7d3CFeE444a200298f468908cC942', 'MANA', 'Decentraland', 18, '#ff2d55'],
  ['0xBB0E17EF65F82Ab018d8EDd776e8DD940327B28b', 'AXS', 'Axie Infinity', 18, '#0055d5'],
  ['0x4d224452801ACEd8B2F0aebE155379bb5D594381', 'APE', 'ApeCoin', 18, '#0054f9'],
  ['0xd1d2Eb1B1e90B638588728b4130137D262C87cae', 'GALA', 'Gala', 8, '#1a1a1a'],
  ['0x3506424F91fD33084466F402d5D97f05F8e3b4AF', 'CHZ', 'Chiliz', 18, '#cd0124'],
  ['0xF629cBd94d3791C9250152BD8dfBDF380E2a3B9c', 'ENJ', 'Enjin Coin', 18, '#624dbf'],
  ['0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3', 'ONDO', 'Ondo', 18, '#1b1b1b'],
  ['0xFe0c30065B384F05761f15d0CC899D4F9F9Cc0eB', 'ETHFI', 'Ether.fi', 18, '#6a5acd'],
  ['0xec53bF9167f50cDEB3Ae105f56099aaaB9061F83', 'EIGEN', 'EigenLayer', 18, '#1a0c6d'],
  ['0x163f8C2467924be0ae7B5347228CABF260318753', 'WLD', 'Worldcoin', 18, '#2b2b2b'],
  ['0xcf0C122c6b73ff809C693DB761e7BaeBe62b6a2E', 'FLOKI', 'Floki', 9, '#f0a500', 0]
])
/** Binance-Peg tokens on BNB Chain: real BEP-20 tokens that track coins whose own chains Slint does not support yet. Labelled as pegs everywhere. */
const peg = (address: string, symbol: string, name: string, decimals: number, color: string): Row => ({ address, symbol, name: `${name} (Binance-Peg)`, decimals, cc: symbol, dp: Math.min(decimals, 4), color })
const BSC_MORE: Row[] = [
  { address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', symbol: 'CAKE', name: 'PancakeSwap', decimals: 18, cc: 'CAKE', dp: 4, color: '#d1884f' },
  peg('0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE', 'XRP', 'XRP', 18, '#23292f'), peg('0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47', 'ADA', 'Cardano', 18, '#0033ad'),
  peg('0xbA2aE424d960c26247Dd6c32edC70B295c744C43', 'DOGE', 'Dogecoin', 8, '#c2a633'), peg('0x7083609fCE4d1d8Dc0C979AAb8c869Ea2C873402', 'DOT', 'Polkadot', 18, '#e6007a'),
  peg('0xCE7de646e7208a4Ef112cb6ed5038FA6cC6b12e3', 'TRX', 'TRON', 6, '#ff060a'), peg('0x0Eb3a705fc54725037CC9e008bDede697f62F335', 'ATOM', 'Cosmos', 18, '#2e3148'),
  peg('0x0D8Ce2A99Bb6e3B7Db580eD848240e4a0F9aE153', 'FIL', 'Filecoin', 18, '#0090ff')
]

export const VERIFIED: TokenDef[] = [
  ...mk('ethereum', [
    USDC('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), USDT('0xdAC17F958D2ee523a2206206994597C13D831ec7'), DAI('0x6B175474E89094C44Da98b954EedeAC495271d0F'),
    { address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, cc: 'PYUSD', dp: 2, color: '#0070e0', stable: true },
    { address: '0x853d955aCEf822Db058eb8505911ED77F175b99e', symbol: 'FRAX', name: 'Frax', decimals: 18, cc: 'FRAX', dp: 2, color: '#6d6d6d', stable: true },
    WETH('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'),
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
  ...mk('ethereum', ETH_MORE),
  ...mk('base', [USDC('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), USDT('0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2'), DAI('0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb'), WETH('0x4200000000000000000000000000000000000006'),
    { address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', decimals: 8, cc: 'BTC', dp: 8, color: '#2c5ff6' }]),
  ...mk('optimism', [USDC('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'), USDT('0x94b008aA00579c1307B0EF2c499aD98a8ce58e58'), DAI('0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1'), WETH('0x4200000000000000000000000000000000000006'),
    { address: '0x4200000000000000000000000000000000000042', symbol: 'OP', name: 'Optimism', decimals: 18, cc: 'OP', dp: 4, color: '#ff0420' }]),
  ...mk('arbitrum', [USDC('0xaf88d065e77c8cC2239327C5EDb3A432268e5831'), USDT('0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9'), DAI('0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1'), WETH('0x82aF49447D8a07e3bd95BD0d56f35241523fBab1'),
    { address: '0x912CE59144191C1204E64559FE8253a0e49E6548', symbol: 'ARB', name: 'Arbitrum', decimals: 18, cc: 'ARB', dp: 4, color: '#28a0f0' },
    { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, cc: 'BTC', dp: 8, color: '#f7931a' }]),
  ...mk('polygon', [USDC('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'), USDT('0xc2132D05D31c914a87C6611C10748AEb04B58e8F'), DAI('0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063'), WETH('0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619'),
    { address: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, cc: 'BTC', dp: 8, color: '#f7931a' }]),
  ...mk('bsc', [USDC('0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18), USDT('0x55d398326f99059fF775485246999027B3197955', 18),
    { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB', name: 'Wrapped BNB', decimals: 18, cc: 'BNB', dp: 6, color: '#f3ba2f' },
    { address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', symbol: 'BTCB', name: 'Binance-Peg BTCB', decimals: 18, cc: 'BTC', dp: 8, color: '#f7931a' }]),
  ...mk('bsc', BSC_MORE),
  ...mk('avalanche', [USDC('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E'), USDT('0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7'),
    { address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', symbol: 'WAVAX', name: 'Wrapped AVAX', decimals: 18, cc: 'AVAX', dp: 6, color: '#e84142' }]),
  ...mk('sepolia', [{ ...USDC('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'), cc: undefined, name: 'USD Coin (Sepolia)' },
    { address: '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4', symbol: 'EURC', name: 'Euro Coin (Sepolia)', decimals: 6, dp: 2, color: '#3d6ee0', stable: true },
    { ...WETH('0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14'), cc: undefined }, { address: '0x779877A7B0D9E8603169DdbD7836e478b4624789', symbol: 'LINK', name: 'Chainlink (Sepolia)', decimals: 18, dp: 4, color: '#2a5ada' }]),
  ...mk('base-sepolia', [{ ...USDC('0x036CbD53842c5426634e7929541eC2318f3dCF7e'), cc: undefined, name: 'USD Coin (Base Sepolia)' }]),
  ...mk('solana', [
    USDC('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), USDT('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'),
    { address: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, cc: 'PYUSD', dp: 2, color: '#0070e0', stable: true, program: 'token-2022' },
    { address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', decimals: 6, cc: 'JUP', dp: 4, color: '#2dc6a2' },
    { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', decimals: 5, cc: 'BONK', dp: 0, color: '#f5a524' },
    { address: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito', decimals: 9, cc: 'JTO', dp: 4, color: '#1db98a' },
    { address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', decimals: 6, cc: 'RAY', dp: 4, color: '#5b6ff0' },
    { address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat', decimals: 6, cc: 'WIF', dp: 4, color: '#b98a5c' },
    { address: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', symbol: 'mSOL', name: 'Marinade Staked SOL', decimals: 9, cc: 'SOL', dp: 6, color: '#2a9d8f' },
    { address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', symbol: 'JitoSOL', name: 'Jito Staked SOL', decimals: 9, cc: 'SOL', dp: 6, color: '#33c1a1' }]),
  ...mk('solana-devnet', [{ ...USDC('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'), cc: undefined, name: 'USD Coin (Devnet)' }]),
  ...mk('ton', [{ address: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs', symbol: 'USDT', name: 'Tether USD (TON)', decimals: 6, cc: 'USDT', dp: 2, color: '#26a17b', stable: true }])
]

const chainToNet: Record<number, string> = Object.fromEntries(NETS.filter(n => n.chainId).map(n => [n.chainId!, n.key]))
const verifiedKeys = new Set(VERIFIED.map(t => `${t.net}:${t.address.toLowerCase()}`))
/** Unverified snapshots: public-list tokens that are not in the verified registry. Never grouped, never priced, never in totals. */
export const UNVERIFIED: TokenDef[] = [
  ...Object.entries(evmList as unknown as Record<string, [string, string, string, number][]>).flatMap(([cid, rows]) => {
    const net = chainToNet[+cid]; if (!net) return []
    return rows.filter(r => !verifiedKeys.has(`${net}:${r[0].toLowerCase()}`)).map(r => ({ net, address: r[0], symbol: r[1], name: r[2], decimals: r[3], dp: Math.min(r[3], 4), color: '#8a7a92', verified: false }) as TokenDef)
  }),
  ...(solList as unknown as [string, string, string, number, string][]).filter(r => !verifiedKeys.has(`solana:${r[0].toLowerCase()}`))
    .map(r => ({ net: 'solana', address: r[0], symbol: r[1], name: r[2], decimals: r[3], dp: Math.min(r[3], 4), color: '#8a7a92', verified: false, program: r[4] === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'token-2022' : 'token' }) as TokenDef)
]
export const verifiedFor = (net: string) => VERIFIED.filter(t => t.net === net)
export const unverifiedFor = (net: string) => UNVERIFIED.filter(t => t.net === net)
export function findToken(net: string, address: string): TokenDef | undefined {
  const a = address.toLowerCase()
  return VERIFIED.find(t => t.net === net && t.address.toLowerCase() === a) ?? UNVERIFIED.find(t => t.net === net && t.address.toLowerCase() === a)
}
void NET_BY_KEY
