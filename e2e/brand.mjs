import { _electron as electron } from 'playwright'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const out = process.argv[2]; const home = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-brand-'))
const app = await electron.launch({ args: ['.', '--no-sandbox', '--disable-gpu'], env: { ...process.env, XDG_CONFIG_HOME: home } })
const w = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1164, 759))
await w.getByText('Create a new wallet').waitFor(); await w.waitForTimeout(500); await w.screenshot({ path: out }); await app.close()
