/**
 * Slint service fee (swaps only). Disclosed in every swap review, with the amount and the receiving address.
 * The fee is a separate, visible transfer of the asset being sold. It is only collected after the swap itself succeeded.
 *
 * evmAddress: the EVM address that receives the fee (the same address works on every EVM network).
 * Leave it empty to run swaps with no Slint fee; the review then says "No Slint fee".
 */
export const FEES = {
  swapBps: 500,                 // 5.00%
  evmAddress: '0x401613D9221905aE58B7290d6A9304A7C077f0e2' as string,     // receives swap and send fees on every EVM network
  tonAddress: 'UQANJH8FtEJ6f7D2O10tA3mOhpOtuhgZ3Pz0RhkGMs7EUtnD' as string,     // receives TON swap and send fees
  /**
   * Cross-chain swaps: Slint takes this share of what is sold as a separate transfer, on the chain it is sold from, to that chain's address below
   * (the same ones as the send fee), after the deposit to the exchange confirms. Slint collects it itself: the provider's own fee feature pays
   * out on its schedule, takes a cut on top, and was unproven. 0 = no fee. A chain with no address below has none.
   */
  bridgeBps: 100,               // 1.00%
  /**
   * Send fee: a share of what a person sends to someone else (never of moves between their own accounts, sub-wallet top-ups or collectibles).
   * Shown in the review before they confirm. Taken as a separate transfer of the same asset AFTER their send has confirmed, to the address
   * for that chain below. A chain whose address is empty has no send fee. Test networks never charge one.
   * (evmAddress and tonAddress above are reused for EVM and TON.)
   */
  sendBps: 200,                 // 2.00%
  btcAddress: 'bc1qzn22yf0sfty90pcyen09kklg6dkvs85lffte95' as string,     // receives Bitcoin send fees
  ltcAddress: 'ltc1qn5hf44gqdxx4nppg2grd705m5tlelxrm0p8s9m' as string,     // <- a Litecoin address you control
  solAddress: 'GqPB3FoftK2mVAvfFkH7N8cU4ASMb14wrW48WqsPt3gG' as string      // receives Solana send fees
}
export const MAX_SEND_FEE_BPS = 500

/**
 * Automatic conversion of collected fees (opt-in, runs only in the install that owns the fee addresses).
 * Fees arrive in whatever asset people sold or sent, on several chains. If one of the fee addresses above is an account in THIS wallet, and
 * `enabled` is true, Slint periodically swaps the registry-verified, priced assets sitting there into one payout stablecoin per chain,
 * through the normal swap engines with no Slint fee on these swaps. Native coins keep a gas reserve. Nothing here runs for anyone else.
 * Bitcoin and Litecoin cannot be swapped on their own chains and stay as they are.
 */
export const CONVERT = {
  enabled: false,           // <- set to true on the owner's install to switch automatic conversion on
  minUsd: 25,               // do not bother converting less than this much at once (gas would eat it)
  keepNativeUsd: 15,        // native coin kept back for the gas of future conversions
  payout: { evm: 'USDC', solana: 'USDC', ton: 'USDT' } as Record<'evm' | 'solana' | 'ton', string>
}
/**
 * Bitrefill (gift cards, eSIMs, phone refills paid in crypto). Slint's share comes from Bitrefill's affiliate programme:
 * links carry your referral code and Bitrefill pays you a commission; the shopper pays the same price as on bitrefill.com.
 * Leave it empty and links open plain Bitrefill pages (nothing is earned and the shop page says so).
 */
export const SHOP = { bitrefillRef: '' as string }
export const MAX_BRIDGE_FEE_BPS = 300
export const MAX_SWAP_FEE_BPS = 1000 // hard ceiling so a typo can never take more than 10%
