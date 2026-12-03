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

## Windows installer, downloads and updates
```bash
npm run dist:win     # installer + web installer + zip + update feed (see docs/RELEASES.md); cross-buildable, no wine needed
npm run pack:ext     # dist/slint-extension-<version>.zip
npm run test:ext     # real Chromium + extension + desktop app end-to-end (needs xvfb)
```
* **Release set** (`git tag vX.Y.Z` -> `.github/workflows/release.yml`): full installer, ~1 MB web installer (downloads the app from the release), zip, extension zip, `latest.yml` update feed and `SHA256SUMS.txt`. [`docs/index.html`](docs/index.html) is a download page that finds the latest release (enable Pages from `/docs`). Details and honest limits: [docs/RELEASES.md](docs/RELEASES.md).
* **Updates:** Security -> Updates. Checks on start (switchable), but never downloads or installs until you press the button.
* **Installer:** themed NSIS wizard (Slint logo, plum artwork, a "before you install" notice, finish page with *Open Slint* and *Show the browser extension folder*), per-user install with a choice of folder, shortcuts, clean uninstaller that **keeps your vault**. **Unsigned** (SmartScreen will warn). Cross-built on Linux, where its pages could not be run: it has *not* been launched on Windows by this project's tooling; the release workflow smoke-tests the silent install on `windows-latest`.
* **Extension:** a Phantom-style provider for Chromium browsers that relays to the desktop wallet; keys never enter the browser. See [docs/EXTENSION.md](docs/EXTENSION.md).

## Capability table
Legend: **L** locally tested (mocked/unit) · **N** tested against real public nodes/APIs (read-only unless stated) · **T** transaction broadcast verified on a testnet · **-** not implemented. **No transaction has been broadcast to a real network by this project's tests.**

| Area | Implemented | Verified |
|---|---|---|
| Encrypted vault (scrypt + XChaCha20-Poly1305), create/import/unlock/lock/recover, reveal with fresh password | yes | L, e2e (incl. restore on a fresh install and packaged build) |
| Networks: Ethereum, Base, Optimism, Arbitrum, Polygon, BNB Chain, Avalanche, Sepolia, Base Sepolia, Bitcoin, Litecoin, Solana, TON (+ test networks) with a per-network picker | yes | L, N |
| Derivation: BTC/LTC BIP84, EVM BIP44, Solana SLIP-10, TON (v4r2 / v5r1) | yes | L (public vectors) |
| Verified tokens (USDC, USDT, DAI, WBTC, ...) identified by network + contract, **unverified** public-list tokens shown separately and never counted in totals, custom token import | yes | N (`npm run verify:tokens` checks every address and decimals on chain) |
| TON jettons (e.g. a wETH sent to a TON address) shown, receivable notifications, sendable | yes | L, N (read) |
| Reliability: endpoint pools with failover, last-known-good balances shown instantly, stale flags, offline banner, auto-retry | yes | L, N (failover with a dead endpoint, outage with cache) |
| Incoming-funds detection (in-app toast + OS notification), EVM history incl. detected deposits | yes | L |
| Wrong-network address blocking in Send and the address book | yes | L, e2e |
| Prices + 24h change + history via ccxt, local portfolio snapshots | yes | L, N |
| **Send** ETH/ERC-20 on every EVM network, BTC/LTC (SegWit, fee speed, RBF), SOL/SPL/Token-2022 (creates the recipient token account, shows rent), TON/jettons (comment, v4r2/v5r1): prepare -> frozen review -> single confirm -> sign -> broadcast -> reconcile | yes | L (builders cross-checked against independent decoders; 50+ service tests: duplicate confirm, expiry, changed coins/nonce/seqno, lock, ambiguous broadcast); **never broadcast for real** |
| Move funds between your own accounts, copyable transaction link, EVM speed-up / cancel | yes | L |
| **Swap** (EVM main networks via Velora/ParaSwap): exact-amount approval, calldata decoded and checked against the review, minimum received enforced by the contract, optional Slint fee disclosed as a separate transfer after the swap succeeds ([docs/FEES.md](docs/FEES.md)) | yes | L, N (real quotes and calldata on Ethereum, Base, Arbitrum); **never executed with funds** |
| **TON swap** (Toncoin <-> jettons, jetton <-> jetton via STON.fi): scam / no-liquidity tokens refused, the SDK message is decoded and checked (your own jetton wallet, exact amount, router, minimum received, receiver), fee only after the swap settles | yes | L (decoder tested on a captured real message), N (real quotes and message building); **one small real swap of a TON token to Toncoin was completed by a user on mainnet** (reported, not automated); the EVM swap and the other chains' sends are still never executed with funds |
| **Trades** (person-to-person Telegram usernames, .ton domains, TON and Ethereum NFTs): a shareable, wallet-signed trade code; Slint checks the chain for who owns the item and whether the payment arrived. **No escrow, no server, nothing held** | yes | L, N (real username owner lookup and a real TON payment verified against the indexer) |
| **Full transaction receipt** after sending (TXID, explorer link, destination tag/comment, fee, live confirmations), switchable | yes | L |
| **Private-key import** (Ethereum hex, Bitcoin/Litecoin WIF, Solana secret key, e.g. from Exodus), stored encrypted, signs sends | yes | L |
| Optional token risk rating (off by default, informational only, only contract addresses leave your computer) | yes | L, N |
| Profile name/avatar, background picture, address book, encrypted backup export/import, custom RPC endpoints + network health, TON phrase import | yes | L, e2e |
| **Browser extension + dapp connections (EVM)** | yes | L, real Chromium e2e |
| Installer, web installer, zip, in-app updater, release workflow, download page | yes | built here; **not run on Windows**; see [docs/RELEASES.md](docs/RELEASES.md) |
| Private-key **sweep**, ccxt in an isolated process, WalletConnect (needs a project ID), Windows Hello, hardware wallets, collectibles, Solana/Bitcoin dapp providers, code signing | **-** | |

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
