-- Slint usernames. Run this in a NEW Supabase project that is used for nothing else (the SQL editor, once; every statement is re-runnable).
-- It is deliberately separate from any other project: it holds only public information people chose to publish.
--
-- Security model: the app never holds a server secret. Anyone can READ profiles (anon key, row level security allows select only).
-- Every WRITE goes through the `handles` edge function, which checks an ed25519 signature made by a key derived from the person's
-- recovery phrase, then writes with the service role. Each profile row stores the signed request that created it (`proof`) so apps can
-- re-verify what they read.

create table if not exists profiles (
  handle     text primary key check (handle ~ '^[a-z][a-z0-9_]{2,19}$'),
  pubkey     text not null unique check (pubkey ~ '^[0-9a-f]{64}$'),
  display    text not null default '' check (char_length(display) <= 32),
  bio        text not null default '' check (char_length(bio) <= 160),
  addresses  jsonb not null default '[]'::jsonb check (jsonb_typeof(addresses) = 'array' and jsonb_array_length(addresses) <= 10),
  proof      jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Replay protection and rate limiting. Never readable by the public.
create table if not exists used_nonces (
  nonce      text primary key,
  pubkey     text not null,
  op         text not null,
  created_at timestamptz not null default now()
);
create index if not exists used_nonces_pubkey_time on used_nonces (pubkey, created_at desc);

alter table profiles enable row level security;
alter table used_nonces enable row level security;

drop policy if exists "anyone can read profiles" on profiles;
create policy "anyone can read profiles" on profiles for select to anon, authenticated using (true);
-- No insert/update/delete policies on profiles and none at all on used_nonces: only the edge function (service role) can write.
revoke all on profiles from anon, authenticated;
grant select on profiles to anon, authenticated;
revoke all on used_nonces from anon, authenticated;

-- Old nonces are only needed for the 5 minute signing window. Run occasionally (or schedule with pg_cron):
--   delete from used_nonces where created_at < now() - interval '2 days';
