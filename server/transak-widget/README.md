# Card purchase link service

Transak requires a one-time widget link made by a partner server with the partner API secret. This Worker is that server. It is ~60 lines, holds the secret, and returns a link for one purchase. The wallet never sees the secret.

## Deploy (Cloudflare dashboard, no command line)
1. Cloudflare dashboard > **Workers & Pages** > **Create** > **Create Worker**, name it `slint-card`, **Deploy**, then **Edit code**.
2. Replace the code with `worker.js` from this folder, **Deploy**.
3. Worker > **Settings** > **Variables and Secrets**, add:
   * `TRANSAK_API_KEY` (text)
   * `TRANSAK_API_SECRET` (**Secret**; copy it from the Transak dashboard > Developers > API Secret > Generate. Only ever type it here.)
   * `TRANSAK_ENV` = `staging` to test, `production` for real money
   * `REFERRER_DOMAIN` = the website/app name your Transak partner account lists
4. Give the Worker an address that does not contain your Cloudflare account name (use a custom domain, not the default workers.dev address, which includes it), then put that address in `ONRAMP.endpoint` in `src/core/onramp.ts` and rebuild.

Test with `TRANSAK_ENV=staging` first (Transak's test cards move no money), then switch to `production`.

## Notes
* Anyone who knows the address can ask it for a link. A link only opens a Transak purchase page for the address in it, so there is nothing to steal; the cost is Transak API calls. Add a Cloudflare rate-limit rule if it is abused.
* Transak's keys are per environment (staging and production differ). Use the matching key and secret for `TRANSAK_ENV`.
* If you rotate the secret in Transak, update it here.
