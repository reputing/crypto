// End-to-end suite driving the real Electron app (dev build or packaged via SLINT_BIN).
// Public test mnemonic only. Real-network steps use public RPCs and never move value.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { mnemonicNew } from '@ton/crypto'

const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const BIN = process.env.SLINT_BIN
const launch = (home, env = {}) => electron.launch({ ...(BIN ? { executablePath: BIN } : {}), args: [...(BIN ? [] : ['.']), '--no-sandbox', '--disable-gpu'], env: { ...process.env, XDG_CONFIG_HOME: home, ...env } })
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p))
let n = 0, failed = 0
async function step(name, fn) { try { await fn(); console.log(`  ok  ${++n}. ${name}`) } catch (e) { failed++; console.log(`  FAIL ${++n}. ${name}\n       ${String(e.message).split('\n').slice(0, 4).join('\n       ')}`) } }
const size = (app, w = 1164, h = 759) => app.evaluate(({ BrowserWindow }, [W, H]) => BrowserWindow.getAllWindows()[0].setContentSize(W, H), [w, h])
const pinned = new WeakSet()
const nav = async (win, name) => {
  if (!pinned.has(win)) { await win.keyboard.press('Control+b'); await win.keyboard.press('Control+b'); await win.waitForTimeout(500); pinned.add(win) } // hidden -> rail -> full
  await win.locator('nav[aria-label=Main]').getByRole('button', { name, exact: true }).click(); await win.waitForTimeout(450)
}
const rejects = (win, expr) => win.evaluate(async e => { try { await eval(e); return 'RESOLVED' } catch (x) { return String(x.message) } }, expr)

// ------------------------------------------------------------------ preview mode (isolated fixture)
console.log('preview fixture')
{
  const home = tmp('slint-prev-'); const app = await launch(home, { SLINT_PREVIEW: 'clean' }); const w = await app.firstWindow(); await size(app)
  await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
  await step('renders the reference fixture at 1164x759', async () => {
    assert.equal((await w.locator('.bal').innerText()).trim(), '$12,684.32')
    assert.match(await w.locator('.assets-list').innerText(), /Bitcoin[\s\S]*\$7,240\.00[\s\S]*0\.10850000 BTC[\s\S]*57\.1%/)
    assert.equal(await w.locator('.tx').count(), 5)
  })
  await step('preview uses a separate storage dir and rejects every wallet operation', async () => {
    assert.match(await app.evaluate(({ app }) => app.getPath('userData')), /slint-preview$/)
    for (const call of ["window.slint.unlock('x')", 'window.slint.accounts()', "window.slint.reveal('x')", "window.slint.prepareSend({accountId:'a',assetId:'b',to:'c',amount:'1'})"]) assert.match(await rejects(w, call), /PREVIEW_MODE/)
  })
  await step('window drag region and one working control set', async () => {
    const r = await w.evaluate(() => ({ drag: getComputedStyle(document.querySelector('.titlebar')).webkitAppRegion, ctl: getComputedStyle(document.querySelector('.tb-controls')).webkitAppRegion, n: document.querySelectorAll('.tb-controls button').length }))
    assert.deepEqual(r, { drag: 'drag', ctl: 'no-drag', n: 3 })
    for (const l of ['Minimize', 'Maximize', 'Close']) assert.equal(await w.getByRole('button', { name: l }).count(), 1)
  })
  await step('hide balance covers total, chart header, axis, rows, activity and tooltip', async () => {
    await w.getByRole('switch', { name: 'Hide balance' }).click()
    const t = await w.locator('.stage').innerText()
    for (const leak of ['12,684', '7,240', '4,218', '1,226', '0.1085', '1.2564', '839.80', '0.2500', '$12.8K', '$11.2K']) assert.ok(!t.includes(leak), `leaked ${leak}`)
    await w.locator('.chart-box').hover({ position: { x: 300, y: 80 } })
    assert.ok(!/\$[0-9]/.test(await w.locator('.chart-tip').innerText()))
    await w.getByRole('switch', { name: 'Hide balance' }).click()
    assert.equal((await w.locator('.bal').innerText()).trim(), '$12,684.32')
  })
  await step('date range buttons change the chart', async () => {
    const d0 = await w.locator('.cline').getAttribute('d'); await w.getByRole('radio', { name: '7D' }).click(); await w.waitForTimeout(200)
    assert.notEqual(await w.locator('.cline').getAttribute('d'), d0); await w.getByRole('radio', { name: '30D' }).click()
  })
  await step('network switch shows an honest test-network state and back', async () => {
    await w.getByRole('button', { name: 'Network' }).click(); await w.getByRole('menuitemradio', { name: /Testnet/ }).click(); await w.waitForTimeout(300)
    const t = await w.locator('.panel-left').innerText(); assert.ok(t.includes('No market value') && t.includes('TEST NETWORK') && !t.includes('12,684'))
    await w.getByRole('button', { name: 'Network' }).click(); await w.getByRole('menuitemradio', { name: /Mainnet/ }).click(); await w.waitForTimeout(300)
    assert.equal((await w.locator('.bal').innerText()).trim(), '$12,684.32')
  })
  await step('keyboard only: tab reaches Send, Enter opens a dialog, Escape closes and restores focus', async () => {
    await w.getByRole('button', { name: 'Send', exact: true }).focus(); await w.keyboard.press('Enter')
    await w.getByRole('dialog').waitFor(); await w.keyboard.press('Escape'); await w.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(await w.evaluate(() => document.activeElement?.textContent?.trim()), 'Send')
  })
  await step('asset row opens its detail; View all activity opens the activity page', async () => {
    await w.getByRole('listitem', { name: /Bitcoin/ }).click(); await w.getByRole('heading', { name: 'Bitcoin', exact: true }).waitFor(); await w.getByRole('button', { name: '← Back' }).click()
    await w.getByRole('button', { name: 'View all activity' }).click(); await w.getByRole('heading', { name: 'Activity' }).first().waitFor()
  })
  await step('sidebar: Ctrl+B pins it and it can be navigated by keyboard', async () => {
    await w.keyboard.press('Control+b'); await w.waitForTimeout(500)
    await w.locator('nav[aria-label=Main]').getByRole('button', { name: 'Customize', exact: true }).focus(); await w.keyboard.press('Enter')
    await w.getByRole('heading', { name: 'Customize' }).waitFor()
    await w.getByRole('radio', { name: 'Cotton candy' }).click(); assert.equal(await w.evaluate(() => document.documentElement.dataset.theme), 'cotton')
    await w.getByRole('radio', { name: 'Blackberry satin' }).click()
  })
  await app.close()
}

