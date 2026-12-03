import { z } from 'zod'
import { parseAbi, getAddress, type Hex } from 'viem'
import type { ApiDeps } from './api'
import type { Channel } from './ipc'
import { NETS, NET_BY_KEY } from '../core/networks'
import { evmClient, pools, solRpc } from '../core/providers/chains'
import { encryptVault, decryptVault, type VaultFile } from '../core/vault'
import { fmtUnits } from '../shared/format'

export interface FilesPort {
  saveText(defaultName: string, text: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>
  openText(filters: { name: string; extensions: string[] }[]): Promise<string | null>
  pickImage(): Promise<string | null>   // raw data URL of a validated png/jpeg/webp/gif/bmp file (decoded and re-encoded by the renderer)
  saveBackground(dataUrl: string): void
  readBackground(): string | null
  clearBackground(): void
}
type Handler = (...a: unknown[]) => unknown | Promise<unknown>
type Wrap = <A extends z.ZodTypeAny>(schema: A, fn: (a: z.infer<A>) => unknown) => Handler
const Env = z.enum(['mainnet', 'testnet']); const Cur = z.enum(['USD', 'EUR', 'GBP']); const Str = (m = 200) => z.string().max(m)
const Fam = z.enum(['bitcoin', 'litecoin', 'evm', 'solana', 'ton'])

/** Spreadsheet-safe CSV: quotes every field and neutralises formula injection (=, +, -, @). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"` }
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
const ERC20_META = parseAbi(['function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)'])
const GENESIS: Record<string, string> = { bitcoin: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f', 'bitcoin-testnet': '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043', litecoin: '12a765e31ffd4059bada1e25190f6e98c99d9714d334efa41a195a7e7e04bfe2', 'litecoin-testnet': '4966625a4b2851d9fdee139e56211a0d88575f59ed816ff5e6a63deb4e3e29a0' }
const SOL_GENESIS: Record<string, string> = { solana: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', 'solana-devnet': 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' }

/** A custom endpoint must be https (or localhost), answer, and be on the SAME chain as the network it replaces. */
export async function probeEndpoint(netKey: string, url: string): Promise<void> {
  const n = NET_BY_KEY[netKey]; if (!n) throw new Error('Unknown network')
  let u: URL; try { u = new URL(url) } catch { throw new Error('That is not a valid URL') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('Use an https:// endpoint (http:// is only allowed for localhost)')
  const ac = AbortSignal.timeout(10_000); const base = url.replace(/\/+$/, '')
  if (n.family === 'evm') {
    const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: ac }).then(x => x.json()).catch(() => { throw new Error('The endpoint did not answer') })
    if (BigInt(r.result ?? 0) !== BigInt(n.chainId!)) throw new Error(`That endpoint is on chain ${r.result ? BigInt(r.result) : 'unknown'}, not ${n.label} (${n.chainId}). Refusing to avoid a mainnet/testnet mix-up.`)
  } else if (n.family === 'solana') {
    const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }), signal: ac }).then(x => x.json()).catch(() => { throw new Error('The endpoint did not answer') })
    if (r.result !== SOL_GENESIS[netKey]) throw new Error('That endpoint is on a different Solana cluster. Refusing to avoid a mainnet/devnet mix-up.')
  } else if (n.utxo) {
    const t = await fetch(`${base}/block-height/0`, { signal: ac }).then(x => x.text()).catch(() => { throw new Error('The endpoint did not answer') })
    if (t.trim() !== GENESIS[netKey]) throw new Error('That endpoint is on a different network (genesis block mismatch). Refusing to avoid a mix-up.')
  } else {
    const t = await fetch(`${base}/v2/getMasterchainInfo`, { signal: ac }).then(x => x.json()).catch(() => { throw new Error('The endpoint did not answer') })
    if (!t.ok) throw new Error('That does not look like a TON API endpoint')
  }
}

