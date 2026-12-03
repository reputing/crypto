import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { UpdaterService } from '../src/main/updater'

const fake = () => { const e = new EventEmitter(); const calls: string[] = []
  const port: any = { on: (ev: string, cb: any) => e.on(ev, cb), checkForUpdates: async () => { calls.push('check'); e.emit('update-available', { version: '0.2.0' }) }, downloadUpdate: async () => { calls.push('download'); e.emit('download-progress', { percent: 40 }); e.emit('update-downloaded', { version: '0.2.0' }) }, quitAndInstall: (s: boolean, r: boolean) => calls.push(`install:${s}:${r}`) }
  return { e, port, calls } }
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slint-upd-'))

describe('updater (user in control)', () => {
  it('checks, downloads only when asked, installs only when asked', async () => {
    const f = fake(); const seen: string[] = []; const u = new UpdaterService(dir(), '0.1.0', f.port, s => seen.push(s.phase))
    expect(() => u.install()).toThrow(/not downloaded/); await expect(u.download()).rejects.toThrow(/no update/)
    await u.check(); expect(u.get()).toMatchObject({ phase: 'available', version: '0.2.0', current: '0.1.0' }); expect(f.calls).toEqual(['check']) // nothing downloaded yet
    await u.download(); expect(u.get().phase).toBe('ready'); expect(seen).toContain('downloading')
    u.install(); expect(f.calls).toEqual(['check', 'download', 'install:false:true'])
  })
  it('reports errors and none-available, and is unavailable without a port (development builds)', async () => {
    const f = fake(); f.port.checkForUpdates = async () => { f.e.emit('update-not-available', {}) }; const u = new UpdaterService(dir(), '0.1.0', f.port); await u.check(); expect(u.get().phase).toBe('none')
    f.port.checkForUpdates = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED\nstack') }; await u.check(); expect(u.get()).toMatchObject({ phase: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' })
    const d = new UpdaterService(dir(), '0.1.0', null); expect(d.get().phase).toBe('unavailable'); await d.check(); expect(d.get().phase).toBe('unavailable')
  })
  it('the automatic-check preference persists', () => {
    const d = dir(); const a = new UpdaterService(d, '0.1.0', fake().port); expect(a.get().auto).toBe(true); a.setAuto(false)
    expect(new UpdaterService(d, '0.1.0', fake().port).get().auto).toBe(false)
  })
})
