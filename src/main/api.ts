import { z } from 'zod'
import type { BrowserWindow } from 'electron'
import type { Channel } from './ipc'
import type { WalletService } from './service'
import type { PortfolioService } from './portfolio'
import type { ActivityService } from './activity'
import type { SendService } from './send'
import type { SwapFacade } from './swap'
import type { UpdaterService } from './updater'
import type { DappService } from './dapp'
import type { Bridge } from './bridge'
import type { RiskService } from './risk'
import { resolveName } from '../core/providers/names'
import { ONRAMP, ONRAMP_COINS, widgetUrl, type OnrampCoin } from '../core/onramp'
import type { PanicService } from './panic'
import type { SubWalletService } from './subwallets'
import type { CrossChainService } from './crosschain'
import type { PnlService } from './pnlservice'
import type { DuressService } from './duress'
import type { QuickUnlock } from './quick'
import type { PeopleService } from './people'
import type { NftService } from './nft'
import type { BalanceHistory } from './balancehistory'
import type { WatchService } from './watch'
import { buildExtraApi, type FilesPort } from './extra-api'
import { validateAddress } from '../core/address'
import { NETS } from '../core/networks'
import { bitrefillUrl, SHOP_COUNTRIES, SHOP_SECTIONS } from '../core/shop'
import { SHOP } from '../shared/fees'

const Env = z.enum(['mainnet', 'testnet'])
const Cur = z.enum(['USD', 'EUR', 'GBP'])
const Fam = z.enum(['bitcoin', 'litecoin', 'evm', 'solana', 'ton'])
const PubAddrs = z.array(z.object({ family: Fam, address: z.string().max(120), label: z.string().max(40).optional() })).max(10)
const Str = (max = 200) => z.string().max(max)

export interface ApiDeps {
  svc: WalletService; portfolio: PortfolioService; activity: ActivityService; send: SendService; swap: SwapFacade; updater: UpdaterService; version: string; dapp: DappService; bridge: Bridge | null; extensionDir: string; showItem: (p: string) => void
  files: FilesPort; applyRpc: () => void; risk: RiskService; panic: PanicService; sub: SubWalletService; cross: CrossChainService; pnl: PnlService; duress: DuressService; quick: QuickUnlock; people: PeopleService; nfts: NftService; copyText: (t: string) => void; chainHist: BalanceHistory; relaunchInto: (pw: string) => void; watch: WatchService
  win: () => BrowserWindow | null; preview: 'off' | 'on' | 'clean'; openExternal: (u: string) => void; openShop: (u: string) => void
}
type Handler = (...a: unknown[]) => unknown | Promise<unknown>

const EXPLORER_HOSTS = new Set(NETS.map(n => new URL(n.explorer).host))

