# Slint

Self-custodial desktop wallet (Electron + React + TypeScript) with its own Kuro-flavoured identity.
Standalone app: own appId (`rip.kuro.slint`), own storage dir (`<appData>/slint-wallet`), own preload bridge.

## Commands
```bash
npm install
npm test            # unit tests (vectors, vault, service)
npm run dev         # run in development
npm run build       # bundle main/preload/renderer into out/
npm run package     # unpacked build for this OS into dist/
npm run dist        # installers for this OS (AppImage/deb, dmg, nsis)
npm run test:e2e    # drives the built Electron app (needs xvfb on headless Linux)
```
For a packaged build: `SLINT_BIN=dist/linux-unpacked/slint xvfb-run -a node e2e/smoke.mjs`.

## Status (honest capability table)
| Area | Implemented | Locally tested | Testnet verified |
|---|---|---|---|
| Encrypted vault (scrypt N=2^17 + XChaCha20-Poly1305, AAD-bound header, atomic writes, .bak fallback) | yes | yes | n/a |
| Create (phrase + confirm words + password), import w/ BIP39 passphrase + address preview, unlock, lock, idle lock, OS lock/suspend lock | yes | yes (unit + packaged e2e) | n/a |
| Reveal phrase with fresh password, change password, forgot-password recovery into new vault (old vault kept aside) | yes | yes | n/a |
| Address derivation BTC (BIP84), EVM (BIP44), Solana (SLIP-10) | yes | yes, public vectors | n/a |
| Receive screen (QR + copy, network named) | yes | e2e | n/a |
| Additional accounts, rename, reorder (service level), watch-only (service level, no UI yet) | partial | partial | n/a |
| Balances, prices, activity, fees | **not yet** | - | - |
| Send / sign / broadcast (BTC, EVM, SOL) | **not yet** | - | - |
| Dapp connections (WalletConnect), swap, collectibles, contacts, hardware | **not yet** | - | - |
| Installers on Windows/macOS, code signing, notarization, auto-update | **not yet** (config only) | - | - |

## Architecture (short)
- **Separate app.** kirari's desktop shell loads remote kuro.rip pages (profiles, chat, custom HTML), which must never share a context with a wallet bridge. Slint loads only its own bundled renderer (`file://`), with no remote content.
- **Privileged process** (`src/main`): owns the vault and keys (`WalletService`). Every call re-checks session state; idle timer, OS lock and suspend lock live here, not in the renderer.
- **Renderer**: sandboxed, contextIsolation, no Node, CSP (`connect-src 'none'` in packaged builds). Navigation, popups, webviews and permissions are denied.
- **Bridge** (`src/preload`): fixed allow-list of typed calls; main validates the sender frame. No generic invoke, no filesystem, no "sign these bytes".
- **Vault** (`src/core`): scrypt (N=2^17,r=8,p=1, 32-byte salt) + XChaCha20-Poly1305 (24-byte random nonce) via noble libraries; version/KDF params authenticated as AAD; write temp + fsync + verify-decrypt + rename; previous file kept as `.bak`; a read error never creates an empty wallet.
- **Recovery** restores HD accounts only. Names, order, preferences and watch-only entries are inside the vault file and are not recoverable from the phrase alone.

## Known gaps / what a compromised host can do
A compromised OS can read process memory while unlocked and keylog the password. Biometric unlock is not implemented. No security audit has been done; do not use for substantial funds.
Fonts (Figtree, Darumadrop One) and the Kuro bow wordmark are not yet bundled; the UI falls back to system fonts.
