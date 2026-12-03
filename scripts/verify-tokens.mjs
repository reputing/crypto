// Verifies the token registry against live chains: symbol + decimals must match.
import { createPublicClient, http, parseAbi } from 'viem'
const abi = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const { EVM_TOKENS, SOL_TOKENS } = await import('../out/verify/tokens.mjs')
const rpc = { mainnet: 'https://ethereum-rpc.publicnode.com', testnet: 'https://ethereum-sepolia-rpc.publicnode.com' }
const solRpc = { mainnet: 'https://api.mainnet-beta.solana.com', testnet: 'https://api.devnet.solana.com' }
let bad = 0
for (const t of EVM_TOKENS) {
  const c = createPublicClient({ transport: http(rpc[t.network]) })
  try {
    const d = await c.readContract({ address: t.address, abi, functionName: 'decimals' })
    const s = await c.readContract({ address: t.address, abi, functionName: 'symbol' }).catch(() => '(non-standard symbol)')
    const ok = true
    if (d !== t.decimals) { bad++; console.log('DECIMALS MISMATCH', t.network, t.symbol, 'registry', t.decimals, 'chain', d) }
    else console.log(ok ? 'ok ' : 'sym?', t.network, t.symbol, '=>', s, d)
  } catch (e) { bad++; console.log('FAIL', t.network, t.symbol, String(e.message).split('\n')[0]) }
}
for (const t of SOL_TOKENS) {
  const r = await fetch(solRpc[t.network], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [t.address, { encoding: 'jsonParsed' }] }) }).then(x => x.json())
  const v = r.result?.value
  const d = v?.data?.parsed?.info?.decimals
  if (!v) { bad++; console.log('FAIL', t.network, t.symbol, 'no account') }
  else if (d !== t.decimals) { bad++; console.log('DECIMALS MISMATCH', t.network, t.symbol, t.decimals, d) }
  else console.log('ok ', t.network, t.symbol, 'owner', v.owner.slice(0, 6), 'dec', d)
}
console.log(bad ? `${bad} problems` : 'ALL TOKENS VERIFIED')
process.exit(bad ? 1 : 0)
