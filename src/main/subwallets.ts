import type { SubLine, SubPlan, SubResult, SubView } from '../shared/types'
import { formatPlain, parseUnits } from '../core/amounts'
import type { WalletService } from './service'
import type { PortfolioService } from './portfolio'
import type { SendService } from './send'

/**
 * Sub-wallets: one main account and smaller accounts that each hold a target amount of one asset. "Top up" sends each
 * smaller account what it is missing from the main one; "collect back" sends everything home. Both only ever move funds
 * between YOUR OWN accounts, as ordinary sends (same builders, same guards), one after another so nonces never collide.
 * Amounts are recomputed from fresh balances at the moment of running; the renderer only chooses the plan and the direction.
 */
export class SubWalletService {
  constructor(private svc: WalletService, private portfolio: PortfolioService, private send: SendService) {}

  private plan(id: string): SubPlan { const p = this.svc.subPlans().find(x => x.id === id); if (!p) throw new Error('Unknown plan'); return p }

  async view(id: string, refresh = true): Promise<SubView> {
    const plan = this.plan(id); const { n, token } = this.send.resolveAsset(plan.assetId); const decimals = token?.decimals ?? n.native.decimals
    const main = this.svc._account(plan.mainId)
    if (refresh) await this.portfolio.refreshNet(n.env, n.key)
    const bal = (addr: string) => { const b = this.portfolio.balanceOf(n.key, addr, token?.address); return b === null ? null : b }
    const lines: SubLine[] = plan.children.map(c => {
      const a = this.svc._account(c.accountId); const b = bal(a.address); const target = parseUnits(c.target, decimals)
      const delta = b === null ? 0n : target - b
      return { accountId: a.id, name: a.name, address: a.address, balanceBase: b === null ? null : b.toString(), targetBase: target.toString(), deltaBase: (delta > 0n ? delta : 0n).toString(),
        action: b === null ? 'unknown' : delta > 0n ? 'topup' : delta === 0n ? 'ok' : 'over' }
    })
    const mb = bal(main.address)
    return { plan, symbol: token?.symbol ?? n.native.symbol, decimals, networkLabel: n.label, main: { name: main.name, address: main.address, balanceBase: mb === null ? null : mb.toString() }, lines }
  }

  /** mode 'topup': main -> each smaller wallet below target. mode 'collect': every smaller wallet -> main (all of that asset). */
  async run(id: string, mode: 'topup' | 'collect'): Promise<SubResult[]> {
    const v = await this.view(id, true); const out: SubResult[] = []
    const main = this.svc._account(v.plan.mainId)
    if (mode === 'topup' && v.main.balanceBase !== null) {
      const need = v.lines.reduce((s, l) => s + BigInt(l.deltaBase), 0n)
      if (need > BigInt(v.main.balanceBase)) out.push({ accountId: main.id, name: main.name, ok: false, error: `The main account holds less than the ${formatPlain(need, v.decimals)} ${v.symbol} the plan needs. Wallets are filled in order until it runs out.` })
    }
    for (const l of v.lines) {
      if (mode === 'topup' && l.action !== 'topup') { out.push({ accountId: l.accountId, name: l.name, ok: true, skipped: l.action === 'unknown' ? 'balance unknown' : 'already at target' }); continue }
      if (mode === 'collect' && (l.balanceBase === null || l.balanceBase === '0')) { out.push({ accountId: l.accountId, name: l.name, ok: true, skipped: l.balanceBase === null ? 'balance unknown' : 'nothing to collect' }); continue }
      const from = mode === 'topup' ? main.id : l.accountId; const to = mode === 'topup' ? l.address : main.address
      try {
        const r = await this.send.prepare({ accountId: from, assetId: v.plan.assetId, to, amount: mode === 'topup' ? formatPlain(BigInt(l.deltaBase), v.decimals) : 'max' })
        if (r.guard?.known !== 'own' || r.to.toLowerCase() !== to.toLowerCase()) { this.send.cancel(r.id); throw new Error('Refused: the destination is not one of your own accounts') }
        const done = await this.send.confirm(r.id); out.push({ accountId: l.accountId, name: l.name, ok: true, hash: done.hash, explorerUrl: done.explorerUrl })
      } catch (e) { out.push({ accountId: l.accountId, name: l.name, ok: false, error: (e as Error).message.split('\n')[0] }) }
    }
    return out
  }
}
