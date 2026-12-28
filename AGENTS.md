# Spendfolio conventions

- Keep all financial processing and storage local. No remote finance data, runtime analytics, bank credentials, cloud services or synchronization.
- Keep the replaceable UI in `src/ui/`; it must use `src/application.ts` and deterministic domain helpers. No direct IndexedDB or crypto operations in UI components.
- Journal operations must balance in integer paise, be atomic, respect revision conflicts, and update derived indexes/summaries transactionally. Never infer or silently normalize a discrepancy in money.
- Use only synthetic data for repository fixtures, screenshots and performance benchmarks. Generic mobile, tablet portrait/landscape and desktop profiles; do not include anyone's device names.
- Browser methods must support keyboard, touch and pen; avoid hover-only interactions and verify active states at responsive widths.
- Before opening a PR: `npm test`, `npm run build`, `npm run test:e2e`; document tests not run, add screenshots for visual changes. Branch names `feat/<topic>` or `fix/<topic>`.