/** Every handler validates its arguments. In preview mode nothing that touches a wallet is reachable. */
export function buildApi(d: ApiDeps): Record<Channel, Handler> {
  return { ...baseApi(d), ...buildExtraApi(d, wrapper(d)) } as Record<Channel, Handler>
}
const wrapper = (d: ApiDeps) => <A extends z.ZodTypeAny>(schema: A, fn: (a: z.infer<A>) => unknown): Handler => (...args) => {
  if (d.preview !== 'off') throw new Error('PREVIEW_MODE: wallet operations are disabled in preview')
  return fn(schema.parse(args))
}
function baseApi(d: ApiDeps): Partial<Record<Channel, Handler>> {
  const { svc } = d
  const w = <A extends z.ZodTypeAny>(schema: A, fn: (a: z.infer<A>) => unknown): Handler => (...args) => {
    if (d.preview !== 'off') throw new Error('PREVIEW_MODE: wallet operations are disabled in preview')
    return fn(schema.parse(args))
  }
  const none = z.tuple([])
  return {
    appInfo: () => ({ preview: d.preview, platform: process.platform, version: d.version }),
    status: w(none, () => svc.status()),
    beginCreate: w(z.tuple([z.union([z.literal(12), z.literal(24)])]), ([n]) => svc.beginCreate(n)),
    finishCreate: w(z.tuple([Str(256), z.record(z.string(), Str(20)), Str(40).optional()]), ([pw, c, n]) => svc.finishCreate(pw, c as Record<number, string>, n)),
    previewImport: w(z.tuple([Str(600), Str(256)]), ([m, p]) => svc.previewImport(m, p)),
    finishImport: w(z.tuple([Str(600), Str(256), Str(256), Str(40).optional(), z.enum(['v4r2', 'v5r1']).optional()]), ([m, p, pw, n, v]) => svc.finishImport(m, p, pw, n, v)),
    unlock: w(z.tuple([Str(256)]), async ([pw]) => {
      try { return svc.unlock(pw) }
      catch (e) {
        // A wrong password for the real wallet might be the duress password. Either way the answer to the person typing is only ever 'Wrong password' or the app opening.
        if ((e as Error).message === 'Wrong password' && d.duress.opens(pw)) { d.relaunchInto(pw); return new Promise<never>(() => {}) }
        throw e
      }
    }),
    quickGet: w(none, () => d.quick.status()),
    quickOn: w(z.tuple([Str(256)]), ([pw]) => d.quick.enable(pw)),
    quickOff: w(none, () => d.quick.revoke()),
    quickUnlock: w(none, () => d.quick.unlock()),
    duressGet: w(none, () => d.duress.get()),
    duressOn: w(z.tuple([Str(256), Str(256)]), ([r, x]) => d.duress.enable(r, x)),
    duressOff: w(z.tuple([Str(256)]), ([r]) => d.duress.disable(r)),
    lock: w(none, () => { svc.lock() }),
    accounts: w(none, () => svc.accounts()),
    addAccount: w(z.tuple([Fam, Env, Str(40).optional(), z.enum(['v4r2', 'v5r1']).optional(), Str(64).optional()]), ([f, n, name, v, wid]) => svc.addAccount(f, n, name, v, wid)),
    rename: w(z.tuple([Str(64), Str(40)]), ([id, n]) => svc.rename(id, n)),
    reorder: w(z.tuple([z.array(Str(64)).max(500)]), ([ids]) => svc.reorder(ids)),
    addWatch: w(z.tuple([Fam, Env, Str(120), Str(40)]), ([f, n, a, name]) => {
      if (!validateAddress(f, n, a)) throw new Error('That is not a valid address for this network')
      return svc.addWatch(f, n, a.trim(), name)
    }),
    reveal: w(z.tuple([Str(256), Str(64).optional()]), ([pw, wid]) => svc.reveal(pw, wid)),
    walletList: w(none, () => svc.wallets()),
    walletBegin: w(z.tuple([z.union([z.literal(12), z.literal(24)]).optional()]), ([n]) => svc.beginWallet(n)),
    walletFinish: w(z.tuple([Str(40), z.record(z.string(), Str(20))]), ([name, c]) => svc.finishWallet(name, Object.fromEntries(Object.entries(c).map(([k, v]) => [Number(k), v])))),
    walletImport: w(z.tuple([Str(40), Str(400), Str(256).optional()]), ([name, m, pp]) => svc.importWallet(name, m, pp ?? '')),
    walletRemove: w(z.tuple([Str(64), Str(256)]), ([id, pw]) => svc.removeWallet(id, pw)),
    changePassword: w(z.tuple([Str(256), Str(256)]), ([o, n]) => { svc.changePassword(o, n); d.quick.revoke() }),
    setIdleMinutes: w(z.tuple([z.number()]), ([m]) => svc.setIdleMinutes(m)),
    portfolio: w(z.tuple([Env, Cur, z.boolean().optional(), Str(40).optional()]), async ([e, c, f, n]) => { svc.accounts(); return d.portfolio.portfolio(e, c, f, n) }),
    // Real on-chain history when it can be rebuilt; otherwise the snapshots Slint recorded itself. Never an error: the chart just falls back.
    history: w(z.tuple([Env, Cur, z.number(), z.number()]), async ([e, c, a, b]) => { svc.accounts(); if (e === 'mainnet') { const v = await d.chainHist.view(c, a, b).catch(() => null); if (v && v.points.length >= 2) return v } return d.portfolio.history(e, c, a, b) }),
    marketHistory: w(z.tuple([Str(12).regex(/^[A-Za-z0-9]+$/), Cur, z.number().int().min(1).max(730)]), ([t, c, days]) => { svc.accounts(); return d.portfolio.marketHistory(t.toUpperCase(), c, days) }),
    activity: w(z.tuple([Env]), async ([e]) => { svc.accounts(); return d.activity.list(e) }),
    txDetail: w(z.tuple([Str(100)]), async ([h]) => { svc.accounts(); return d.activity.detail(h) }),
    reconcile: w(none, async () => { svc.accounts(); await d.activity.reconcile(); return true }),
    prepareSend: w(z.tuple([z.object({ accountId: Str(64), assetId: Str(160), to: Str(120), amount: Str(40), speed: z.enum(['slow', 'normal', 'fast']).optional(), memo: Str(120).optional() })]), ([p]) => d.send.prepare(p, { fee: true })),
    prepareReplace: w(z.tuple([Str(100), z.enum(['speedup', 'cancel'])]), ([h, m]) => d.send.prepareReplace(h, m)),
    confirmSend: w(z.tuple([Str(64)]), ([id]) => d.send.confirm(id)),
    cancelSend: w(z.tuple([Str(64)]), ([id]) => { d.send.cancel(id) }),
    dappStatus: w(none, () => ({ ...(d.bridge?.status() ?? { listening: false, port: 0, paired: false, connected: false }), extensionDir: d.extensionDir })),
    dappCreatePairing: w(none, () => { svc.accounts(); if (!d.bridge) throw new Error('The extension bridge is not running'); return { code: d.bridge.createPairing() } }),
    dappResetPairing: w(none, () => { svc.accounts(); d.bridge?.resetPairing(); return d.bridge?.status() }),
    dappSessions: w(none, () => { svc.accounts(); return d.dapp.listSessions() }),
    dappDisconnect: w(z.tuple([Str(300)]), ([o]) => { svc.accounts(); return d.dapp.disconnect(o) }),
    dappPending: w(none, () => { svc.accounts(); return d.dapp.pendingViews() }),
    dappApprove: w(z.tuple([Str(64), z.object({ accountId: Str(64).optional(), env: Env.optional() }).optional()]), async ([id, o]) => { svc.accounts(); await d.dapp.approve(id, o); return true }),
    dappReject: w(z.tuple([Str(64)]), ([id]) => { d.dapp.rejectPending(id) }),
    subList: w(none, () => svc.subPlans()),
    subSave: w(z.tuple([z.object({ id: Str(64).optional(), name: Str(40), mainId: Str(64), assetId: Str(160), children: z.array(z.object({ accountId: Str(64), target: Str(40) })).max(30) })]), ([p]) => svc.saveSubPlan(p)),
    subDelete: w(z.tuple([Str(64)]), ([id]) => svc.deleteSubPlan(id)),
    subView: w(z.tuple([Str(64)]), ([id]) => d.sub.view(id)),
    subRun: w(z.tuple([Str(64), z.enum(['topup', 'collect'])]), ([id, m]) => d.sub.run(id, m)),
    accountBalances: w(z.tuple([Str(160)]), ([id]) => d.portfolio.balancesFor(id)),
    copyText: w(z.tuple([Str(2000)]), ([t]) => { d.copyText(t); return true }),
    nftList: w(z.tuple([Env]), ([e]) => d.nfts.list(e)),
    nftImage: w(z.tuple([Str(2100)]), ([u]) => d.nfts.image(u)),
    nftPrepare: w(z.tuple([z.object({ accountId: Str(64), network: Str(40), standard: z.enum(['ERC-721', 'ERC-1155', 'TON']), contract: Str(100), tokenId: Str(80), to: Str(120), amount: Str(40).optional(), label: Str(100).optional() })]), ([p]) => d.send.prepareNft(p)),
    peopleGet: w(none, () => d.people.state()),
    peopleLookup: w(z.tuple([Str(40)]), ([h]) => d.people.lookup(h)),
    peopleSearch: w(z.tuple([Str(40)]), ([q]) => d.people.search(q)),
    peopleClaim: w(z.tuple([Str(40), Str(40), Str(200), PubAddrs]), ([h, n, b, a]) => d.people.claim(h, n, b, a)),
    peopleUpdate: w(z.tuple([Str(40), Str(200), PubAddrs]), ([n, b, a]) => d.people.update(n, b, a)),
    peopleRelease: w(none, () => d.people.release()),
    peopleFollow: w(z.tuple([Str(40)]), ([h]) => d.people.follow(h)),
    peopleUnfollow: w(z.tuple([Str(40)]), ([h]) => d.people.unfollow(h)),
    peopleTrust: w(z.tuple([Str(40)]), ([h]) => d.people.trustNewKey(h)),
    watchGet: w(none, () => d.watch.get()),
    watchAdd: w(z.tuple([Str(12)]), ([t]) => d.watch.addWatch(t)),
    watchDrop: w(z.tuple([Str(12)]), ([t]) => d.watch.removeWatch(t)),
    alertAdd: w(z.tuple([Str(12), z.enum(['above', 'below']), z.number()]), ([t, dir, p]) => d.watch.addAlert(t, dir, p)),
    alertDrop: w(z.tuple([Str(64)]), ([id]) => d.watch.removeAlert(id)),
    watchQuotes: w(z.tuple([z.array(Str(12)).max(60), Cur]), ([t, c]) => d.watch.quotes(t, c)),
    securityGet: w(none, () => ({ ...svc.security(), preview: false })),
    securitySet: w(z.tuple([z.object({ sendLimit: z.object({ enabled: z.boolean(), usd: z.number(), delayMinutes: z.number() }) }), Str(256).optional()]), ([s, pw]) => svc.setSecurity(s, pw)),
    heldList: w(none, () => svc.held()),
    heldCancel: w(z.tuple([Str(64)]), ([id]) => svc.removeHeld(id)),
    panicGet: w(none, () => ({ key: d.panic.accelerator })),
    panicSet: w(z.tuple([Str(40)]), ([k]) => { d.panic.setKey(k); return { key: d.panic.accelerator } }),
    panicNow: w(none, () => { d.panic.trigger() }),
    onrampInfo: () => ({ enabled: !!ONRAMP.endpoint }),
    onrampOpen: async (...a) => { const [id, coin, side] = z.tuple([Str(64), z.enum(Object.keys(ONRAMP_COINS) as [OnrampCoin, ...OnrampCoin[]]), z.enum(['buy', 'sell'])]).parse(a); const acct = svc._account(id); if (acct.kind === 'watch' || acct.network !== 'mainnet' || acct.family !== ONRAMP_COINS[coin].family) throw new Error('Choose a signing account on the main network for that coin'); d.openExternal(await widgetUrl(ONRAMP.endpoint, coin, acct.address, side)) },
    pnlReport: w(z.tuple([Cur]), ([c]) => d.pnl.report(c)),
    pnlExport: w(z.tuple([Cur]), async ([c]) => d.files.saveText(`slint-gains-${c}.csv`, await d.pnl.csv(c), [{ name: 'CSV', extensions: ['csv'] }])),
    resolveName: w(z.tuple([Str(100)]), ([n]) => resolveName(n)),
    shopInfo: () => ({ countries: SHOP_COUNTRIES, earns: !!SHOP.bitrefillRef }),
    shopOpen: (...a) => { const [section, country] = z.tuple([z.enum(SHOP_SECTIONS), Str(2)]).parse(a); d.openShop(bitrefillUrl(section, country, SHOP.bitrefillRef)) },
    showExtensionFolder: () => { d.showItem(d.extensionDir) },
    winMinimize: () => { d.win()?.minimize() },
    winToggleMaximize: () => { const x = d.win(); if (!x) return false; if (x.isMaximized()) x.unmaximize(); else x.maximize(); return x.isMaximized() },
    winClose: () => { d.win()?.close() },
    openExplorer: (...a) => {
      const [u] = z.tuple([Str(300)]).parse(a)
      const url = new URL(u)
      if (url.protocol !== 'https:' || !EXPLORER_HOSTS.has(url.host)) throw new Error('Blocked: not a known block explorer')
      d.openExternal(url.toString())
    }
  }
}
