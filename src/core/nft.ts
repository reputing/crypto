import { Address, beginCell, type Cell } from '@ton/core'
import { encodeFunctionData, getAddress, isAddress, parseAbi } from 'viem'

/**
 * Collectibles (NFTs): reading what an address holds, and building the transfer.
 * Everything that comes from an indexer is untrusted text: names and images are shown as plain text/pictures only, and a transfer is
 * re-checked against the chain (does this account really own it?) before anything is signed.
 */
export type NftStandard = 'ERC-721' | 'ERC-1155' | 'TON'
export interface NftItem {
  id: string; standard: NftStandard; network: string
  contract: string; tokenId: string        // TON: contract = the item's own address, tokenId = ''
  name: string; collection: string; amount: string; image: string | null; spam: boolean
  owner: string                            // the account address that holds it
}
const cap = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n)
const short = (id: string) => (id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id)

/** Blockscout `/api/v2/addresses/{a}/nft`. Anything that does not look right is dropped rather than shown. */
export function parseBlockscoutNfts(json: unknown, network: string, owner: string): NftItem[] {
  const items = (json as { items?: unknown[] })?.items; if (!Array.isArray(items)) return []
  const out: NftItem[] = []
  for (const raw of items) {
    const i = raw as any; const std = i?.token_type; const contract = i?.token?.address_hash ?? i?.token?.address
    if ((std !== 'ERC-721' && std !== 'ERC-1155') || typeof contract !== 'string' || !isAddress(contract, { strict: false }) || !/^\d{1,78}$/.test(String(i?.id))) continue
    const amount = std === 'ERC-1155' ? String(i?.value ?? '1') : '1'; if (!/^\d{1,40}$/.test(amount) || amount === '0') continue
    const collection = cap(i.token?.name, 60) || cap(i.token?.symbol, 20) || 'Unnamed collection'
    const id = String(i.id)
    out.push({ id: `${network}:${getAddress(contract)}:${id}`, standard: std, network, contract: getAddress(contract), tokenId: id, name: cap(i.metadata?.name, 80) || `${collection} #${short(id)}`, collection, amount,
      image: typeof (i.image_url ?? i.metadata?.image) === 'string' ? String(i.image_url ?? i.metadata?.image).slice(0, 2000) : null,
      spam: !!i.token?.reputation && i.token.reputation !== 'ok', owner })
  }
  return out
}

/** tonapi `/v2/accounts/{a}/nfts`. Previews come from tonapi's own image cache, which is the safest thing to load. */
export function parseTonNfts(json: unknown, network: string, owner: string, testnet = false): NftItem[] {
  const items = (json as { nft_items?: unknown[] })?.nft_items; if (!Array.isArray(items)) return []
  const out: NftItem[] = []
  for (const raw of items) {
    const i = raw as any; let addr: string
    try { addr = Address.parse(String(i?.address)).toString({ bounceable: true, testOnly: testnet }) } catch { continue }
    const prev = Array.isArray(i.previews) ? (i.previews.find((p: any) => p?.resolution === '500x500') ?? i.previews[i.previews.length - 1]) : null
    const collection = cap(i.collection?.name, 60) || 'No collection'
    out.push({ id: `${network}:${addr}`, standard: 'TON', network, contract: addr, tokenId: '', name: cap(i.metadata?.name, 80) || `${collection} #${i.index ?? ''}`.trim(), collection, amount: '1',
      image: typeof prev?.url === 'string' ? prev.url : typeof i.metadata?.image === 'string' ? i.metadata.image.slice(0, 2000) : null, spam: i.trust === 'blacklist', owner })
  }
  return out
}

/** toncenter v3 `/nft/items?owner_address=`: the fallback when tonapi cannot be reached (some networks block it). */
export function parseToncenterNfts(json: unknown, network: string, owner: string, testnet = false): NftItem[] {
  const j = json as { nft_items?: unknown[]; metadata?: Record<string, any> }; if (!Array.isArray(j?.nft_items)) return []
  const meta = j.metadata ?? {}; const out: NftItem[] = []
  for (const raw of j.nft_items) {
    const i = raw as any; let addr: string
    try { addr = Address.parseRaw(String(i?.address)).toString({ bounceable: true, testOnly: testnet }) } catch { continue }
    const im = meta[i.address]?.token_info?.[0]; const cm = meta[i.collection_address]?.token_info?.[0]
    const collection = cap(cm?.name, 60) || 'No collection'; const image = im?.image ?? i.content?.image
    out.push({ id: `${network}:${addr}`, standard: 'TON', network, contract: addr, tokenId: '', name: cap(im?.name ?? i.content?.name, 80) || `${collection} #${i.index ?? ''}`.trim(), collection, amount: '1',
      image: typeof image === 'string' ? image.slice(0, 2000) : null, spam: !!(im?.is_scam || cm?.is_scam), owner })
  }
  return out
}

// ---- transfers
const ERC721 = parseAbi(['function safeTransferFrom(address from, address to, uint256 tokenId)', 'function ownerOf(uint256 tokenId) view returns (address)'])
const ERC1155 = parseAbi(['function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)', 'function balanceOf(address account, uint256 id) view returns (uint256)'])
export const NFT_ABI = { 'ERC-721': ERC721, 'ERC-1155': ERC1155 }
export function encodeEvmNftTransfer(std: 'ERC-721' | 'ERC-1155', from: string, to: string, tokenId: bigint, amount: bigint): `0x${string}` {
  return std === 'ERC-721'
    ? encodeFunctionData({ abi: ERC721, functionName: 'safeTransferFrom', args: [getAddress(from), getAddress(to), tokenId] })
    : encodeFunctionData({ abi: ERC1155, functionName: 'safeTransferFrom', args: [getAddress(from), getAddress(to), tokenId, amount, '0x'] })
}
/** TEP-62 transfer#5fcc3d14. Excess TON comes back to the sender; no forward payload. */
export function tonNftTransferBody(newOwner: Address, responseTo: Address, queryId = BigInt(Date.now())): Cell {
  return beginCell().storeUint(0x5fcc3d14, 32).storeUint(queryId & 0xffffffffffffffffn, 64).storeAddress(newOwner).storeAddress(responseTo).storeBit(0).storeCoins(1n).storeBit(0).endCell()
}

// ---- images
/** ipfs:// and bare ipfs paths go through a public gateway; only https is ever fetched. Returns null for anything else. */
export function imageUrl(u: string | null): string | null {
  if (!u) return null
  let s = u.trim()
  if (s.startsWith('ipfs://')) s = 'https://ipfs.io/ipfs/' + s.slice(7).replace(/^ipfs\//, '')
  else if (s.startsWith('http://')) s = 'https://' + s.slice(7) // https-only: a site that cannot do https simply fails to load
  if (!s.startsWith('https://')) return null
  try { const url = new URL(s); if (url.username || url.password) return null; return url.toString() } catch { return null }
}
const V4 = /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\./
/** True for loopback, link-local, private and other non-public addresses. Used to keep image fetches off the local network. */
export function isPrivateIp(ip: string): boolean {
  const a = ip.toLowerCase()
  if (a.includes(':')) { const m = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return isPrivateIp(m[1]); return a === '::' || a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) }
  return V4.test(a + '.')
}
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export const MAX_IMAGE_BYTES = 1_500_000
/** On-chain NFTs often carry their picture inline. Raster and SVG are fine inside an <img> (scripts never run there); capped in size. */
export function inlineImage(u: string | null): string | null {
  if (!u || u.length > 400_000) return null
  return /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : null
}
