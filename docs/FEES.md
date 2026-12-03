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
