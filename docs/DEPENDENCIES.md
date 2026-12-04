# Dependency review (software supply chain)

Checked 2026-12-04 against `package-lock.json` (628 packages: 161 ship in the app, 467 are build and test tools).

## What was checked and the result
| Check | Result |
|---|---|
| Lockfile pins every package with an integrity hash | Yes, 0 without one |
| Anything resolved from outside the npm registry (git URLs, tarballs) | None |
| Registry signatures (`npm audit signatures`) | 540 of 540 verified; 203 also carry build attestations |
| Install scripts in shipped (production) packages | 2: `bufferutil` (builds a native speed-up for `ws`) and `ccxt` (its `postinstall` prints a banner). Neither downloads or runs anything else |
| Known vulnerabilities | 13 flagged, all denial-of-service style (memory use), none about stolen keys or code execution. See below |
| Recently published versions | 55 production versions are under 45 days old (see "Open risks") |
| Build in CI uses the lockfile | Yes, `npm ci` |

## Fixed
* `ws` had three copies, two vulnerable (unbounded memory use). An `overrides` entry in `package.json` now forces every library onto the one patched copy (8.23.1).

## Open risks (not fixed)
1. **`zod@3.25.76` inside `@ton/ton`**: a memory-exhaustion advisory with no patched 3.x release. It only matters if a server sends a huge response to a TON read. Moving to zod 4 would break `@ton/ton`, and `npm audit fix --force` would downgrade viem and the STON.fi SDK to ancient versions, so do not run it.
2. **`ccxt` is a very large dependency used only for public price tickers.** It pulls in code for 100+ exchanges, an install script and its own libraries. Replacing it with a few direct calls to public price endpoints would remove most of this surface. Recommended next step.
3. **Fresh releases.** The lockfile was last regenerated on 2026-12-03 and picked up versions published a day or a few days earlier (`axios` 1.22.0, `ccxt`, `ws`, `viem`). Attacks usually happen in the first days after a publish. Reviewed `axios` 1.22.0 (normal dependencies, no install script). A "wait N days after publish" rule for updates would help (see below).
4. **No build provenance** on most direct dependencies, and several are published by single individuals (`@ston-fi/*`, `@ton/crypto`, `ws`).
5. **Electron and build tools** (467 dev packages) run on whoever builds the app. Build on a clean machine, or in CI as the release workflow does.

## Rules going forward
* Install with `npm ci` (never `npm install`) when building a release, so only the reviewed lockfile is used.
* Update dependencies deliberately, one change at a time: read the changelog, check the publish date, run `npm audit` and `npm audit signatures`, then all tests.
* Do not run `npm audit fix --force` on this project.
* Prefer waiting about 7 days after a new release before taking it (npm 11's `min-release-age` setting, or Renovate/Dependabot with a cooldown).
* Never add a package that has an install script without reading it.
