// usage: node e2e/shot.mjs out.png [width height] ; env: SLINT_PREVIEW=clean|on, SLINT_THEME=cotton
import { _electron as electron } from 'playwright'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const [out, w = '1164', h = '759'] = process.argv.slice(2)
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-shot-'))
const app = await electron.launch({ ...(process.env.SLINT_BIN ? { executablePath: process.env.SLINT_BIN } : {}), args: [...(process.env.SLINT_BIN ? [] : ['.']), '--no-sandbox', '--disable-gpu'], env: { ...process.env, SLINT_PREVIEW: process.env.SLINT_PREVIEW ?? 'clean', XDG_CONFIG_HOME: home } })
const win = await app.firstWindow()
await app.evaluate(({ BrowserWindow }, [W, H]) => { const b = BrowserWindow.getAllWindows()[0]; b.setContentSize(W, H) }, [+w, +h])
await win.getByRole('heading', { name: 'Portfolio' }).waitFor()
if (process.env.SLINT_THEME) { await win.evaluate(t => { const p = JSON.parse(localStorage.getItem('slint.prefs.v1') ?? '{}'); localStorage.setItem('slint.prefs.v1', JSON.stringify({ ...p, theme: t })) }, process.env.SLINT_THEME); await win.reload(); await win.getByRole('heading', { name: 'Portfolio' }).waitFor() }
await win.waitForTimeout(900)
await win.screenshot({ path: out })
await app.close()
console.log('saved', out)
