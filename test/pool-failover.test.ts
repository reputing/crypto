import { describe, expect, it } from 'vitest'
import { EndpointPool, HttpError } from '../src/core/providers/pool'

describe('endpoint failover', () => {
  const urls = ['https://a.example', 'https://b.example']
  it('a 403 or 401 is the endpoint refusing us, so the next endpoint is tried (Solana token accounts on publicnode)', async () => {
    for (const status of [401, 403, 408, 429]) {
      const pool = new EndpointPool([...urls]); const seen: string[] = []
      const v = await pool.run(async u => { seen.push(u); if (u === 'https://a.example') throw new HttpError(status, `HTTP ${status}`); return 'ok' })
      expect(v).toBe('ok'); expect(seen).toEqual(urls)
    }
  })
  it('a malformed request (400/404/422) stops at once: another endpoint would say the same', async () => {
    for (const status of [400, 404, 422]) {
      const pool = new EndpointPool([...urls]); let calls = 0
      await expect(pool.run(async () => { calls++; throw new HttpError(status, `HTTP ${status}`) })).rejects.toThrow(`HTTP ${status}`); expect(calls).toBe(1)
    }
  })
  it('an endpoint that keeps refusing goes to the back of the line', async () => {
    const pool = new EndpointPool([...urls]); const fn = async (u: string) => { if (u === 'https://a.example') throw new HttpError(403, 'blocked'); return u }
    await pool.run(fn); const order: string[] = []; await pool.run(async u => { order.push(u); return u }); expect(order[0]).toBe('https://b.example')
  })
})
