# Slint

Self-custodial desktop wallet (Electron + React + TypeScript) with a Kuro cotton-candy glass identity.
Standalone app: appId `rip.kuro.slint`, storage `<appData>/slint-wallet`, own preload bridge, no remote content.

![portfolio](docs/screenshots/01-portfolio-blackberry-1164x759.png)

## Commands
```bash
npm install
npm run dev            # development
npm run build          # bundle main / preload / renderer into out/
npm run preview:ui     # launch the isolated design-preview fixture (separate storage, wallet ops disabled)
npm test               # unit tests (vectors, vault, send service, price provider)
npm run test:live      # REAL-network tests (public RPCs, ccxt exchanges). Separate from mocked tests
npm run verify:tokens  # checks every registry token address + decimals on live chains
npm run test:e2e       # drives the built Electron app (needs xvfb on headless Linux)
npm run test:all       # everything above
npm run package        # unpacked build for this OS into dist/
npm run dist           # installers for this OS (AppImage/deb, dmg, nsis)
```
Run the e2e suite against a packaged build: `SLINT_BIN=dist/linux-unpacked/slint xvfb-run -a node e2e/app.mjs`.
`.env.example` lists the (non-secret) development switches. Docs: [architecture + threat model](docs/ARCHITECTURE.md), [recovery](docs/RECOVERY.md), [providers](docs/PROVIDERS.md), [release checklist](docs/RELEASE_CHECKLIST.md).

## Windows installer and browser extension
```bash
npm run dist:win     # Slint-Setup-<version>-x64.exe (NSIS), cross-buildable from Linux/macOS, no wine needed
npm run pack:ext     # dist/slint-extension-<version>.zip
npm run test:ext     # real Chromium + extension + desktop app end-to-end (needs xvfb)
```
* **Installer:** themed NSIS wizard (Slint logo, plum artwork, a "before you install" notice, finish page with *Open Slint* and *Show the browser extension folder*), per-user install with a choice of folder, desktop and Start Menu shortcuts, clean uninstaller that **keeps your vault**. The icon and version info are embedded without wine (`scripts/after-pack.cjs`). **It is unsigned** (SmartScreen will warn) and was cross-built on Linux: its pages could not be run here, so it has *not* been launched on Windows. `.github/workflows/windows.yml` builds and smoke-tests it on a real Windows runner.
* **Extension:** a Phantom-style provider for Chromium browsers that relays to the desktop wallet; keys never enter the browser. See [docs/EXTENSION.md](docs/EXTENSION.md) for the support matrix and security model.

## Capability table
Legend: **L** locally tested (mocked/unit) · **N** tested against real public nodes/APIs (read-only unless stated) · **T** transaction broadcast verified on a testnet · **-** not implemented.

| Area | Implemented | Verified |
|---|---|---|
| Encrypted vault (scrypt + XChaCha20-Poly1305, AAD header, atomic writes, backup fallback) | yes | L, e2e |
| Create (phrase + confirm words), import (+BIP39 passphrase, address preview), unlock, lock, idle lock, OS lock/suspend lock, reveal with fresh password, change password, recover into new vault | yes | L, e2e incl. restore on a fresh install and packaged build |
| Derivation: BTC BIP84, EVM BIP44, Solana SLIP-10 | yes | L (public vectors) |
| Balances: BTC, ETH, SOL + 31 verified ERC-20 / SPL / Token-2022 tokens (USDC, USDT, DAI, PYUSD, WBTC, ...), unverified SPL quarantined | yes | N |
| Prices + 24h change + asset market history via ccxt (fallback chain), never zero when unknown | yes | L, N |
| Portfolio value history | local snapshots recorded while the app is open (no fake history) | L, e2e |
| Activity: Bitcoin + Solana chain history, local sends with hash reconcile | yes | N (Bitcoin parsing), L (reconcile) |
| Ethereum incoming history | **-** (needs an indexer) | |
| **Send ETH / ERC-20** (prepare -> frozen review -> single confirm -> sign -> broadcast -> reconcile) | yes | L (24 tests incl. duplicate confirm, expiry, stale nonce, lock, timeout), N (prepare + refusal on live Sepolia); **no real broadcast yet (needs a funded Sepolia account)** |
| Send Bitcoin / Solana | **-** (dialog says so) | |
| **Browser extension + dapp connections (EVM)**: connect, switch chain, `personal_sign`, typed data, `eth_sendTransaction`, sessions, disconnect | yes | L (14 tests), real Chromium e2e (16 steps incl. packaged Linux build); **no real broadcast** |
| WalletConnect, Solana/Bitcoin dapp providers, Firefox/Safari, swap, collectibles, contacts, hardware wallets, biometric unlock, auto-update, code signing/notarization | **-** | |
| Packaging | Linux unpacked build launched and e2e-tested (incl. extension). Windows NSIS installer built (unsigned, **not run on Windows**). macOS not built | |

## Design
Built from the supplied reference at 1164x759: glass panels with a lifted rim that curves into a clasp, a hanging coin-purse charm, a measured balance-history chart, asset and activity rows. Fixture data for the preview reproduces its numbers and dates exactly; it is isolated from real wallets (`SLINT_PREVIEW`). Two themes (Blackberry satin, Cotton candy), an accent colour, glass blur/opacity, corner style, density, text size, motion, chart style, fiat currency, artwork toggles and a re-orderable, auto-hiding sidebar are all configurable on the Customize page.

Screenshots (`docs/screenshots/`): `01`-`03` blackberry at 1164x759 / 1440x900 / 720x560, `04`-`05` cotton candy, `10`-`17` real-mode pages and dialogs from the test phrase.

### Remaining visual differences from the reference
* The reference's x-axis labels are spaced slightly inconsistently with its own line (about 21.5 px/day against 23 px/day for the data). Slint places labels at true positions, so labels differ by up to ~14 px at the far right.
* The clasp and charm are hand-built vectors, close in silhouette and palette but not pixel-identical to the reference artwork.
* Satin folds are a vector approximation; mean per-pixel difference against the reference is ~32/765 (almost all anti-aliased text and the chart stroke); panel body colours are within ~8 units.
* Slint adds, where the reference has none: a refresh button (hidden in preview), a "Test network" pill on testnet, and a sidebar that appears only when you touch the left edge or press Ctrl+B.

## Honest status
Slint has not had an independent security audit. Do not use it for substantial funds until the items in the release checklist are done.
