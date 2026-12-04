# Swap service fee

Swaps can carry a Slint service fee. It is **optional in code, disclosed in every swap review, and off until you set a receiving address.**

## Configure
`src/shared/fees.ts`:
```ts
export const FEES = { swapBps: 500, evmAddress: '0xYourReceivingAddress' }   // 500 = 5.00%
```
* `evmAddress` empty -> no fee; the review says "Slint fee: None".
* The same EVM address receives the fee on every EVM network. Use an address whose key **you** control, and test with a small swap first.
* `swapBps` above 1000 (10%) is refused at runtime (`MAX_SWAP_FEE_BPS`).

* `tonAddress` is the same idea for **TON swaps** (a TON address, `UQ...` or `EQ...`). Leave it empty for no fee on TON swaps. The fee is a jetton (or Toncoin) transfer paid for with about 0.05 TON of the user's gas, and it is only sent once STON.fi reports the swap as settled.

## How it works
You enter an amount to **sell**. Slint takes `swapBps` of it as the fee and swaps the rest:

| Step | What happens |
|---|---|
| 1. Approve (tokens only) | Exact-amount approval of the swap contract for the part being swapped (never unlimited). |
| 2. Swap | The remaining 95% is swapped through Velora/ParaSwap's Augustus v6.2 contract. The calldata is decoded and checked (contract, tokens, amount, recipient, minimum received) before it is signed. |
| 3. Fee | Only after the swap is confirmed on-chain, a separate transfer of the fee (in the asset you sold) goes to your address. If the swap fails, no fee is taken. |

The review shows the fee amount, the percentage and the full receiving address before you confirm. The activity list labels the transfer "Slint swap fee".

## Things to know before charging 5%
* It is high next to the market (aggregators and most wallets charge roughly 0.3%-1%); users compare quotes, and the review makes the fee impossible to miss.
* A fee on users' trades can have legal, tax and licensing consequences depending on where you operate and who your users are. Take advice before shipping it to the public.
* The fee transfer is a normal transaction paid for by the user's gas, signed with the user's key only after they confirmed the review.
* A swap that succeeded followed by a failed fee transfer (for example, the user's balance changed in between) shows as such; the swap is not reversed.

# Send fee

When someone sends coins to another person, Slint can take `FEES.sendBps` (default 2%) of the amount as a separate transfer of the same asset. **Off until the address for that chain is set** (`evmAddress`, `tonAddress`, `btcAddress`, `ltcAddress`, `solAddress` in `src/shared/fees.ts`). Test networks never charge it.

* The review shows the fee line, its amount, the full receiving address and the remaining balance **before** the person confirms. "Send max" leaves room for the payment, its fee and the network fees.
* Never charged on: moves between your own accounts, sub-wallet top-ups, bridge deposits, swaps (they have their own fee), collectibles, or the fee transfer itself. Bitcoin/Litecoin fees under 1000 base units are skipped (dust).
* It is **not** taken in the same transaction. After the original send is **confirmed**, a saved queue (`fee-queue.json`) sends the fee. So a failed send never costs a fee, and chains that count transactions in order (TON, Bitcoin change) cannot collide. If the app is closed or locked at that moment, the fee goes out next time it is open and unlocked; after 5 failures or 48 hours it is dropped and recorded, never retried forever.
* The person pays a second network fee for it, which the review says.

# Cross-chain swap fee

Slint takes `FEES.bridgeBps` (default 1%) of what is sold, **on top of the amount**, as a separate transfer of the same coin to that chain's fee address (the same addresses as the send fee). It is queued when the deposit to the exchange is confirmed and sent by the same collector as the send fee, so a failed deposit never costs a fee. The review shows the amount, the percentage and the receiving address.

* Why not the provider's own fee feature (NEAR Intents `appFees`): it pays out on the provider's schedule, adds 0.25% for the provider on top, and was not seen paying out in a live test. Collecting it ourselves needs no API key and no server.
* The provider still charges its own fee inside the swap (about 0.25% without a partner API key). Users see the amount they receive in the quote.
* A chain with no fee address, or `bridgeBps` 0, takes no fee.

# Automatic conversion of collected fees

Fees arrive as whatever people sold or sent, on several chains. `CONVERT` in `src/shared/fees.ts` (**off by default**) lets the owner's own install turn them into one stablecoin per chain (USDC on EVM and Solana, USDT on TON).

* It acts only when a configured fee address is a **signing account in this wallet** and `CONVERT.enabled` is true. On everyone else's install it does nothing.
* Only registry-verified tokens with a live price are swapped (an airdropped scam token is never touched); native coins keep `keepNativeUsd` back for gas; amounts under `minUsd` wait. Any price-impact warning cancels that attempt and the asset backs off for 6 hours. At most one swap per pass, every 15 minutes.
* It uses swap engines configured with **no Slint fee**, so the owner does not pay a fee to themselves. Results are recorded in `fee-convert.json`.
* Bitcoin and Litecoin cannot be swapped on their own chains and stay as they are.
* Conversion costs gas and slippage on every swap. On Ethereum mainnet small balances are not worth converting; the `minUsd` floor is a guess to adjust once you see real numbers. It signs without a review screen because you turned it on, so test with small amounts first.