export function buildExtraApi(d: ApiDeps, w: Wrap): Partial<Record<Channel, Handler>> {
  const { svc } = d
  return {
    settingsGet: w(z.tuple([]), () => d.risk.get()),
    settingsSet: w(z.tuple([z.object({ riskScan: z.boolean().optional() })]), ([x]) => d.risk.set(x)),
    riskRate: w(z.tuple([z.array(z.object({ net: Str(40), address: Str(120) })).max(60)]), async ([items]) => { svc.accounts(); return d.risk.rateMany(items) }),
    networks: () => NETS.map(n => ({ key: n.key, family: n.family, env: n.env, label: n.label, symbol: n.native.symbol, chainId: n.chainId ?? null })),
    portfolioCached: w(z.tuple([Env, Cur]), ([e, c]) => { svc.accounts(); return d.portfolio.cached(e, c) }),
    tradeList: w(z.tuple([]), () => d.trades.list()),
    tradeCreate: w(z.tuple([z.object({
      item: z.object({ kind: z.enum(['ton-username', 'ton-domain', 'ton-nft', 'evm-nft']), ref: Str(200), network: Str(40).optional(), tokenId: Str(80).optional(), label: Str(80) }),
      price: z.object({ network: Str(40), asset: Str(120), symbol: Str(20), decimals: z.number().int().min(0).max(36), amountBase: Str(40) }),
      itemWallet: Str(120), payTo: Str(120), note: Str(200).optional() })]), ([i]) => d.trades.create(i as never)),
    tradeImport: w(z.tuple([Str(6000)]), ([c]) => d.trades.importCode(c)),
    tradeUpdate: w(z.tuple([Str(64), z.object({ buyer: z.object({ receiveWallet: Str(120), payFrom: Str(120) }).optional(), paymentTx: Str(200).optional() })]), ([id, p]) => d.trades.update(id, p)),
    tradeCheck: w(z.tuple([Str(64)]), ([id]) => d.trades.check(id)),
    tradeDelete: w(z.tuple([Str(64)]), ([id]) => d.trades.remove(id)),
    updateGet: w(z.tuple([]), () => d.updater.get()),
    updateCheck: w(z.tuple([]), () => d.updater.check()),
    updateDownload: w(z.tuple([]), () => d.updater.download()),
    updateInstall: w(z.tuple([]), () => { d.updater.install() }),
    updateAuto: w(z.tuple([z.boolean()]), ([v]) => d.updater.setAuto(v)),
    swapNetworks: w(z.tuple([]), () => d.swap.networks()),
    swapTokens: w(z.tuple([Str(40)]), ([net]) => d.swap.tokens(net)),
    swapQuote: w(z.tuple([z.object({ accountId: Str(64), from: Str(160), to: Str(160), amount: Str(40), slippageBps: z.number().int().min(10).max(1000).optional() })]), ([p]) => d.swap.quote(p)),
    swapConfirm: w(z.tuple([Str(64)]), ([id]) => d.swap.confirm(id)),
    swapStatus: w(z.tuple([Str(64)]), ([id]) => d.swap.status(id)),
    swapCancel: w(z.tuple([Str(64)]), ([id]) => { d.swap.cancel(id) }),
    netHealth: w(z.tuple([]), () => { svc.accounts(); return pools.health() }),
    removeAccount: w(z.tuple([Str(64)]), ([id]) => svc.removeAccount(id)),
    revealKey: w(z.tuple([Str(256), Str(64)]), ([pw, id]) => svc.revealKey(pw, id)),

    exportAddresses: w(z.tuple([Env, Str(40).optional()]), async ([env, net]) => {
      const accts = svc.accounts().filter(a => a.network === env && (!net || NET_BY_KEY[net]?.family === a.family))
      const rows: (string | number)[][] = [['Account', 'Chain', 'Network', 'Address', 'Type', 'Derivation path']]
      for (const a of accts) for (const n of NETS.filter(x => x.family === a.family && x.env === env && (!net || x.key === net))) rows.push([a.name, a.family, n.label, a.address, a.kind === 'watch' ? 'watch-only' : a.kind === 'imported' ? 'imported' : 'from recovery phrase', a.path ?? ''])
      return d.files.saveText(`slint-addresses-${net ?? env}.csv`, toCsv(rows), [{ name: 'CSV', extensions: ['csv'] }])
    }),
    exportTransactions: w(z.tuple([Env, Str(40).optional(), Str(24).optional()]), async ([env, net, sym]) => {
      svc.accounts(); const v = await d.activity.list(env, 500)
      const items = v.items.filter(i => (!net || i.network === net) && (!sym || i.symbol.toUpperCase().startsWith(sym.toUpperCase())))
      const rows: (string | number | null)[][] = [['Date (UTC)', 'Direction', 'Asset', 'Amount', 'Network', 'Status', 'Transaction ID', 'Counterparty', 'Explorer link', 'Source']]
      for (const i of items) rows.push([i.at ? new Date(i.at).toISOString() : '', i.direction === 'in' ? 'received' : 'sent', i.symbol, fmtUnits(i.amountBase, i.decimals, i.decimals).replace(/,/g, ''), NET_BY_KEY[i.network ?? '']?.label ?? i.network ?? '', i.status, i.hash, i.counterparty ?? '', i.explorerUrl ?? '', i.origin === 'local' ? 'sent from Slint' : 'found on chain'])
      return d.files.saveText(`slint-transactions-${net ?? env}.csv`, toCsv(rows), [{ name: 'CSV', extensions: ['csv'] }])
    }),

    profileGet: w(z.tuple([]), () => svc.profile()),
    profileSet: w(z.tuple([z.object({ name: Str(40), avatar: z.union([z.object({ kind: z.literal('preset'), id: Str(20) }), z.object({ kind: z.literal('image'), dataUrl: Str(400_000) })]) })]), ([p]) => svc.setProfile(p as never)),
    pickAvatar: w(z.tuple([]), () => { svc.accounts(); return d.files.pickImage() }),
    pickBackground: w(z.tuple([]), () => d.files.pickImage()),
    saveBackground: w(z.tuple([Str(9_000_000)]), ([u]) => { d.files.saveBackground(u); return true }),
    getBackground: w(z.tuple([]), () => d.files.readBackground()),
    clearBackground: w(z.tuple([]), () => { d.files.clearBackground(); return true }),

    contacts: w(z.tuple([]), () => svc.contacts()),
    contactSave: w(z.tuple([z.object({ id: Str(64).optional(), name: Str(40), family: Fam, network: Env, address: Str(120), note: Str(120).optional() })]), ([c]) => svc.saveContact(c as never)),
    contactDelete: w(z.tuple([Str(64)]), ([id]) => svc.deleteContact(id)),

    customTokens: w(z.tuple([]), () => svc.customTokens()),
    /** Probe the contract/mint on-chain so the symbol and decimals are real, never typed by hand or trusted from a page. */
    customTokenAdd: w(z.tuple([Str(40), Str(120)]), async ([net, address]) => {
      const n = NET_BY_KEY[net]; if (!n) throw new Error('Unknown network'); svc.accounts()
      if (n.family === 'evm') {
        const addr = getAddress(address.trim()); const c = evmClient(net)
        const [dec, sym, nm] = await Promise.all([c.readContract({ address: addr, abi: ERC20_META, functionName: 'decimals' }), c.readContract({ address: addr, abi: ERC20_META, functionName: 'symbol' }).catch(() => 'TOKEN'), c.readContract({ address: addr, abi: ERC20_META, functionName: 'name' }).catch(() => 'Custom token')]).catch(() => { throw new Error(`That address is not a token contract on ${n.label}`) })
        return svc.addCustomToken({ net, address: addr, symbol: String(sym), name: String(nm), decimals: Number(dec) })
      }
      if (n.family === 'solana') {
        const r = await solRpc(net, 'getAccountInfo', [address.trim(), { encoding: 'jsonParsed' }]); const info = r.value?.data?.parsed?.info
        if (!info || typeof info.decimals !== 'number') throw new Error(`That address is not a token mint on ${n.label}`)
        return svc.addCustomToken({ net, address: address.trim(), symbol: `${address.slice(0, 4)}…`, name: 'Custom token', decimals: info.decimals })
      }
      throw new Error('TON tokens are discovered automatically; Bitcoin and Litecoin have no tokens')
    }),
    customTokenRemove: w(z.tuple([Str(40), Str(120)]), ([net, a]) => svc.removeCustomToken(net, a)),

    rpcGet: w(z.tuple([]), () => svc.rpcOverrides()),
    rpcSet: w(z.tuple([Str(40), Str(400).nullable()]), async ([net, url]) => { svc.accounts(); if (url) await probeEndpoint(net, url.trim()); const r = svc.setRpc(net, url ? url.trim() : null); d.applyRpc(); return r }),

    backupExport: w(z.tuple([Str(256), Str(60_000)]), async ([pw, prefs]) => {
      if (pw.length < 10) throw new Error('Choose a backup password of at least 10 characters')
      const enc = encryptVault({ app: 'slint', created: new Date().toISOString(), labels: svc.backupPayload(), prefs: JSON.parse(prefs) }, pw)
      return d.files.saveText(`slint-backup-${new Date().toISOString().slice(0, 10)}.slintbackup`, JSON.stringify({ format: 'slint-backup', v: 1, enc }), [{ name: 'Slint backup', extensions: ['slintbackup'] }])
    }),
    backupImport: w(z.tuple([Str(256)]), async ([pw]) => {
      svc.accounts(); const text = await d.files.openText([{ name: 'Slint backup', extensions: ['slintbackup', 'json'] }]); if (!text) return null
      let f: { format?: string; enc?: VaultFile }; try { f = JSON.parse(text) } catch { throw new Error('That file is not a Slint backup') }
      if (f.format !== 'slint-backup' || !f.enc) throw new Error('That file is not a Slint backup')
      let data: any; try { data = decryptVault(f.enc, pw) } catch { throw new Error('Wrong backup password, or the file was modified') }
      if (data?.app !== 'slint' || !data.labels) throw new Error('That backup has an unexpected format')
      const accounts = svc.restoreBackup(data.labels); d.applyRpc(); return { accounts, prefs: data.prefs ?? null }
    }),

    keyPreview: w(z.tuple([Str(400), z.enum(['auto', 'evm', 'solana', 'ton'])]), ([k, h]) => svc.previewPrivateKey(k, h)),
    keyImport: w(z.tuple([Str(400), Str(40), z.enum(['auto', 'evm', 'solana', 'ton']), z.enum(['v4r2', 'v5r1']).optional()]), ([k, n, h, v]) => svc.importPrivateKey(k, n, h, v)),
    tonPreview: w(z.tuple([Str(400)]), ([words]) => svc.previewTonPhrase(words)),
    tonImport: w(z.tuple([Str(400), z.enum(['v4r2', 'v5r1']), Str(40)]), ([words, v, name]) => svc.importTonPhrase(words, v, name))
  }
}
void (null as unknown as Hex)
