const $ = id => document.getElementById(id)
const ask = m => chrome.runtime.sendMessage(m)
function render(s) {
  const st = $('status'); $('err').textContent = ''
  $('pairForm').hidden = !!(s && s.paired && s.reason !== 'pairing-invalid'); $('unpair').hidden = !(s && s.paired)
  if (!s || !s.paired) { st.className = ''; st.innerHTML = '<b>Not paired</b>Pair this browser with the Slint desktop app to continue.'; return }
  if (s.connected) { st.className = 'ok'; st.innerHTML = '<b>Connected to Slint</b>Websites can ask your wallet for approval.'; return }
  if (s.reason === 'pairing-invalid') { st.className = 'bad'; st.innerHTML = '<b>Pairing expired</b>Create a new pairing code in Slint and pair again.'; return }
  st.className = 'bad'; st.innerHTML = '<b>Slint is not running</b>Open the Slint desktop app. This page updates when it connects.'
}
async function refresh() { render(await ask({ type: 'status' })) }
$('pairForm').addEventListener('submit', async e => {
  e.preventDefault(); $('pairBtn').disabled = true
  const r = await ask({ type: 'pair', code: $('code').value })
  $('pairBtn').disabled = false
  if (r && r.error) { $('err').textContent = r.error; return }
  $('code').value = ''; render(r)
})
$('unpair').addEventListener('click', async () => { render(await ask({ type: 'unpair' })) })
refresh(); setInterval(refresh, 2000)
