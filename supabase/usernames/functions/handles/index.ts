// Supabase edge function: the only writer to `profiles`. Deploy with:  supabase functions deploy handles
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to edge functions automatically; nothing is configured by hand.
// @ts-nocheck (Deno runtime; type-checked by the Supabase CLI, not by the app's tsconfig)
import { createClient } from '@supabase/supabase-js'
import { handle, type Db, type Row } from './logic.ts'

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

const db: Db = {
  async byHandle(h) { const { data } = await sb.from('profiles').select('*').eq('handle', h).maybeSingle(); return (data as Row | null) ?? null },
  async byPubkey(pk) { const { data } = await sb.from('profiles').select('*').eq('pubkey', pk).maybeSingle(); return (data as Row | null) ?? null },
  async insert(r) { const { error } = await sb.from('profiles').insert(r); if (error) throw new Error(error.message) },
  async update(h, patch) { const { error } = await sb.from('profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('handle', h); if (error) throw new Error(error.message) },
  async remove(h) { const { error } = await sb.from('profiles').delete().eq('handle', h); if (error) throw new Error(error.message) },
  async useNonce(nonce, pubkey, op) { const { error } = await sb.from('used_nonces').insert({ nonce, pubkey, op }); return !error },
  async countOps(pubkey, sinceMs, ops) {
    let q = sb.from('used_nonces').select('nonce', { count: 'exact', head: true }).eq('pubkey', pubkey).gte('created_at', new Date(Date.now() - sinceMs).toISOString())
    if (ops) q = q.in('op', ops)
    const { count } = await q; return count ?? 0
  }
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'POST only' }), { status: 405, headers: { 'content-type': 'application/json' } })
  let body: unknown; try { body = await req.json() } catch { return new Response(JSON.stringify({ error: 'malformed request' }), { status: 400, headers: { 'content-type': 'application/json' } }) }
  const r = await handle(db, body as never)
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
})
