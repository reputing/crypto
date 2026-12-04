/**
 * Slint service fee (swaps only). Disclosed in every swap review, with the amount and the receiving address.
 * The fee is a separate, visible transfer of the asset being sold. It is only collected after the swap itself succeeded.
 *
 * evmAddress: the EVM address that receives the fee (the same address works on every EVM network).
 * Leave it empty to run swaps with no Slint fee; the review then says "No Slint fee".
 */
export const FEES = {
  swapBps: 500,                 // 5.00%
  evmAddress: '' as string,     // <- set to your receiving address, e.g. '0xAbC...' (checked for a valid EIP-55 format at startup)
  tonAddress: '' as string,     // <- your TON receiving address for fees on TON swaps (user-friendly format, UQ... or EQ...)
  /** Cross-chain swaps: the fee is collected by the provider out of the swap itself (no separate transfer), paid to this NEAR account. Empty = no fee. */
  bridgeBps: 100,               // 1.00%
  nearAccount: '' as string,    // <- a NEAR account or implicit account you control, e.g. 'yourname.near'
  /**
   * Send fee: a share of what a person sends to someone else (never of moves between their own accounts, sub-wallet top-ups or collectibles).
   * Shown in the review before they confirm. Taken as a separate transfer of the same asset AFTER their send has confirmed, to the address
   * for that chain below. A chain whose address is empty has no send fee. Test networks never charge one.
   * (evmAddress and tonAddress above are reused for EVM and TON.)
   */
  sendBps: 200,                 // 2.00%
  btcAddress: '' as string,     // <- a Bitcoin address you control
  ltcAddress: '' as string,     // <- a Litecoin address you control
  solAddress: '' as string      // <- a Solana address you control
}
export const MAX_SEND_FEE_BPS = 500
/**
 * Bitrefill (gift cards, eSIMs, phone refills paid in crypto). Slint's share comes from Bitrefill's affiliate programme:
 * links carry your referral code and Bitrefill pays you a commission; the shopper pays the same price as on bitrefill.com.
 * Leave it empty and links open plain Bitrefill pages (nothing is earned and the shop page says so).
 */
export const SHOP = { bitrefillRef: '' as string }
export const MAX_BRIDGE_FEE_BPS = 300
export const MAX_SWAP_FEE_BPS = 1000 // hard ceiling so a typo can never take more than 10%
