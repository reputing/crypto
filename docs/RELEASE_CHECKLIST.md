# Release checklist (before recommending Slint for substantial real funds)

## Needs an independent security review
- [ ] Vault format, KDF parameters, atomic-write and recovery paths.
- [ ] IPC surface, sender checks, preview-mode isolation, CSP, window hardening.
- [ ] EVM send path (prepare/review/confirm/reconcile) and key handling in memory.
- [ ] Dependency review and lockfile pinning, especially `ccxt` (large, runs in the privileged process; move to a utility process with no vault access).

## Not built yet (do not market as supported)
- [ ] Bitcoin send (UTXO selection, fees, RBF) and Solana send (ATA creation, blockhash expiry).
- [ ] Broadcast verified on a funded **Sepolia** account (unit and mocked-provider tests pass; live prepare against Sepolia is verified up to the insufficient-funds refusal; no real broadcast has been performed).
- [ ] Ethereum incoming-history indexer; custom RPC endpoints; biometric/OS unlock.
- [ ] Dapp connections (WalletConnect), swap, collectibles, contacts, hardware wallets, fee bumping.

## Needs production credentials / other machines
- [ ] Windows code signing, macOS signing + notarization, authenticated auto-update feed. Nothing here is signed; builds are development builds.
- [ ] Installers (`npm run dist`) built and launched on Windows and macOS. Only the Linux unpacked build was launched and tested (in this session).
- [ ] Accessibility pass with a real screen reader (keyboard-only flows are covered by e2e; screen-reader output was not verified).

## Visual
- [ ] Compare against the reference on a high-DPI display; remaining differences are listed in the project README.
