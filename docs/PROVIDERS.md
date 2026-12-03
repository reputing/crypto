# Provider setup

Slint talks to public, keyless endpoints by default. **Providers can see your IP address and the public addresses you query.** None ever receives a recovery phrase or private key.

| Provider | Default | Used for |
|---|---|---|
| Ethereum / Sepolia | `ethereum-rpc.publicnode.com`, `ethereum-sepolia-rpc.publicnode.com` | balances, fees, nonce, broadcast, receipts |
| Bitcoin / testnet4 | `mempool.space/api`, `mempool.space/testnet4/api` | balances, history |
| Solana / devnet | `api.mainnet-beta.solana.com`, `api.devnet.solana.com` | balances, history |
| Prices | ccxt -> kraken, bitstamp, coinbase, okx, kucoin | spot price, 24h change, asset market history |

* Public endpoints are rate limited. If one is down the app shows that chain as unavailable (never as zero) and keeps cached values labelled as such.
* **Client-embedded API keys are recoverable by anyone**, so none ship. If you need a commercial RPC, use a restricted/user-supplied key or a narrowly scoped proxy service; it must never receive secrets. (Custom endpoints are not implemented yet; they are a planned setting and must be blocked from mainnet/testnet mismatches.)
* Test networks are never priced: balances there are shown in crypto only.
* Adding an exchange or provider: implement `PriceProvider` (`src/core/providers/prices.ts`) and construct it in `src/main/index.ts`.

## Third-party references reviewed
* `ccxt/ccxt`: **used** (public market data only, behind the `PriceProvider` interface). Verified live: Kraken, Bitstamp, Coinbase, OKX, KuCoin respond; Binance (HTTP 451) and Bybit (403) were geo-blocked from the build environment, hence the fallback chain.
* `coinpride/CryptoList`: a curated README of links (news, exchanges, courses), not a token or price dataset, so it was not integrated.
* `OmniOneID/did-crypto-sdk-server`: a Java/Gradle server-side DID SDK. It does not fit an offline desktop wallet built on maintained JS crypto libraries and was not integrated.
