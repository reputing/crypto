import { describe, it, expect, vi, afterEach } from 'vitest'
import { tonSendBoc } from '../src/core/providers/chains'
import { refusal } from '../src/main/send-adapters'

const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
afterEach(() => vi.unstubAllGlobals())

describe('TON broadcast', () => {
  it('falls back to tonapi when toncenter fails, so one provider outage does not fail the send', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return String(u).includes('toncenter') ? reply(503, 'busy') : reply(200, { ok: true }) }))
    await expect(tonSendBoc('ton', 'AAAA')).resolves.toBeTruthy()
    expect(urls.some(u => u.startsWith('https://tonapi.io/v2/blockchain/message'))).toBe(true)
  })
  it('reports toncenter\'s own reason when everything refuses, never a dead fallback\'s 404', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => String(u).includes('toncenter') ? reply(500, { ok: false, error: 'cannot apply external message to current state' }) : reply(404, 'nope')))
    const e = await tonSendBoc('ton', 'AAAA').catch(x => x as Error)
    expect((e as Error).message).toMatch(/cannot apply external message/); expect((e as Error).message).not.toMatch(/404/)
  })
  it('a 4xx body is kept so the review can say why', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(400, { error: 'bad boc' })))
    const e = await tonSendBoc('ton', 'AAAA').catch(x => x as Error)
    expect(refusal(e)?.message ?? (e as Error).message).toMatch(/bad boc/)
  })
})

import { NET_BY_KEY, txUrl } from '../src/core/networks'
describe('explorer links', () => {
  it('TON uses tonviewer\'s /transaction/ page; other chains keep /tx/', () => {
    expect(txUrl(NET_BY_KEY.ton, 'abc')).toBe('https://tonviewer.com/transaction/abc')
    expect(txUrl(NET_BY_KEY.bitcoin, 'abc')).toMatch(/\/tx\/abc$/)
  })
})
