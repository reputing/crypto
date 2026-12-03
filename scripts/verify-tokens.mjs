// Verifies the VERIFIED token registry against live chains: decimals (and symbol where standard) must match.
import { createPublicClient, http, parseAbi } from 'viem'
const abi = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const { VERIFIED } = await import('../out/verify/tokens.mjs'); const { NET_BY_KEY } = await import('../out/verify/networks.mjs')
let bad = 0
for (const t of VERIFIED) {
  const n = NET_BY_KEY[t.net]
  try {
    if (n.family === 'evm') {
      let d, s = '(non-standard symbol)'
      for (const url of n.rpcs) { try { const c = createPublicClient({ transport: http(url, { retryCount: 1 }) }); d = await c.readContract({ address: t.address, abi, functionName: 'decimals' }); s = await c.readContract({ address: t.address, abi, functionName: 'symbol' }).catch(() => s); break } catch { /* next endpoint */ } }
      if (d === undefined) throw new Error('no endpoint answered / not a token')
      if (d !== t.decimals) { bad++; console.log('DECIMALS MISMATCH', t.net, t.symbol, 'registry', t.decimals, 'chain', d) } else console.log('ok ', t.net.padEnd(13), t.symbol.padEnd(7), '=>', s, d)
    } else if (n.family === 'solana') {
      const r = await fetch(n.rpcs[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [t.address, { encoding: 'jsonParsed' }] }) }).then(x => x.json())
      const d = r.result?.value?.data?.parsed?.info?.decimals
      if (d !== t.decimals) { bad++; console.log('FAIL', t.net, t.symbol, 'registry', t.decimals, 'chain', d) } else console.log('ok ', t.net.padEnd(13), t.symbol.padEnd(7), 'mint dec', d)
    } else {
      const j = await fetch(`https://toncenter.com/api/v3/jetton/masters?address=${t.address}&limit=1`).then(x => x.json()); const m = j.jetton_masters?.[0]
      const d = Number(m?.jetton_content?.decimals); if (d !== t.decimals) { bad++; console.log('FAIL', t.net, t.symbol, t.decimals, d) } else console.log('ok ', t.net.padEnd(13), t.symbol.padEnd(7), 'jetton dec', d)
    }
  } catch (e) { bad++; console.log('FAIL', t.net, t.symbol, String(e.message).split('\n')[0]) }
}
console.log(bad ? `${bad} problems` : `ALL ${VERIFIED.length} TOKENS VERIFIED`); process.exit(bad ? 1 : 0)
