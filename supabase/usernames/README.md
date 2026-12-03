# Slint usernames: backend setup (about 10 minutes, once)

Usernames live in their **own Supabase project**, separate from anything else you run. It stores only what people chose to publish
(a handle, a display name, a bio, a few public addresses). Money and keys are never involved.

## How it is safe

- The app never holds a server secret. The only values compiled into it are the project URL and the **anon** key, both public by design.
- The anon key can **only read** `profiles` (row level security, see `schema.sql`). Nothing else is readable or writable with it.
- Every change (claim, update, release) is a request **signed with an ed25519 key derived from the person's recovery phrase**. The
  `handles` edge function checks the signature, a 5 minute clock window, a one-time nonce (replay protection) and rate limits, then
  writes with the service role (which only exists inside Supabase).
- Each profile row stores the signed request that made it (`proof`). The app re-verifies it on every read, so even a compromised
  database cannot put a different tip address into someone's profile. At worst it can hide a profile or serve an old version.
- Apps remember each followed person's key and warn if a name is released and re-claimed by someone else.

## Steps

1. Create a new project at supabase.com (free tier is fine). Do not reuse an existing one.
2. SQL editor: paste and run `supabase/usernames/schema.sql`.
3. Deploy the function (Supabase CLI, from the repo root):
   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   supabase functions deploy handles --project-ref <your-project-ref> --import-map supabase/usernames/functions/handles/deno.json
   ```
   (Leave JWT verification on. The app sends the anon key as the bearer token.)
4. Put the project URL and anon key in `src/shared/handles-config.ts` and rebuild. Until then the People page says usernames are not switched on.
5. Optional housekeeping, monthly: `delete from used_nonces where created_at < now() - interval '2 days';`

## Known limits

- Names are first come, first served and tied to a recovery phrase. Losing the phrase loses the name; there is no recovery.
- There is no per-IP limit (edge functions cannot see a trustworthy IP cheaply), so someone could mass-claim names with throwaway
  phrases. If that happens, add Cloudflare Turnstile or a per-IP table to the function.
- Following is private and stored only on the person's computer.
