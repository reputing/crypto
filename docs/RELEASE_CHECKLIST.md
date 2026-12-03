# Release checklist (before recommending Slint for substantial real funds)

## Needs an independent security review
- [ ] Vault format, KDF parameters, atomic-write and recovery paths.
- [ ] IPC surface, sender checks, preview-mode isolation, CSP, window hardening.
- [ ] EVM send path (prepare/review/confirm/reconcile) and key handling in memory.
- [ ] Browser extension bridge (pairing, Origin check, request decoding, approval binding) and the extension's content-script/provider code.
- [ ] Dependency review and lockfile pinning, especially `ccxt` (large, runs in the privileged process; move to a utility process with no vault access).

## Not built yet (do not market as supported)
- [ ] Bitcoin send (UTXO selection, fees, RBF) and Solana send (ATA creation, blockhash expiry).
- [ ] Broadcast verified on a funded **Sepolia** account (unit and mocked-provider tests pass; live prepare against Sepolia is verified up to the insufficient-funds refusal; no real broadcast has been performed).
- [ ] Ethereum incoming-history indexer; custom RPC endpoints; biometric/OS unlock.
- [ ] Firefox/Safari extension builds, extension store listing and review, WalletConnect, Solana/Bitcoin dapp providers, swap, collectibles, contacts, hardware wallets, fee bumping.

## Needs production credentials / other machines
- [ ] Windows installer run on real Windows 10/11 (install, upgrade, uninstall keeps vault, SmartScreen), plus the themed wizard pages visually checked.
- [ ] Windows code signing, macOS signing + notarization, authenticated auto-update feed. Nothing here is signed; builds are development builds.
- [ ] Installers (`npm run dist`) built and launched on Windows and macOS. Only the Linux unpacked build was launched and tested (in this session).
- [ ] Accessibility pass with a real screen reader (keyboard-only flows are covered by e2e; screen-reader output was not verified).

## Visual
- [ ] Compare against the reference on a high-DPI display; remaining differences are listed in the project README.

## Added for multi-chain send, swap, installer and updates
- [ ] Send a small real amount on each chain (BTC, LTC, SOL, an SPL token, TON, a jetton, ETH, an ERC-20) to your own second account and confirm balances, history and the transaction link. **Nothing here has been broadcast for real yet.**
- [ ] Set `FEES.evmAddress`, run one small swap per network you ship, and confirm the fee arrives only after the swap (docs/FEES.md). Decide on the fee level and take legal/tax advice.
- [ ] Tag a release and read the `windows-latest` workflow log: silent install, uninstall, web installer download, and an in-app update from the previous tag (docs/RELEASES.md). The installer pages have not been seen on Windows.
- [ ] Obtain a code-signing certificate, add `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`, set `build.win.publisherName`.
- [ ] Enable GitHub Pages for `/docs` (download page).
