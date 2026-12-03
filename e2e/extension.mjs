// REAL end-to-end: Slint desktop app (Electron) + real Chromium with the Slint extension + a local dapp page.
// Public test phrase only. Sepolia/mainnet RPC reads are real; nothing is broadcast (the test account has no funds).
import { _electron as electron, chromium } from 'playwright'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ADDR = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const EXT = path.resolve(process.env.SLINT_EXT ?? 'extension')
const BIN = process.env.SLINT_BIN
const SHOT = process.env.SHOT_DIR; if (SHOT) fs.mkdirSync(SHOT, { recursive: true })
const shot = async (p, name) => { if (SHOT) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(SHOT, name + '.png') }) } }
let n = 0, failed = 0
async function step(name, fn) { try { await fn(); console.log(`  ok  ${++n}. ${name}`) } catch (e) { failed++; console.log(`  FAIL ${++n}. ${name}\n       ${String(e.message).split('\n').slice(0, 5).join('\n       ')}`) } }

const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Example dapp</title><h1>Example dapp</h1>') })
await new Promise(r => server.listen(0, '127.0.0.1', r)); const SITE = `http://localhost:${server.address().port}`

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'slint-ext-'))
const app = await electron.launch({ ...(BIN ? { executablePath: BIN } : {}), args: [...(BIN ? [] : ['.']), '--no-sandbox', '--disable-gpu'], env: { ...process.env, XDG_CONFIG_HOME: home } })
const w = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1164, 759))
await w.getByText('I have a recovery phrase').click(); await w.getByLabel('Recovery phrase (12 or 24 words)').fill(M); await w.getByText('Show my addresses').click()
await w.getByText(ADDR).first().waitFor(); await w.getByLabel('New vault password (10+ characters)').fill('correct horse battery'); await w.getByRole('button', { name: 'Import wallet' }).click()
await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
await w.keyboard.press('Control+b'); await w.keyboard.press('Control+b'); await w.waitForTimeout(500)
const nav = async name => { await w.locator('nav[aria-label=Main]').getByRole('button', { name, exact: true }).click(); await w.waitForTimeout(400) }
const closed = () => w.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 })
const dialog = async title => { const d = w.getByRole('dialog', { name: title }); await d.waitFor({ timeout: 20000 }); return d }

let code = ''
console.log('pairing')
await step('Slint creates a pairing code on the local bridge', async () => {
  await nav('Connections'); await w.getByRole('heading', { name: 'Connections' }).waitFor()
  assert.match(await w.locator('.page').innerText(), /127\.0\.0\.1:\d+/)
  await w.getByRole('button', { name: 'Create pairing code' }).click(); code = (await w.locator('[aria-label="Pairing code"]').innerText()).trim()
  assert.match(code, /^slint1\.\d+\.[A-Za-z0-9_-]{40,}$/)
})
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-')), { executablePath: '/opt/pw-browsers/chromium', headless: false, args: ['--no-sandbox', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] })
let sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 20000 })
const extId = new URL(sw.url()).host
await step('extension loads (MV3 service worker) and pairs with the desktop app', async () => {
  const pop = await ctx.newPage(); await pop.goto(`chrome-extension://${extId}/popup.html`)
  await pop.getByText('Not paired').waitFor(); await pop.getByLabel('Pairing code').fill('not a code'); await pop.getByRole('button', { name: 'Pair with Slint' }).click(); await pop.getByText(/not a Slint pairing code/).waitFor()
  await pop.getByLabel('Pairing code').fill(code); await pop.getByRole('button', { name: 'Pair with Slint' }).click(); await pop.getByText('Connected to Slint').waitFor({ timeout: 15000 })
  await pop.setViewportSize({ width: 340, height: 330 }); await shot(pop, '30-extension-popup')
  await pop.close(); await w.getByText('Extension connected').waitFor({ timeout: 10000 })
})

