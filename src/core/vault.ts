import { scrypt } from '@noble/hashes/scrypt.js'
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { randomBytes } from '@noble/ciphers/utils.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'

/**
 * Versioned encrypted vault.
 * KDF: scrypt (N=2^17, r=8, p=1, 32-byte output) with a per-vault 32-byte salt.
 * AEAD: XChaCha20-Poly1305, fresh 24-byte nonce for every encryption.
 * The header (version, kdf params, salt) is bound as associated data so
 * parameter tampering fails authentication.
 */
export interface VaultFile {
  v: 1
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string }
  nonce: string
  ct: string
}

export const DEFAULT_KDF = { N: 2 ** 17, r: 8, p: 1 }

export class VaultError extends Error {
  constructor(public code: 'WRONG_PASSWORD_OR_TAMPERED' | 'UNSUPPORTED_VERSION' | 'MALFORMED', msg: string) {
    super(msg)
  }
}

const aad = (v: number, k: VaultFile['kdf']) => utf8ToBytes(JSON.stringify([v, k.name, k.N, k.r, k.p, k.salt]))
const deriveKey = (pw: string, k: VaultFile['kdf']) =>
  scrypt(utf8ToBytes(pw.normalize('NFKC')), hexToBytes(k.salt), { N: k.N, r: k.r, p: k.p, dkLen: 32, maxmem: 2 ** 30 })

export function encryptVault(payload: unknown, password: string, params = DEFAULT_KDF): VaultFile {
  const kdf = { name: 'scrypt' as const, ...params, salt: bytesToHex(randomBytes(32)) }
  const nonce = randomBytes(24)
  const key = deriveKey(password, kdf)
  const ct = xchacha20poly1305(key, nonce, aad(1, kdf)).encrypt(utf8ToBytes(JSON.stringify(payload)))
  key.fill(0)
  return { v: 1, kdf, nonce: bytesToHex(nonce), ct: bytesToHex(ct) }
}

export function decryptVault<T = unknown>(file: VaultFile, password: string): T {
  if (!file || typeof file !== 'object' || !file.kdf || typeof file.ct !== 'string' || typeof file.nonce !== 'string')
    throw new VaultError('MALFORMED', 'Vault file is damaged')
  if (file.v !== 1) throw new VaultError('UNSUPPORTED_VERSION', `Unsupported vault version ${file.v}`)
  if (file.kdf.name !== 'scrypt' || file.kdf.N > 2 ** 20 || file.kdf.N < 2 ** 10)
    throw new VaultError('MALFORMED', 'Unsupported KDF parameters')
  const key = deriveKey(password, file.kdf)
  try {
    const pt = xchacha20poly1305(key, hexToBytes(file.nonce), aad(file.v, file.kdf)).decrypt(hexToBytes(file.ct))
    return JSON.parse(new TextDecoder().decode(pt)) as T
  } catch {
    throw new VaultError('WRONG_PASSWORD_OR_TAMPERED', 'Wrong password, or the vault file was modified')
  } finally {
    key.fill(0)
  }
}
