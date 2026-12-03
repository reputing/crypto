# Slint (kuro wallet)
- Design: use the vendored `cutecore` skill (`.claude/skills/cutecore`). Glass is a frame only: text sits on milk surfaces. Brand fonts (Figtree, Darumadrop One) are bundled; art comes from kirari's approved assets, never redrawn.
- Security: renderer is untrusted. Secrets and signing stay in `src/main`/`src/core`; add IPC only through the allow-list in `src/main/ipc.ts`. Amounts are bigint base units.
- Before finishing: `npm test`, `npm run build`, `npm run test:e2e`.
