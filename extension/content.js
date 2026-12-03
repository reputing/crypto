/* Isolated-world relay. The page's origin is NOT taken from the message: the background reads it from the browser. */
window.addEventListener('message', async ev => {
  if (ev.source !== window || ev.origin !== window.location.origin) return
  const d = ev.data
  if (!d || d.target !== 'slint-content' || typeof d.id !== 'string' || typeof d.method !== 'string') return
  let reply
  try { reply = await chrome.runtime.sendMessage({ type: 'rpc', method: d.method, params: d.params }) }
  catch (e) { reply = { error: { code: 4900, message: 'Slint extension is unavailable: ' + (e && e.message) } } }
  window.postMessage({ target: 'slint-inpage', id: d.id, ...(reply || { error: { code: 4900, message: 'No response from Slint' } }) }, window.location.origin)
})
chrome.runtime.onMessage.addListener(m => {
  if (m && m.type === 'evt' && m.evt && typeof m.evt.name === 'string' && (!m.origin || m.origin === window.location.origin)) window.postMessage({ target: 'slint-inpage', evt: m.evt }, window.location.origin)
})
