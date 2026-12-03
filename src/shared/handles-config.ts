/**
 * Where usernames live: a Supabase project used for NOTHING else (see supabase/usernames/README.md).
 * Both values are public by design (the anon key can only read profiles; every write needs a signature from your recovery phrase),
 * so it is safe to commit them. Leave them empty and the People page says usernames are not switched on in this build.
 */
export const HANDLES = {
  url: '' as string,     // <- e.g. 'https://abcdefgh.supabase.co'
  anonKey: '' as string  // <- the project's anon / publishable key
}
