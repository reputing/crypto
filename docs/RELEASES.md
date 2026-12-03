# Releases, installers and updates

## What a release contains
| File | What it is |
|---|---|
| `Slint-Setup-<v>-x64.exe` | Full offline installer. Themed pages, per-user install, optional folder choice. This is also what in-app updates install. |
| `Slint-Web-Setup-<v>.exe` | ~1 MB downloader. Fetches `slint-<v>-x64.nsis.7z` from the same release and installs it. |
| `slint-<v>-x64.nsis.7z` | The package the web installer downloads. |
| `Slint-<v>-win-x64.zip` | No installer: unzip and run `Slint.exe`. Data still lives in `%APPDATA%\slint-wallet`. |
| `latest.yml`, `*.blockmap` | Update feed read by the in-app updater (electron-updater). |
| `slint-extension-<v>.zip` | The browser extension (also bundled in the installer). |
| `SHA256SUMS.txt` | SHA-256 of every file above. |

## Publishing
1. Bump `version` in `package.json`, commit.
2. `git tag v<version> && git push origin v<version>`.
3. `.github/workflows/release.yml` builds on a real Windows runner, runs the unit tests, builds all of the above, silently installs and uninstalls the installer as a smoke test, then publishes the GitHub release.

Locally (Linux/macOS/Windows): `npm run dist:win` writes the same files to `dist/` and `dist/web/nsis-web/`. On Linux it avoids wine by using electron-builder's wine-free uninstaller extractor.

## Download page
`docs/index.html` is a static page that looks up the latest release from the GitHub API and links each file. Enable it under **Settings → Pages → Deploy from a branch → `/docs`**. It works without the API too (falls back to the releases page).

## Updates in the app
Security → Updates. The app can check on start (switchable), but **never downloads or installs anything until you press the button**. Updates come from this repository's releases over HTTPS and are verified against the SHA-512 in `latest.yml`.

**Honest limit:** the builds are not code-signed. Without a signature, anyone who could replace both the installer and `latest.yml` on the release could ship a different build. Code signing needs a certificate (Windows: an OV/EV code-signing certificate or Azure Trusted Signing). When you have one, add the repository secrets `WIN_CSC_LINK` (base64 PFX or a URL) and `WIN_CSC_KEY_PASSWORD`; the workflow passes them to electron-builder, and you should then also set `build.win.publisherName` so the updater verifies the publisher of every update.

## Private repositories
Downloads and updates need the release assets to be publicly readable. If you move the repo private, host the files elsewhere and change `build.publish` in `package.json` to `{ "provider": "generic", "url": "https://your.host/slint/" }`.

## What has and has not been verified
- Built and structure-checked here: all artifacts above are produced; the packaged Linux build passes the full e2e suite.
- **Not executed on Windows by this project's tooling**: the installer pages, the web installer download, the silent install and the update flow run for the first time in the release workflow on `windows-latest`. Check that run's log after the first tag.
