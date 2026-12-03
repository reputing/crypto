# Slint architecture and threat model

## Decisions
1. **A dedicated app, not a tab in the Kuro desktop shell.** The existing Kuro desktop app (`reputing/kirari/desktop`) loads remote kuro.rip pages: member profiles, themes, chat and user-authored HTML. Nothing like that may share a context with a wallet bridge. Slint has its own appId (`rip.kuro.slint`), its own storage directory (`<appData>/slint-wallet`), its own preload API, and loads only its bundled renderer. Reviewed design assets (the approved Kuro cat art) are copied in; no remote content is ever rendered.
2. **Privileged process owns everything sensitive.** Vault, keys, signing, and *all* network access live in `src/main` + `src/core`. The renderer's CSP is `connect-src 'none'`: it cannot reach the internet at all.
3. **Small replaceable providers.** RPC/indexer/price access is behind adapters in `src/core/providers`, so a provider can be swapped without touching signing.

## Trust boundary
```
 renderer (sandboxed, no node, CSP connect-src none)   <- untrusted: token metadata, RPC data, QR, user input
        |  typed preload bridge (28 named calls, no generic invoke)
 main process: sender check -> zod validation -> session check -> handler
        |-- WalletService  (vault, session, idle/OS-lock timers)
        |-- SendService    (prepare -> frozen review -> single confirm -> sign -> broadcast)
        |-- PortfolioService / ActivityService (read-only providers: public RPC, esplora, ccxt)
```
* **Window:** `sandbox`, `contextIsolation`, no `nodeIntegration`, `webviewTag: false`, popups denied, navigation blocked, all permission requests denied, production CSP header. Frameless; the drag region is the title strip and the controls are explicitly `no-drag`.
* **IPC:** each channel is in `src/main/ipc.ts`; `buildApi` is typed against that list, so adding a channel without a handler (or the reverse) fails the build. Every call checks that the sender is the app's own main frame, validates arguments with zod, and re-checks the unlocked session *in the privileged process* (a stale unlocked screen cannot sign).
* **Explorer links** open only for HTTPS hosts on a fixed explorer allow-list.
* **Preview mode** (`SLINT_PREVIEW`) uses a separate storage dir and every wallet-touching handler throws `PREVIEW_MODE`. The fixture lives in the renderer and is never mixed with wallet state.

## Browser extension bridge
`src/main/bridge.ts` (loopback WebSocket, extension-Origin check, hashed pairing token, rate limit) -> `src/main/dapp.ts` (sessions, approval queue, request decoding, frozen-payload signing). The extension (`extension/`) is a relay with no keys; the page origin is read by the browser, never trusted from the page. Full model and residual risks: [EXTENSION.md](EXTENSION.md).

## Vault
* scrypt (N=2^17, r=8, p=1, 32-byte per-vault salt) -> 32-byte key; XChaCha20-Poly1305 with a fresh 24-byte nonce per write; the header (version + KDF params + salt) is authenticated as associated data. Parameters are bounded on read so a tampered file cannot force absurd work.
* Atomic write: temp file, fsync, **verify it decrypts**, keep the previous file as `.bak`, rename. A damaged main file falls back to the backup; a read error never creates an empty wallet. "Forgot password" recovers into a *new* vault and moves the old files aside (`*.replaced-<time>`), never deleting them.

## Signing
* `prepare` builds the transaction in the privileged process (nonce, EIP-1559 fees, gas estimate, simulation) and stores a **frozen** copy. The renderer only ever holds a review id.
* `confirm` flips the review to `submitting` synchronously (duplicate IPC delivery or a double-click cannot sign twice), re-checks expiry, session, balance and nonce, signs the stored payload, **persists a `pending` record before broadcast**, then broadcasts. If broadcast fails ambiguously the hash is looked up; if still unknown it is marked `unknown` and reconciled later by hash. It is never silently resent.
* Reviews are invalidated on lock. Watch-only accounts cannot sign. Amounts are integer base units (`bigint`) end to end.

## External data
Treated as untrusted: RPC responses (parsed defensively, amounts as `bigint`), token symbols (only a curated registry is shown as verified; unknown SPL mints are quarantined as *unverified*, unpriced and excluded from totals), prices (a missing price is "unavailable", never zero; totals are lower bounds and labelled so). Token artwork is local monograms/vector marks only; no remote images.

## Providers
| Need | Adapter | Notes |
|---|---|---|
| EVM | viem over public RPC (publicnode) | multicall for token balances |
| Bitcoin | esplora API (mempool.space, testnet4) | balances + tx history |
| Solana | JSON-RPC (api.mainnet-beta / devnet) | SOL + SPL + Token-2022 |
| Prices + market history | **ccxt** public endpoints, fallback order kraken -> bitstamp -> coinbase -> okx -> kucoin | no keys; Binance/Bybit omitted (geo-blocked in many regions) |

## What a compromised host can still do
Read process memory and keystrokes while the wallet is unlocked; replace the app binary; read the encrypted vault file (offline password guessing is slowed by scrypt, not prevented). Providers see your IP and the public addresses you query. **No claim of audit, hardware-backed storage, or "secure enclave" is made.**

## Known hardening gaps (see RELEASE_CHECKLIST.md)
* `ccxt` (a large third-party dependency, ~73 MB) runs in the main process next to the vault. It only does public market-data requests, but a compromised dependency would share the process with key material. Move price/history fetching to a utility process (no vault access) before recommending the wallet for real funds, and pin/audit the lockfile.
* Custom RPC endpoints are not implemented yet (the defaults are hard-coded).

## Multi-chain sending, swaps and updates (privileged process only)
* `src/main/send.ts` is one state machine for every chain (`ready -> submitting -> done/invalid` flipped synchronously, review expiry, lock invalidation, pending record written **before** broadcast, ambiguous broadcast = `unknown`, never a blind resend). Chain specifics live in `src/main/send-adapters.ts` (EVM, UTXO, Solana, TON, EVM replace-by-fee). Chain I/O is injectable (`Ports`) so the whole flow is tested without a network.
* Builders in `src/core/chains/*` are pure and are cross-checked in tests against independent decoders (`@scure/btc-signer`, `@solana/kit`, `@ton/core`).
* `src/main/swap.ts` + `src/core/providers/paraswap.ts`: quote -> build -> **decode and verify the calldata** (only Augustus v6.2, exact tokens/amount/recipient, minimum received) -> review -> sequential steps (approve, swap, optional fee transfer after a successful swap). The swap API is treated as untrusted.
* `src/main/updater.ts`: electron-updater behind a user-controlled flow (check, download on request, install on request). Network access for all of this stays in the main process; the renderer still has `connect-src 'none'`.
* New IPC entries are added only through `CHANNELS` in `src/main/ipc.ts`, `buildApi` and zod schemas; the e2e suite asserts the exact bridge surface.
