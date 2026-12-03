import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { privateKeyToAddress } from 'viem/accounts'
import { bytesToHex } from '@noble/hashes/utils.js'
import { HDKey as EdHD } from 'micro-key-producer/slip10.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'

import { keyPairFromSeed } from '@ton/crypto'
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton'
import { NET_BY_KEY } from './networks'
export type ChainFamily = 'bitcoin' | 'litecoin' | 'evm' | 'solana' | 'ton'
export type TonVariant = 'v4r2' | 'v5r1'
export type Network = 'mainnet' | 'testnet'

export function newMnemonic(words: 12 | 24 = 12): string {
  // @scure/bip39 uses the OS CSPRNG (crypto.getRandomValues)
  return generateMnemonic(wordlist, words === 12 ? 128 : 256)
}

export function normalizeMnemonic(input: string): string {
  return input.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ')
}

export function isValidMnemonic(input: string): boolean {
  return validateMnemonic(normalizeMnemonic(input), wordlist)
}

export function seedFrom(mnemonic: string, passphrase = ''): Uint8Array {
  const m = normalizeMnemonic(mnemonic)
  if (!validateMnemonic(m, wordlist)) throw new Error('Invalid recovery phrase')
  return mnemonicToSeedSync(m, passphrase.normalize('NFKD'))
}

export interface DerivedAccount { family: ChainFamily; network: Network; index: number; path: string; address: string; variant?: TonVariant }

export const btcNet = (n: Network) => (n === 'mainnet' ? btc.NETWORK : btc.TEST_NETWORK)
/** btc-signer network parameters for any UTXO network key ('bitcoin', 'litecoin-testnet', ...). */
export const utxoNetwork = (key: string) => { const u = NET_BY_KEY[key]?.utxo; if (!u) throw new Error(`Not a UTXO network: ${key}`); return { bech32: u.hrp, pubKeyHash: u.pubKeyHash, scriptHash: u.scriptHash, wif: u.wif } }
export const utxoKey = (family: ChainFamily, env: Network) => (family === 'bitcoin' ? (env === 'mainnet' ? 'bitcoin' : 'bitcoin-testnet') : env === 'mainnet' ? 'litecoin' : 'litecoin-testnet')

/** BIP84 native SegWit: m/84'/coin'/account'/0/0 (coin 0 mainnet, 1 testnet). */
export function btcPath(network: Network, index: number) { return `m/84'/${network === 'mainnet' ? 0 : 1}'/${index}'/0/0` }
export const utxoPath = (family: 'bitcoin' | 'litecoin', network: Network, index: number) => `m/84'/${NET_BY_KEY[utxoKey(family, network)].utxo!.coin}'/${index}'/0/0`
export const tonPath = (index: number) => `m/44'/607'/${index}'`
export const evmPath = (index: number) => `m/44'/60'/0'/0/${index}`
export const solPath = (index: number) => `m/44'/501'/${index}'/0'`

export function derivePrivateKey(seed: Uint8Array, family: ChainFamily, network: Network, index: number): Uint8Array {
  if (family === 'solana') return EdHD.fromMasterSeed(seed).derive(solPath(index)).privateKey
  if (family === 'ton') return EdHD.fromMasterSeed(seed).derive(tonPath(index)).privateKey
  const root = HDKey.fromMasterSeed(seed)
  const path = family === 'bitcoin' || family === 'litecoin' ? utxoPath(family, network, index) : evmPath(index)
  const k = root.derive(path).privateKey
  if (!k) throw new Error('derivation failed')
  return k
}

export function tonAddress(publicKey: Uint8Array, network: Network, variant: TonVariant): string {
  const pk = Buffer.from(publicKey)
  const w = variant === 'v5r1'
    ? WalletContractV5R1.create({ workchain: 0, publicKey: pk, walletId: network === 'testnet' ? { networkGlobalId: -3 } : undefined })
    : WalletContractV4.create({ workchain: 0, publicKey: pk })
  return w.address.toString({ bounceable: false, testOnly: network === 'testnet' })
}
export const tonKeyPair = (seed32: Uint8Array) => keyPairFromSeed(Buffer.from(seed32))

export function deriveAccount(seed: Uint8Array, family: ChainFamily, network: Network, index: number, variant: TonVariant = 'v4r2'): DerivedAccount {
  const priv = derivePrivateKey(seed, family, network, index)
  if (family === 'bitcoin' || family === 'litecoin') {
    const path = utxoPath(family, network, index)
    const pub = HDKey.fromMasterSeed(seed).derive(path).publicKey!
    return { family, network, index, path, address: btc.p2wpkh(pub, utxoNetwork(utxoKey(family, network))).address! }
  }
  if (family === 'evm') return { family, network, index, path: evmPath(index), address: privateKeyToAddress(('0x' + bytesToHex(priv)) as `0x${string}`) }
  if (family === 'ton') return { family, network, index, path: tonPath(index), address: tonAddress(tonKeyPair(priv).publicKey, network, variant), variant }
  return { family, network, index, path: solPath(index), address: base58.encode(ed25519.getPublicKey(priv)) }
}
