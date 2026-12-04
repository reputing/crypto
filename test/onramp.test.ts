import { describe, expect, it, vi } from 'vitest'
import { widgetUrl } from '../src/core/onramp'

const EP = 'https://pay.example.com/widget', ADDR = '0x1111111111111111111111111111111111111111'
const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('card purchase link from our server', () => {
  it('sends only fixed fields and returns Transak\'s one-time link', async () => {
    const f = vi.fn(async (_u: string, init: RequestInit) => new Response(JSON.stringify({ widgetUrl: 'https://global.transak.com/?apiKey=k&sessionId=s' }), { status: 200 }))
    const u = await widgetUrl(EP, 'ETH', ADDR, 'buy', f as unknown as typeof fetch)
    expect(u).toBe('https://global.transak.com/?apiKey=k&sessionId=s')
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ coin: 'ETH', network: 'ethereum', address: ADDR, side: 'buy' })
  })
  it('is off without an https endpoint, and refuses odd addresses', async () => {
    await expect(widgetUrl('', 'ETH', ADDR, 'buy', reply(200, {}))).rejects.toThrow(/not switched on/)
    await expect(widgetUrl('http://x.example/w', 'ETH', ADDR, 'buy', reply(200, {}))).rejects.toThrow(/not switched on/)
    await expect(widgetUrl(EP, 'ETH', '0x1&evil=1', 'buy', reply(200, {}))).rejects.toThrow(/Invalid address/)
  })
  it('refuses a link that is not Transak\'s, so a wrong answer cannot send anyone elsewhere', async () => {
    for (const bad of ['https://evil.example.com/?sessionId=s', 'http://global.transak.com/?sessionId=s', 'https://global.transak.com.evil.example/', 'not a url']) {
      await expect(widgetUrl(EP, 'ETH', ADDR, 'buy', reply(200, { widgetUrl: bad })), bad).rejects.toThrow(/not Transak|invalid link/)
    }
    expect(await widgetUrl(EP, 'ETH', ADDR, 'buy', reply(200, { widgetUrl: 'https://global-stg.transak.com/?sessionId=s' }))).toMatch(/global-stg\.transak\.com/)
  })
  it('shows the server\'s reason, and a plain message when it is unreachable', async () => {
    await expect(widgetUrl(EP, 'ETH', ADDR, 'buy', reply(502, { error: 'Transak is not available right now' }))).rejects.toThrow(/not available right now/)
    await expect(widgetUrl(EP, 'ETH', ADDR, 'buy', reply(500, 'oops'))).rejects.toThrow(/did not return a link/)
    await expect(widgetUrl(EP, 'ETH', ADDR, 'buy', (async () => { throw new Error('offline') }) as unknown as typeof fetch)).rejects.toThrow(/Could not reach/)
  })
})