console.log('dapp')
const page = await ctx.newPage(); await page.goto(SITE)
await page.evaluate(() => { window.__ev = []; window.__rec = (p, m, a) => p.request({ method: m, params: a }).then(r => ({ ok: r }), e => ({ code: e.code, message: e.message })); for (const n of ['accountsChanged', 'chainChanged', 'disconnect']) window.ethereum.on(n, d => window.__ev.push([n, d])) })
const call = (m, a) => page.evaluate(([m, a]) => window.__rec(window.ethereum, m, a), [m, a])
await step('provider is injected (EIP-1193 + EIP-6963) and does not read as a wallet that is already connected', async () => {
  assert.equal(await page.evaluate(() => window.ethereum.isSlint), true)
  assert.equal(await page.evaluate(() => new Promise(res => { window.addEventListener('eip6963:announceProvider', e => { if (e.detail.info.rdns === 'rip.kuro.slint') res(e.detail.info.name) }); window.dispatchEvent(new Event('eip6963:requestProvider')) })), 'Slint')
  assert.deepEqual((await call('eth_accounts', [])).ok, []); assert.equal((await call('eth_chainId', [])).ok, '0x1')
})
await step('a web page cannot open the bridge socket itself (Origin check)', async () => {
  const r = await page.evaluate(async port => new Promise(res => { const s = new WebSocket(`ws://127.0.0.1:${port}`); s.onopen = () => res('OPEN'); s.onerror = () => res('blocked'); setTimeout(() => res('timeout'), 4000) }), Number(code.split('.')[1]))
  assert.equal(r, 'blocked')
})
await step('connect: approval names the origin, user picks the Sepolia account, dapp receives it', async () => {
  const pr = page.evaluate(() => { window.__p = window.__rec(window.ethereum, 'eth_requestAccounts', []); return 1 }); await pr
  const d = await dialog('Connection request'); assert.match(await d.innerText(), new RegExp(SITE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); await shot(w, '31-approval-connect')
  const sepolia = (await d.getByLabel('Account to share').locator('option').allInnerTexts()).find(t => /Sepolia/.test(t)); await d.getByLabel('Account to share').selectOption({ label: sepolia }); await d.getByRole('button', { name: 'Connect' }).click(); await closed()
  const res = await page.evaluate(() => window.__p); assert.deepEqual(res.ok.map(a => a.toLowerCase()), [ADDR.toLowerCase()])
  assert.equal((await call('eth_chainId', [])).ok, '0xaa36a7')
  assert.ok((await page.evaluate(() => window.__ev)).some(e => e[0] === 'accountsChanged'))
})
await step('connections page lists the site with its account and network', async () => {
  await nav('Connections'); await shot(w, '34-connections'); const t = await w.locator('.page').innerText(); assert.ok(t.includes(SITE) && /Sepolia/.test(t) && t.includes(ADDR))
})
await step('personal_sign: readable message shown, signature recovers the account', async () => {
  const msg = 'Sign in to Example dapp\nNonce: 8841'
  await page.evaluate(([m, a]) => { window.__p = window.__rec(window.ethereum, 'personal_sign', [m, a]) }, ['0x' + Buffer.from(msg).toString('hex'), ADDR])
  const d = await dialog('Signature request'); assert.match(await d.innerText(), /Sign in to Example dapp/); await shot(w, '32-approval-sign-message'); await d.getByRole('button', { name: 'Sign' }).click(); await closed()
  const r = await page.evaluate(() => window.__p); assert.equal((await recoverMessageAddress({ message: msg, signature: r.ok })).toLowerCase(), ADDR.toLowerCase())
})
await step('reject returns EIP-1193 code 4001', async () => {
  await page.evaluate(a => { window.__p = window.__rec(window.ethereum, 'personal_sign', ['0x68656c6c6f', a]) }, ADDR)
  const d = await dialog('Signature request'); await d.getByRole('button', { name: 'Reject' }).click(); await closed()
  assert.equal((await page.evaluate(() => window.__p)).code, 4001)
})
await step('opaque data is flagged; Escape rejects (dismissal never approves)', async () => {
  await page.evaluate(a => { window.__p = window.__rec(window.ethereum, 'personal_sign', ['0x' + 'ab'.repeat(32), a]) }, ADDR)
  const d = await dialog('Signature request'); assert.match(await d.innerText(), /not readable text/); await w.keyboard.press('Escape'); await closed()
  assert.equal((await page.evaluate(() => window.__p)).code, 4001)
})
await step('typed data permit: unlimited allowance called out; signature recovers the account', async () => {
  const td = { types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] }, primaryType: 'Permit', domain: { name: 'USDC', version: '2', chainId: 11155111, verifyingContract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' }, message: { owner: ADDR, spender: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', value: (2n ** 256n - 1n).toString(), nonce: '0', deadline: '9999999999' } }
  await page.evaluate(([a, t]) => { window.__p = window.__rec(window.ethereum, 'eth_signTypedData_v4', [a, t]) }, [ADDR, JSON.stringify(td)])
  const d = await dialog('Signature request (typed data)'); assert.match(await d.innerText(), /Unlimited token spending permission/); await shot(w, '33-approval-permit'); await d.getByRole('button', { name: 'Sign' }).click(); await closed()
  const r = await page.evaluate(() => window.__p); assert.equal((await recoverTypedDataAddress({ domain: td.domain, types: td.types, primaryType: 'Permit', message: td.message, signature: r.ok })).toLowerCase(), ADDR.toLowerCase())
})
await step('wrong chain, unsupported methods and disabled blind signing are refused without a prompt', async () => {
  assert.equal((await call('eth_sendTransaction', [{ from: ADDR, to: ADDR, chainId: '0x1' }])).code, 4902)
  assert.equal((await call('eth_sign', [ADDR, '0x00'])).code, 4200); assert.equal((await call('wallet_addEthereumChain', [{}])).code, 4200)
  assert.equal((await call('wallet_switchEthereumChain', [{ chainId: '0x89' }])).code, 4902)
})
await step('eth_sendTransaction from an unfunded Sepolia account is refused with a clear reason (real Sepolia RPC), nothing is signed', async () => {
  const r = await call('eth_sendTransaction', [{ from: ADDR, to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', value: '0x38d7ea4c68000' }])
  assert.match(r.message ?? '', /Insufficient funds/); assert.equal(await w.getByRole('dialog').count(), 0)
})
await step('read-only RPC passes through to the real Sepolia node', async () => {
  const b = (await call('eth_blockNumber', [])).ok; assert.ok(parseInt(b, 16) > 5_000_000, b)
})
await step('disconnect from Slint: dapp sees accountsChanged [] and no accounts', async () => {
  await nav('Connections'); await w.getByRole('button', { name: 'Disconnect' }).first().click(); await w.waitForTimeout(800)
  assert.deepEqual((await call('eth_accounts', [])).ok, []); assert.ok((await page.evaluate(() => window.__ev)).some(e => e[0] === 'accountsChanged' && e[1].length === 0))
  assert.equal((await call('personal_sign', ['0x68656c6c6f', ADDR])).code, 4100)
})
await step('locked wallet: requests fail with 4100 and nothing is shown to approve', async () => {
  await w.locator('aside').getByRole('button', { name: 'Lock' }).click(); await w.getByText('Welcome back').waitFor()
  const r = await call('eth_requestAccounts', []); assert.equal(r.code, 4100); assert.match(r.message, /locked/i)
})
await step('unpair: the extension can no longer reach the wallet', async () => {
  await w.getByLabel('Password').fill('correct horse battery'); await w.getByRole('button', { name: 'Unlock' }).click(); await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
  await nav('Connections'); await w.getByRole('button', { name: 'Reset pairing' }).click(); await w.waitForTimeout(800)
  const r = await call('eth_requestAccounts', []); assert.equal(r.code, 4100)
})
await ctx.close(); await app.close(); server.close()
console.log(failed ? `\n${failed} FAILED` : '\nALL EXTENSION E2E PASSED'); process.exit(failed ? 1 : 0)
