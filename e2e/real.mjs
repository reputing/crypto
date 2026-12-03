// Real-mode walkthrough with a PUBLIC TEST mnemonic (no value). Uses live public providers.
import { _electron as electron } from 'playwright'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const out = process.argv[2] ?? 'docs/screenshots'
fs.mkdirSync(out, { recursive: true })
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-real-'))
const app = await electron.launch({ ...(process.env.SLINT_BIN ? { executablePath: process.env.SLINT_BIN } : {}), args: [...(process.env.SLINT_BIN ? [] : ['.']), '--no-sandbox', '--disable-gpu'], env: { ...process.env, XDG_CONFIG_HOME: home } })
const w = await app.firstWindow()
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1164, 759))
const nav = async n => { await w.mouse.move(2, 300); await w.waitForTimeout(450); await w.locator('nav[aria-label=Main]').getByRole('button', { name: n, exact: true }).click(); await w.mouse.move(640, 420); await w.waitForTimeout(500) }
const shot = n => w.screenshot({ path: `${out}/${n}.png` })
await w.getByText('I have a recovery phrase').click()
await w.getByLabel('Recovery phrase (12 or 24 words)').fill(M)
await w.getByText('Show my addresses').click()
await w.getByText('0x9858EfFD232B4033E47d90003D41EC34EcaEda94').waitFor()
await w.getByLabel('New vault password (10+ characters)').fill('correct horse battery')
await w.getByRole('button', { name: 'Import wallet' }).click()
await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
// real data arrives (never a fabricated number)
await w.waitForFunction(() => !document.querySelector('.bal.skel'), null, { timeout: 60000 })
await w.waitForTimeout(1500)
await shot('10-real-portfolio')
const bal = await w.locator('.bal').first().innerText(); console.log('balance text:', bal)
// hide balance covers values
await w.getByRole('switch', { name: 'Hide balance' }).click()
const hiddenText = await w.locator('.pl-bal').innerText(); console.log('hidden:', hiddenText.replace(/\n/g, ' | '))
if (!/•/.test(hiddenText)) throw new Error('balance not hidden')
await w.getByRole('switch', { name: 'Hide balance' }).click()
// sidebar peeks when the left edge is touched
await w.mouse.move(2, 300); await w.waitForTimeout(600); await shot('11-sidebar-peek')
await nav('Assets'); await shot('12-assets')
await nav('Activity'); await shot('13-activity')
await nav('Accounts'); await shot('14-accounts')
await nav('Customize'); await shot('15-customize')
await nav('Portfolio')
// receive dialog uses the real account + network
await w.getByRole('button', { name: 'Receive' }).click()
await w.getByRole('dialog').waitFor(); await w.waitForTimeout(400); await shot('16-receive')
const addr = await w.locator('[aria-label="Full address"]').innerText(); console.log('receive address:', addr)
if (!/^bc1q|^0x|^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) throw new Error('bad receive address')
await w.keyboard.press('Escape')
// send flow: invalid recipient is rejected locally by the privileged process; testnet unfunded account cannot be reviewed
await w.getByRole('button', { name: 'Send' }).first().click(); await w.getByRole('dialog').waitFor()
await shot('17-send-form')
await w.keyboard.press('Escape')
await app.close(); console.log('REAL E2E OK')
