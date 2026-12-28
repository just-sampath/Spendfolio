# Verification and limits

- Accounting, storage and the app do not depend on external finance data.
- Unit/integration tests cover paise, rollups, exact card EMI quotation, partial reimbursements/refunds, statement rounding, repayments, idempotency, card conversion and actual billing, cashback, closure, authenticated backup, quota rollback and cross-tab lock behavior.
- The browser suite tests the static production PWA, offline reload, worker reports, synthetic credit/trip/EMI views, a second live tab, and generic 1920/1440/1280/800/412/390/360 CSS-width viewports with a pen event. CSS viewport and pen emulation are not physical hardware testing.
- The benchmark script runs the real vault in Chromium. Its ordinary mixed phase uses the same command path as the UI. Its large phase constructs a sealed synthetic fixture outside the browser, then times the app’s actual Chromium restore, reads, reporting, search and export. At 30 postings a day across ten years it includes over 109,000 journal entries and their claim and retry records, not only a small monthly sample. It includes indexed reads, monthly rollups, search, bill/plan rows and receipt blobs, encrypted backup and staged restore. See the recorded run in the pull request for the measured machine and workload.
- No independent security audit, physical device validation, Safari parity, or issuer-by-issuer reconciliation sign-off. Never delete the old source of truth until your own vault can be restored from a verified backup on a supported browser.

Large restores authenticate each ordered backup frame and its final seal before activation, and insert opaque ciphertext into a staged generation in strictly committed batches. Inner records remain sealed until read; no all-at-once plaintext copy is materialized.
