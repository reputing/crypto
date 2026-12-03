# Slint (kuro wallet)
- Design: use the vendored `cutecore` skill (`.claude/skills/cutecore`). Glass is a frame: text sits on readable surfaces. Brand fonts are bundled; art comes from kirari's approved assets, never redrawn. The portfolio screen is measured against a 1164x759 reference; keep its geometry in `src/renderer/portfolio.css`.
- Security: renderer is untrusted and has no network (`connect-src 'none'`). Secrets, signing and all provider calls stay in `src/main`/`src/core`; add IPC only through the allow-list in `src/main/ipc.ts` + `buildApi`. Amounts are bigint base units. Mocked tests (`npm test`) and real-network tests (`npm run test:live`) stay separate.
- Before finishing: `npm run test:all` (needs xvfb for e2e). Never claim a mock transaction was broadcast.
