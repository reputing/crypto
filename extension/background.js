/* Slint extension service worker: holds the authenticated loopback connection to the desktop app and relays requests.
   It stores a pairing token and nothing else. No keys, no signing. */
const PORT_MIN = 17673, PORT_SPAN = 10
let ws = null, ready = false, attempt = 0, retryTimer = null, keepalive = null, lastClose = null
const waiting = new Map()
let seq = 0

const getPair = async () => (await chrome.storage.local.get('pair')).pair || null
const state = async () => { const p = await getPair(); return { paired: !!p, connected: ready, port: p && p.port, reason: lastClose } }

function failAll(code, message) { for (const [id, w] of waiting) { w.resolve({ error: { code, message } }); waiting.delete(id) } }

async function connect() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return
  const pair = await getPair(); if (!pair) return
  const port = attempt === 0 ? pair.port : PORT_MIN + ((attempt - 1) % PORT_SPAN)
  try { ws = new WebSocket('ws://127.0.0.1:' + port) } catch { return schedule() }
  const sock = ws
  sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', token: pair.token }))
  sock.onmessage = e => {
    let m; try { m = JSON.parse(e.data) } catch { return }
    if (m.t === 'ready') { ready = true; attempt = 0; lastClose = null; clearInterval(keepalive); keepalive = setInterval(() => { try { sock.send('{"t":"ping"}') } catch {} }, 20000); return }
    if (m.t === 'res') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w.resolve(m.error ? { error: m.error } : { result: m.result }) } return }
    if (m.t === 'evt') broadcast(m)
  }
  sock.onclose = ev => {
    if (ws === sock) { ws = null; ready = false; clearInterval(keepalive) }
    failAll(4900, 'Slint desktop app disconnected')
    if (ev.code === 4401) { lastClose = 'pairing-invalid'; return }   // do not hammer with a bad token
    lastClose = lastClose || 'offline'; schedule()
  }
  sock.onerror = () => {}
}
function schedule() { clearTimeout(retryTimer); attempt++; retryTimer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempt, 5), 20000)) }

async function broadcast(m) {
  // Tab URLs are not readable without a broad permission, so every tab's content script gets the event and
  // drops it unless it belongs to the target origin. The event carries only an address/chain id.
  const tabs = await chrome.tabs.query({})
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'evt', origin: m.origin || null, evt: { name: m.name, data: m.data } }).catch(() => {})
}

async function rpc(msg, sender) {
  // only content scripts of THIS extension, running in a real tab frame, may submit page requests
  if (sender.id !== chrome.runtime.id || !sender.tab) return { error: { code: 4100, message: 'Unauthorized sender' } }
  const origin = sender.origin || (sender.url && new URL(sender.url).origin)   // from the browser, not from the page
  if (!origin || origin === 'null') return { error: { code: -32602, message: 'This page has no usable origin' } }
  if (!(await getPair())) return { error: { code: 4100, message: 'Slint extension is not paired. Open the Slint extension and paste the pairing code from the desktop app.' } }
  await connect()
  for (let i = 0; i < 30 && !ready && !(ws === null && lastClose === 'pairing-invalid'); i++) await new Promise(r => setTimeout(r, 100))
  if (!ready) return { error: { code: 4100, message: lastClose === 'pairing-invalid' ? 'Pairing is no longer valid. Pair again from the Slint desktop app.' : 'The Slint desktop app is not running. Open Slint and try again.' } }
  return new Promise(resolve => {
    const id = 'r' + (++seq) + Math.random().toString(36).slice(2)
    waiting.set(id, { resolve })
    ws.send(JSON.stringify({ t: 'req', id, origin, method: msg.method, params: msg.params }))
  })
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || typeof msg.type !== 'string') return false
  const fromPage = sender.id === chrome.runtime.id && sender.url && sender.url.startsWith(chrome.runtime.getURL(''))
  if (msg.type === 'rpc') { rpc(msg, sender).then(send); return true }
  if (!fromPage) return false   // popup-only operations
  if (msg.type === 'status') { connect(); state().then(send); return true }
  if (msg.type === 'pair') {
    const m = /^slint1\.(\d{2,5})\.([A-Za-z0-9_-]{40,})$/.exec(String(msg.code || '').trim())
    if (!m) { send({ error: 'That is not a Slint pairing code. Copy it from Slint > Connections.' }); return false }
    chrome.storage.local.set({ pair: { port: Number(m[1]), token: m[2] } }).then(async () => { if (ws) ws.close(); attempt = 0; lastClose = null; await connect(); for (let i = 0; i < 30 && !ready && lastClose !== 'pairing-invalid'; i++) await new Promise(r => setTimeout(r, 100)); send(await state()) })
    return true
  }
  if (msg.type === 'unpair') { chrome.storage.local.remove('pair').then(() => { if (ws) ws.close(); ready = false; send({ paired: false, connected: false }) }); return true }
  return false
})
chrome.runtime.onStartup.addListener(connect)
chrome.runtime.onInstalled.addListener(connect)
connect()
