import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { privateKeyToAddress } from 'viem/accounts'
import { bytesToHex } from '@noble/hashes/utils.js'
import { HDKey as EdHD } from 'micro-key-producer/slip10.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'

export type ChainFamily = 'bitcoin' | 'evm' | 'solana'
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

export interface DerivedAccount { family: ChainFamily; network: Network; index: number; path: string; address: string }

export const btcNet = (n: Network) => (n === 'mainnet' ? btc.NETWORK : btc.TEST_NETWORK)

/** BIP84 native SegWit: m/84'/coin'/account'/0/0 (coin 0 mainnet, 1 testnet). */
export function btcPath(network: Network, index: number) { return `m/84'/${network === 'mainnet' ? 0 : 1}'/${index}'/0/0` }
export const evmPath = (index: number) => `m/44'/60'/0'/0/${index}`
export const solPath = (index: number) => `m/44'/501'/${index}'/0'`

export function derivePrivateKey(seed: Uint8Array, family: ChainFamily, network: Network, index: number): Uint8Array {
  if (family === 'solana') {
    return EdHD.fromMasterSeed(seed).derive(solPath(index)).privateKey
  }
  const root = HDKey.fromMasterSeed(seed)
  const k = root.derive(family === 'bitcoin' ? btcPath(network, index) : evmPath(index)).privateKey
  if (!k) throw new Error('derivation failed')
  return k
}

export function deriveAccount(seed: Uint8Array, family: ChainFamily, network: Network, index: number): DerivedAccount {
  const priv = derivePrivateKey(seed, family, network, index)
  if (family === 'bitcoin') {
    const pub = HDKey.fromMasterSeed(seed).derive(btcPath(network, index)).publicKey!
    return { family, network, index, path: btcPath(network, index), address: btc.p2wpkh(pub, btcNet(network)).address! }
  }
  if (family === 'evm') return { family, network, index, path: evmPath(index), address: privateKeyToAddress(('0x' + bytesToHex(priv)) as `0x${string}`) }
  return { family, network, index, path: solPath(index), address: base58.encode(ed25519.getPublicKey(priv)) }
}
