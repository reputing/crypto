# Roadmap: what is built, what is next

Status of the feature list requested on 2026-12-03. "Built" means implemented, unit-tested and covered by the e2e bridge check. **No transaction has been broadcast to a real network by this project's tests**, and no fee address or partner key is configured yet (see "To wire" below).

## Built
| # | Feature | Notes |
|---|---|---|
| 50+ default coins | 71 coins and tokens on 13 mainnet networks with receive addresses (page **All coins**) | Token addresses and decimals are checked on chain by `npm run verify:tokens`. |
| 1 | Address-poisoning guard | Warns when a recipient imitates an address you use; acknowledgement required. Applies to collectible sends too. |
| 2 | Spending limit and time delay | USD limit plus N-minute hold, fails closed when a send cannot be priced. Dapp-approved transactions are checked by value; **gap:** token transfers a dapp encodes in calldata and collectible sends are not gated. |
| 3 | Panic lock | Global hotkey: locks, clears the clipboard, minimises, and revokes quick unlock. |
| 4 | Quick unlock | OS credential store (Electron `safeStorage`), plus Touch ID on macOS. **Limit:** on Windows and Linux there is no biometric prompt (Windows Hello needs a native module); it protects at the OS-account level only. Never replaces the password for reveal or export. |
| 5 | Duress wallet | A second password opens a separate decoy profile (own folder, own phrase). **Limit:** protects against a coerced password entry, not a forensic look at the disk, and the restart is visible. |
| 9 | Solana swaps (Jupiter) | Keyless API, the returned transaction is decoded and verified before signing. No Slint fee on Solana yet. |
| 10 | Cross-chain swap and bridge (NEAR Intents) | TON to EVM/BTC/SOL and every other pair the provider routes. Quote, deposit through the normal reviewed send, progress polling. Slint's fee is `FEES.bridgeBps` (1%), taken as a separate transfer on the chain you sell from, to that chain's fee address, after the deposit confirms. |
| 11 | Buy and sell with card or bank | Opens Transak in the browser with your address filled in, using a one-time link made by our small server (`server/transak-widget`, holds the API secret). **Off until `ONRAMP.endpoint` is set.** |
| 12 | Staking | Live APY from DefiLlama for ETH liquid staking, SOL and others, routed through the swap screens. **Gap:** TON staking is not offered. |
| 14 | Collectibles | ERC-721 / ERC-1155 on Ethereum networks and TON NFTs: list (spam hidden by default), pictures fetched safely by the main process, send with on-chain ownership check, guard, simulation and review. **Gap:** Solana NFTs. |
| 16 | EVM gas speed | Slow / normal / fast, the reviewed cap is the hard maximum. |
| 17 | Profit and loss, tax CSV | FIFO realised gains from your history, CSV export. |
| 18 | Price alerts, watchlist | Works while the wallet is locked, OS notification. |
| 19 | Balance history from chain data | Ethereum-network coins, Bitcoin and Litecoin rebuilt from indexer history at daily market prices, with the impossible-jump filter. **Gap:** tokens, Solana and TON are not included yet and the chart says so; it falls back to recorded snapshots otherwise. |
| 20 | Sub-wallets with targets | Top up all / collect back as ordinary reviewed own-account sends. |
| 21 | Name lookups | ENS, `.ton`, Telegram usernames; the resolved address is shown in full before use. |
| 22 | Multiple wallets | Each with its own recovery phrase inside the one encrypted vault. |
| 24 | Languages | Spanish, Portuguese, Turkish, Russian, French, German through shared components, navigation and common strings. **Gap:** page-specific copy is still English. |
| Shop | Bitrefill | Sandboxed in-app window restricted to Bitrefill pages, with your referral code (`SHOP.bitrefillRef`). **Limit:** a true middleman margin (you set the price) needs Bitrefill's Business API; the referral commission is what is available without a contract. |
| Usernames | Handles on a separate Supabase project | Claim `@name`, public profile with the addresses you choose, find people, follow privately, tip, watch their public wallets. Writes are signed by a key derived from your phrase, the server holds no secret that the app needs, and every profile row is re-verified in the app. **Off until `src/shared/handles-config.ts` is filled in**; setup is in `supabase/usernames/README.md`. |
| Send fee | 2% on sends to other people | Shown in the review, charged as a separate transfer after the send confirms (details in docs/FEES.md). Off until the per-chain fee addresses are set. |
| Fee conversion | Auto-convert collected fees | Opt-in (`CONVERT.enabled`), runs only where the fee address is an account in the wallet, swaps verified priced assets into USDC/USDT with no fee. Not tested with real funds. |
| fix | Swap TON to ETH and the rest | The old swap screen only knew one chain at a time; cross-chain covers every pair. Trades tab removed as requested. |

## Not built, and why
- **P2P market.** The old Trades screen (ownership and payment verified on chain, no escrow) was removed at your request. A market needs a public order book and a way to make a trade safe for both sides without trusting a server; that is a design decision (escrow contract per chain, or a relay network), not a screen. Not started.
- **WalletConnect.** Needs a WalletConnect Cloud project ID (yours to register) and a relay allow-list change in the CSP. The browser-extension dapp path already works for EVM.
- **Hardware wallets (Ledger, Trezor).** Needs the device protocols (WebHID/USB) and a device to test against; building it blind would ship unverified signing code. Not started.

## To wire (once you have the values)
`src/shared/fees.ts`: `FEES.evmAddress`, `FEES.tonAddress`, `FEES.btcAddress`, `FEES.ltcAddress`, `FEES.solAddress` (swap and send fees), `FEES.bridgeBps` (cross-chain fee, paid to the same per-chain addresses), `CONVERT.enabled` (auto-conversion), `SHOP.bitrefillRef`. `src/core/onramp.ts`: `ONRAMP.endpoint`. `src/shared/handles-config.ts`: Supabase URL and anon key. Check the legal position of each fee before shipping to the public (see FEES.md).
