# Roadmap: what is built, what is next

Status of the feature list requested on 2026-12-03. "Built" means implemented, unit-tested and covered by the e2e bridge check; **no transaction has been broadcast to a real network by this project's tests.**

## Built
| # | Feature | Notes |
|---|---|---|
| 50+ default coins | 71 coins and tokens on 13 mainnet networks, each with its receive address (page **All coins**) | Every token address and decimals value is checked on chain by `npm run verify:tokens`. Coins whose own chains are not supported (XRP, ADA, DOGE, DOT, TRX, ATOM, FIL) appear only as **Binance-Peg** tokens on BNB Chain and are labelled so. |
| 1 | Address-poisoning guard | Review warns when a recipient imitates an address you use (own accounts, address book, past sends; incoming senders are never trusted). Needs an explicit acknowledgement. Also checks live while you type. |
| 2 | Spending limit and time delay | USD limit + N-minute hold, cancel button, OS notification, fails closed when a send cannot be priced, own-account moves exempt, loosening needs the password, stored in the encrypted vault. **Gap:** swaps and dapp-approved transactions are not gated yet. |
| 3 | Panic lock | Global hotkey (default Ctrl+Alt+L, configurable): locks, clears the clipboard, minimises. |
| 16 | EVM gas speed | Slow / normal / fast; the reviewed cap is the hard maximum. |
| Shop | Bitrefill | Opens Bitrefill (gift cards, eSIMs, top-ups) in the browser through a fixed allow-list of URLs, with the referral code in `src/shared/fees.ts` (`SHOP.bitrefillRef`). Disclosed on the page. The renderer cannot load remote pages by design, so this is a link-out, not an embedded store. |
| 19 (part) | Impossible-jump filter | One-off spikes (the $60M tick on a $0.44 wallet) are removed from the balance chart; axis labels share one precision. Real chain-derived history is still open. |
| fix | Solana | A 403 from one public node (publicnode refuses token-account queries) used to end the whole call. 401/403/408/429 now fail over to the next endpoint, and a token-read failure keeps SOL live with last-known tokens. |

## Next, in the order I would build them
1. **4 Windows Hello / biometrics.** Quick unlock on top of the password (OS credential store through Electron `safeStorage`); never replaces the password for reveal/export.
2. **Sub-wallets with targets (centralised wallet).** Main wallet plus child accounts with a target balance each; "top up all" and "collect back" as ordinary reviewed sends (own-account moves, so the spending limit does not delay them).
3. **22 Multiple wallets, 5 duress wallet.** Needs a vault-of-vaults: the second password opens a decoy vault with its own phrase. Design decision first: the decoy must not be distinguishable from the real file.
4. **16 done; 9 Jupiter swap, 10 cross-chain bridge.** Same quote -> decode -> verify -> review pattern as ParaSwap and STON.fi; the fee goes through `FEES`.
5. **21 Name lookups** (ENS, .ton, Telegram usernames), **18 price alerts and watchlist**, **17 profit and loss with CSV export**, **19 real history from chain data**.
6. **11 Card/bank on-ramp (MoonPay/Transak), 12 staking, 13 WalletConnect, 14 collectibles, 15 hardware wallets, 24 languages.**
7. **P2P market.** Trades already verify ownership and payment on chain without escrow; a market adds a public order book, which needs a server (or Nostr-style relays). Decision needed.
8. **Usernames (Phantom-style profiles).** Purely social: claim a name, add people, donations. Needs a backend and uniqueness; `kirari` already has Supabase and handles, so the proposal is to reuse it rather than build a second identity system.

## Fees to wire (once you give the receiving addresses and codes)
`src/shared/fees.ts`: swap fee (`evmAddress`, `tonAddress`), Bitrefill referral (`SHOP.bitrefillRef`). Each new feature that takes a share (Jupiter, bridge, on-ramp, staking) gets its own line there and is disclosed in its review. Check the legal position of each before shipping to the public (see FEES.md).
