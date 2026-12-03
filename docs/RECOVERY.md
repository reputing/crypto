# Recovery guide

**Your recovery phrase is the only way to get your funds back.** Slint cannot reset your password, has no server, and a Kuro account has no power over your vault.

## What a recovery restores
* All accounts derived from the phrase (Bitcoin native SegWit `m/84'/coin'/n'/0/0`, Ethereum `m/44'/60'/0'/0/n`, Solana `m/44'/501'/n'/0'`), on mainnet and test networks.
* If you used a BIP39 passphrase, you must enter the same one. **A different passphrase opens different accounts.**

## What it does *not* restore
Account names and order, watch-only entries, and interface preferences (theme, hidden assets). They live in the encrypted vault file on that computer. Keep a copy of the vault file (`<appData>/slint-wallet/vault/vault.json`) if you want them; it is encrypted and useless without your password.

## Restore on a new machine
1. Install Slint, choose **I have a recovery phrase**.
2. Enter the phrase (and passphrase, if any). Slint shows the first address of each chain **before** you finish: compare them with the addresses you know.
3. Set a new password. Re-add accounts you created beyond the first one (Accounts -> Add an account); balances appear as soon as providers answer.

## Forgot your password
Choose **Forgot password** on the unlock screen and recover with your phrase. The old vault file is moved aside as `vault.json.replaced-<timestamp>`; it is never deleted or overwritten.

## Damaged vault file
Slint falls back to `vault.json.bak` automatically. If both are unreadable it tells you so and offers recovery from your phrase; it never creates an empty wallet over an existing one.