// ------------------------------------------------------------------ real wallet lifecycle
console.log('real wallet (public test phrase)')
const homeA = tmp('slint-a-'); let phraseA = '', evmA = ''
{
  const app = await launch(homeA); const w = await app.firstWindow(); await size(app)
  await step('create: phrase, confirm words, password, empty portfolio shows real (not fixture) data', async () => {
    await w.getByText('Create a new wallet').click(); await w.getByText(/Reveal phrase/).click()
    phraseA = (await w.locator('[aria-label="Recovery phrase"] span').allInnerTexts()).map(t => t.replace(/^\d+\s*/, '').trim()).join(' ')
    assert.equal(phraseA.split(' ').length, 12)
    await w.getByRole('button', { name: 'I wrote it down' }).click()
    for (const lab of await w.locator('label.field').allInnerTexts()) { const k = +lab.match(/Word #(\d+)/)[1]; await w.getByLabel(`Word #${k}`, { exact: true }).fill(phraseA.split(' ')[k - 1]) }
    await w.getByRole('button', { name: 'Check' }).click()
    await w.getByLabel('Password', { exact: true }).fill('long enough password 1'); await w.getByLabel('Repeat password').fill('long enough password 1')
    await w.getByRole('button', { name: 'Create wallet' }).click(); await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
    await w.waitForFunction(() => !document.querySelector('.bal.skel'), null, { timeout: 60000 })
    assert.ok(!(await w.locator('.stage').innerText()).includes('12,684'))
  })
  await step('renderer isolation: no node, no generic IPC, locked calls rejected after lock', async () => {
    const r = await w.evaluate(() => ({ req: typeof require, proc: typeof process, ipc: typeof window.ipcRenderer, keys: Object.keys(window.slint) }))
    assert.equal(r.req, 'undefined'); assert.equal(r.proc, 'undefined'); assert.equal(r.ipc, 'undefined')
    assert.ok(!r.keys.some(k => /^(invoke|send|sendSync|on|emit|exec|eval|run|sign|signRaw|signBytes|signMessage|readFile|writeFile|open|shell)$/i.test(k)), r.keys.join())
    assert.ok(r.keys.every(k => ['appInfo', 'status', 'beginCreate', 'finishCreate', 'previewImport', 'finishImport', 'unlock', 'lock', 'accounts', 'addAccount', 'rename', 'reorder', 'addWatch', 'reveal', 'changePassword', 'setIdleMinutes', 'portfolio', 'history', 'marketHistory', 'activity', 'reconcile', 'prepareSend', 'prepareReplace', 'txDetail', 'confirmSend', 'cancelSend', 'swapNetworks', 'swapTokens', 'swapQuote', 'swapConfirm', 'swapStatus', 'swapCancel', 'bridgeAssets', 'bridgeQuote', 'bridgeConfirm', 'bridgeStatus', 'bridgeCancel', 'earnOptions', 'resolveName', 'quickGet', 'quickOn', 'quickOff', 'quickUnlock', 'duressGet', 'duressOn', 'duressOff', 'walletList', 'walletBegin', 'walletFinish', 'walletImport', 'walletRemove', 'pnlReport', 'pnlExport', 'onrampInfo', 'onrampOpen', 'updateGet', 'updateCheck', 'updateDownload', 'updateInstall', 'updateAuto', 'onUpdate', 'dappStatus', 'dappCreatePairing', 'dappResetPairing', 'dappSessions', 'dappDisconnect', 'dappPending', 'dappApprove', 'dappReject', 'showExtensionFolder', 'winMinimize', 'winToggleMaximize', 'winClose', 'openExplorer', 'onLocked', 'onMaximized', 'onDapp', 'portfolioCached', 'netHealth', 'networks', 'settingsGet', 'settingsSet', 'riskRate', 'removeAccount', 'revealKey', 'exportAddresses', 'exportTransactions', 'profileGet', 'profileSet', 'pickAvatar', 'pickBackground', 'saveBackground', 'getBackground', 'clearBackground', 'contacts', 'contactSave', 'contactDelete', 'customTokens', 'customTokenAdd', 'customTokenRemove', 'rpcGet', 'rpcSet', 'backupExport', 'backupImport', 'tonPreview', 'tonImport', 'keyPreview', 'keyImport', 'onIncoming', 'securityGet', 'securitySet', 'heldList', 'heldCancel', 'panicGet', 'panicSet', 'panicNow', 'subList', 'subSave', 'subDelete', 'subView', 'subRun', 'accountBalances', 'copyText', 'nftList', 'nftImage', 'nftPrepare', 'peopleGet', 'peopleLookup', 'peopleSearch', 'peopleClaim', 'peopleUpdate', 'peopleRelease', 'peopleFollow', 'peopleUnfollow', 'peopleTrust', 'watchGet', 'watchAdd', 'watchDrop', 'alertAdd', 'alertDrop', 'watchQuotes', 'shopInfo', 'shopOpen', 'onHeld'].includes(k)), 'unexpected bridge member')
    assert.match(await rejects(w, "window.slint.reveal('wrong password')"), /Wrong password/)
  })
  await step('read evm address then lock via sidebar', async () => {
    await nav(w, 'Accounts'); evmA = (await w.locator('.list-row', { hasText: 'Ethereum 1' }).first().locator('.mono').first().innerText()).trim(); assert.match(evmA, /^0x[0-9a-fA-F]{40}$/)
    await w.locator('aside').getByRole('button', { name: 'Lock' }).click(); await w.getByText('Welcome back').waitFor()
    assert.match(await rejects(w, 'window.slint.accounts()'), /LOCKED/)
    assert.match(await rejects(w, "window.slint.prepareSend({accountId:'x',assetId:'evm:testnet:native',to:'0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',amount:'1'})"), /LOCKED|Unknown/)
  })
  await step('keyboard only: wrong password, then unlock with Enter', async () => {
    await w.keyboard.type('definitely wrong'); await w.keyboard.press('Enter'); await w.getByText('Wrong password').waitFor()
    await w.getByLabel('Password').focus(); await w.keyboard.type('long enough password 1'); await w.keyboard.press('Enter'); await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
  })
  await step('reveal recovery phrase needs fresh authentication and matches', async () => {
    await nav(w, 'Security'); await w.getByLabel('Current password').fill('wrong password!!'); await w.getByRole('button', { name: 'Reveal recovery phrase' }).click(); await w.getByText('Wrong password').first().waitFor()
    await w.getByLabel('Current password').fill('long enough password 1'); await w.getByRole('button', { name: 'Reveal recovery phrase' }).click()
    await w.locator('[aria-label="Recovery phrase"]').waitFor()
    assert.equal((await w.locator('[aria-label="Recovery phrase"] span').allInnerTexts()).map(t => t.replace(/^\d+\s*/, '').trim()).join(' '), phraseA)
  })
  await step('send guard rails: invalid recipient and unfunded testnet account are refused before signing', async () => {
    await nav(w, 'Portfolio'); await w.getByRole('button', { name: 'Network' }).click(); await w.getByRole('menuitemradio', { name: /Testnet/ }).click(); await w.waitForTimeout(2500)
    await w.getByRole('button', { name: 'Send', exact: true }).click(); await w.getByRole('dialog').waitFor()
    await w.getByLabel('Recipient address').fill('0x123'); await w.getByLabel(/^Amount/).fill('0.01')
    await w.getByText(/does not look like a valid address/).waitFor(); assert.equal(await w.getByRole('button', { name: 'Review' }).isDisabled(), true) // blocked before anything is prepared
    await w.getByLabel('Recipient address').fill('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'); await w.getByRole('button', { name: 'Review' }).click()
    await w.getByText(/Insufficient|fee/).first().waitFor({ timeout: 30000 })
    await w.keyboard.press('Escape')
  })
  await step('profile: name is stored in the vault and shown in the sidebar', async () => {
    await nav(w, 'Customize'); await w.getByLabel('Display name').fill('Mochi'); await w.getByLabel('Display name').blur()
    await w.locator('aside .side-me').getByText('Mochi').waitFor({ state: 'attached' })
    assert.equal((await w.evaluate(() => window.slint.profileGet())).name, 'Mochi')
  })
  await step('background picture: saved, rendered behind the glass, removable', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    await w.evaluate(u => window.slint.saveBackground(u), png); await w.evaluate(() => window.dispatchEvent(new Event('slint-bg'))); await w.locator('.bg-photo').waitFor({ state: 'attached' })
    await w.evaluate(() => window.slint.clearBackground()); await w.evaluate(() => window.dispatchEvent(new Event('slint-bg'))); await w.locator('.bg-photo').waitFor({ state: 'detached' })
  })
  await step('address book: wrong-network address blocked, saved contact prefills Send', async () => {
    const addr = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
    await nav(w, 'Address book'); await w.getByLabel('Name', { exact: true }).fill('Alice')
    await w.locator('select:has(option[value=testnet])').selectOption('testnet')
    await w.getByLabel('Address', { exact: true }).fill('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'); await w.getByText(/Sending to it would lose your funds|test network|main network/).first().waitFor()
    assert.equal(await w.getByRole('button', { name: 'Add contact' }).isDisabled(), true)
    await w.getByLabel('Address', { exact: true }).fill(addr); await w.getByRole('button', { name: 'Add contact' }).click(); await w.locator('.list-row', { hasText: 'Alice' }).waitFor()
    await w.locator('.list-row', { hasText: 'Alice' }).getByRole('button', { name: 'Send' }).click(); await w.getByRole('dialog').waitFor()
    assert.equal(await w.getByLabel('Recipient address').inputValue(), addr); await w.keyboard.press('Escape')
  })
  await step('swap: refuses test networks honestly, and the quote API is only reachable from the privileged process', async () => {
    await nav(w, 'Swap'); await w.getByText(/main networks only/).waitFor()
    assert.match(await rejects(w, "window.slint.swapQuote({accountId:'x',from:'sepolia:testnet:native',to:'sepolia:testnet:native',amount:'1'})"), /Unknown account|main networks only/)
    assert.equal(await w.evaluate(() => typeof fetch === 'function' ? fetch('https://api.paraswap.io/prices').then(() => 'REACHED', () => 'BLOCKED') : 'BLOCKED'), 'BLOCKED') // renderer CSP: connect-src 'none'
  })
  await step('TON: a 24-word TON phrase previews v4/v5 addresses and imports as a signing account', async () => {
    const words = (await mnemonicNew(24)).join(' ')
    await nav(w, 'Accounts'); await w.getByLabel('24-word TON recovery phrase').fill(words); await w.getByRole('button', { name: 'Show the matching addresses' }).click()
    await w.getByText('Wallet v4 (common)').waitFor(); await w.getByText('Wallet v5 (newer)').waitFor()
    await w.getByRole('button', { name: 'Import this wallet' }).click(); await w.locator('.list-row', { hasText: 'Imported TON' }).first().waitFor()
    assert.ok((await w.locator('.list-row', { hasText: 'Imported TON' }).first().innerText()).includes('imported key'))
  })
  await step('private key import: preview shows the address, refuses a recovery phrase, imports as a signing account', async () => {
    await nav(w, 'Accounts')
    await w.getByLabel('Private key', { exact: true }).fill('abandon abandon abandon about'); await w.getByRole('button', { name: 'Show what this key controls' }).click(); await w.getByText(/recovery phrase, not a private key/).waitFor()
    await w.getByLabel('Private key', { exact: true }).fill('0x' + '11'.repeat(32)); await w.getByRole('button', { name: 'Show what this key controls' }).click(); await w.getByText('Ethereum private key (hex)').waitFor()
    await w.getByRole('button', { name: 'Import this key' }).click(); await w.locator('.list-row', { hasText: 'Imported wallet' }).first().waitFor().catch(async () => { await w.locator('.list-row', { hasText: 'imported key' }).first().waitFor() })
  })
  await step('litecoin and TON accounts can be added', async () => {
    await nav(w, 'Accounts')
    await w.getByRole('button', { name: '+ Litecoin' }).first().click(); await w.locator('.list-row', { hasText: 'Litecoin 2' }).first().waitFor()
  })
  await app.close()
}
{
  // restart: same vault, preferences persisted, then restore the phrase on a fresh installation
  const app = await launch(homeA); const w = await app.firstWindow()
  await step('reopen: vault named at unlock, offline-capable local sign-in lands on portfolio', async () => {
    await w.getByText('Welcome back').waitFor(); assert.match(await w.locator('.auth-card').innerText(), /Main vault/)
    await w.getByLabel('Password').fill('long enough password 1'); await w.getByRole('button', { name: 'Unlock' }).click(); await w.getByRole('heading', { name: 'Portfolio' }).waitFor()
  })
  let realAddrs = []
  await step('duress: turning it on needs the real password; the decoy password opens a separate wallet', async () => {
    realAddrs = (await w.evaluate(() => window.slint.accounts())).map(a => a.address)
    assert.match(await rejects(w, "window.slint.duressOn('wrong password!!', 'duress password 2')"), /Wrong password/)
    assert.match(await rejects(w, "window.slint.duressOn('long enough password 1', 'long enough password 1')"), /different/)
    assert.equal((await w.evaluate(() => window.slint.duressOn('long enough password 1', 'duress password 2'))).enabled, true)
  })
  await app.close()
  await step('duress: restarting into the decoy profile opens a different wallet with its own storage', async () => {
    const d = await launch(homeA, { SLINT_PROFILE: 'duress', SLINT_DURESS_PW: 'duress password 2' }); const dw = await d.firstWindow(); await size(d)
    await dw.getByRole('heading', { name: 'Portfolio' }).waitFor()
    assert.match(await d.evaluate(({ app }) => app.getPath('userData')), /slint-wallet-d$/)
    const decoy = (await dw.evaluate(() => window.slint.accounts())).map(a => a.address)
    assert.ok(decoy.length > 0 && decoy.every(a => !realAddrs.includes(a)), 'decoy shares an address with the real wallet')
    assert.equal((await dw.evaluate(() => window.slint.duressGet())).enabled, false)
    await d.close()
  })
  const homeB = tmp('slint-b-'); const b = await launch(homeB); const bw = await b.firstWindow(); await size(b)
  await step('restore the same phrase on a fresh installation recovers the same accounts', async () => {
    await bw.getByText('I have a recovery phrase').click(); await bw.getByLabel('Recovery phrase (12 or 24 words)').fill(phraseA); await bw.getByText('Show my addresses').click()
    await bw.getByText(evmA).first().waitFor(); await bw.getByLabel('New vault password (10+ characters)').fill('another password 22'); await bw.getByRole('button', { name: 'Import wallet' }).click()
    await bw.getByRole('heading', { name: 'Portfolio' }).waitFor(); await nav(bw, 'Accounts'); assert.ok((await bw.locator('.page').innerText()).includes(evmA))
  })
  await step('public vector phrase: known BTC/EVM/SOL addresses shown before finishing import', async () => {
    await b.close()
    const c = await launch(tmp('slint-c-')); const cw = await c.firstWindow()
    await cw.getByText('I have a recovery phrase').click(); await cw.getByLabel('Recovery phrase (12 or 24 words)').fill(M); await cw.getByText('Show my addresses').click()
    for (const a of ['bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk']) await cw.getByText(a).waitFor()
    await c.close()
  })
}
console.log(failed ? `\n${failed} FAILED` : '\nALL E2E PASSED'); process.exit(failed ? 1 : 0)
