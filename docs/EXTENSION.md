# Slint browser extension

A Phantom-style provider for websites, built as a **companion** to the desktop wallet.

| | Phantom-style extension wallet | Slint extension |
|---|---|---|
| Where keys live | inside the browser extension | **only in the desktop app's privileged process** |
| What the extension does | holds keys, signs | relays JSON-RPC, holds **no keys** |
| Where you approve | extension popup | the Slint desktop window |
| Needs the desktop app running | no | **yes (and unlocked)** |

This keeps one vault, one lock state and one place to review what you sign, at the cost of needing the desktop app open.

## Support matrix
| | Status |
|---|---|
| Chrome, Edge, Brave, other Chromium 116+ (Manifest V3) | implemented, tested in real Chromium (Chrome for Testing 158) |
| Firefox, Safari | **not supported** |
| Chain | **EVM only**: Ethereum mainnet (0x1) and Sepolia (0xaa36a7) |
| `window.ethereum` (only if nothing else defined it), `window.slint.ethereum`, EIP-6963 announce (`rip.kuro.slint`) | yes |
| `eth_requestAccounts`, `eth_accounts`, `eth_chainId`, `net_version`, `wallet_getPermissions/requestPermissions` | yes |
| `wallet_switchEthereumChain` | yes (asks you; only 0x1 / 0xaa36a7) |
| `personal_sign` | yes (text shown; opaque bytes flagged) |
| `eth_signTypedData_v4` | yes (permit-style requests and unlimited allowances called out; domain chainId must match) |
| `eth_sendTransaction` | yes (native + ERC-20 transfer/approve decoded; unknown calls labelled undecodable; simulation shown honestly) |
| Read-only RPC (`eth_call`, `eth_getBalance`, `eth_blockNumber`, ...) | yes, through Slint's own provider (whitelisted) |
| `eth_sign`, `eth_signTransaction`, `wallet_addEthereumChain`, everything else | **refused** with 4200 |
| Solana / Bitcoin dapp providers, WalletConnect | **not implemented** |

## Install and pair
1. Install Slint, unlock it, open **Connections**.
2. Chrome/Edge/Brave: *Extensions -> Developer mode -> Load unpacked* and pick the extension folder (Connections shows its path; in the Windows installer it is `<install dir>\resources\extension`, and `slint-extension-<version>.zip` is the same content). The extension is not on any store yet.
3. In Connections press **Create pairing code**, open the extension, paste it, **Pair**.
4. Visit a dapp and connect. Slint comes to the front with an approval dialog.

## Security model
* **Loopback bridge.** The desktop app listens on `127.0.0.1:17673` (next free port up to +9). Nothing is reachable from the network.
* **Origin check.** The WebSocket handshake is refused unless the browser reports an extension origin (`chrome-extension://...`). A web page's Origin is its own site, so a page cannot open the socket (tested in Chromium).
* **Pairing token.** 256-bit random, shown once in the app, stored by the app only as a SHA-256 hash, checked in constant time, 5 failures/minute limit, one extension connection at a time. *Reset pairing* invalidates it immediately.
* **Page origin comes from the browser**, not from the page: the service worker reads `sender.origin` and only accepts messages from this extension's content scripts in real tabs. Only https, `http://localhost`, and (flagged "not secure") http origins are accepted; `file:`/`null` are refused.
* **Everything is approved in the desktop app**, bound to a frozen payload: the renderer only holds a request id; approving twice or double delivery cannot sign twice; closing the dialog or pressing Escape rejects; requests expire after 2 minutes; locking the wallet rejects all pending requests; disconnecting a site rejects its pending requests.
* **Sessions** are per origin, bound to one account and one network, listed in Connections with expiry (14 days idle) and a Disconnect button. While locked, `eth_accounts` returns `[]` and requests fail with 4100.
* **What the extension can see:** the page origin, the request, and the results (addresses, signatures, tx hashes). It requests only the `storage` permission and runs content scripts on http(s) pages. It never receives a recovery phrase or private key.
* **Residual risks:** a malicious local process that has read the pairing token from your browser profile could send requests (each still needs your approval in the desktop window); malware on the host can read memory while unlocked; the extension is unsigned and unreviewed, so load it only from a build you trust.
