# Spendfolio

A private, India-first money book. Record what you spend, move, owe, share and put aside without sending your finances to a service. Built from the README-only starting point, with a separate accounting core and presentation layer.

## Run it

Requires Node 22.13+ (CI uses Node 24).

```sh
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1
```

Open the local preview URL. **Explore with sample data** starts a temporary workspace filled with synthetic amounts. **Create private vault** starts a separate, empty encrypted book in this browser. It needs HTTPS or localhost. To test the offline build, open it online once and let its app shell finish caching; then reload the same URL offline.

```sh
npx playwright install chromium
npm run test:browser
npm run screenshots
npm run bench
```

A local Chromium executable can be supplied with the `SPENDFOLIO_CHROMIUM` environment variable. Screenshots are rebuilt from the actual production app, not mockups.

## Screens

| Desktop and laptop | Phone and tablet |
|---|---|
| [Overview · 1920 × 1080](docs/screenshots/desktop-overview.jpg) | [Overview · 412 × 915](docs/screenshots/phone-overview.jpg) |
| [Card statement · 1440 × 900](docs/screenshots/laptop-cards.jpg) | [New expense · 390 × 844](docs/screenshots/phone-entry.jpg) |
| [Reports · 1440 × 900](docs/screenshots/laptop-reports.jpg) | [Activity · 360 × 800](docs/screenshots/compact-phone-activity.jpg) |
| [EMI schedule · 1280 × 800](docs/screenshots/tablet-landscape-emi.jpg) | [Trip report · 800 × 1280](docs/screenshots/tablet-portrait-trip.jpg) |
| [Account reconciliation](docs/screenshots/desktop-reconciliation.jpg) | [Separate friend claims](docs/screenshots/phone-shared-claims.jpg) |
| [Report journal drilldown](docs/screenshots/laptop-report-drilldown.jpg) | [Mobile EMI timeline](docs/screenshots/phone-emi-timeline.jpg) |
|  | [Holdings and premium schedule](docs/screenshots/tablet-holdings.jpg) |

All figures and people in the screenshots are synthetic.

## What V1 covers

- Bank, wallet and cash balances; transfers and ATM withdrawals; income, expenses, audited reconciliation and balance adjustments, account archiving, atomic manual batches, duplicate entry and reusable templates.
- Multiple funding sources, multiple people per purchase, linked reimbursements, borrowing and lending. Opposite-direction obligations remain individually payable even when their net is zero. A transfer or repayment is not an expense.
- Cards with utilisation, separate statement snapshots, statement reconciliation, minimum and total due, partial payments, rewards points and linked refunds/cashback. A unique non-overlapping statement per card cycle keeps older snapshots in history only. An explicitly confirmed difference of up to ₹1 is a balanced issuer-rounding posting, not an ignored discrepancy.
- Trips/projects with gross cost, personal share, outstanding shares and linked EMIs. Overall and per-category budgets with budget history and earmarked cash reserves are separate from ledger movements.
- Manual scheduled loans, actual and estimated EMI schedules, and the separate Indian credit-card EMI workflow below.
- Subscriptions, manually confirmed renewals, optional on-device reminders while the app is open, holdings, FD maturities, absolute valuation checkpoints/history and insurance premium payment history with schedules.
- Activity search/filtering, full-range report drilldown, cash-flow trends and net worth, multiple independently viewable/removable encrypted receipts per entry, encrypted vault backup and staged restore.

No automatic posting, transaction imports from third-party apps, bank/card PDF imports, live bank connections, OCR, vouchers, accounts on a server, telemetry or cross-device sync. Reports can export unencrypted monthly totals as a CSV; do not treat a CSV as a backup.

## Exact money and privacy

Ledger rules in `src/domain` have no dependency on React, browser storage or styles. The UI invokes commands through `src/data/repository.ts`. Signed INR paise are checked safe integers; BigInt is used where multiplying/rate precision would otherwise exceed exact JS integer arithmetic. The sum of all posting legs must be zero. Cash, debt, receivables and expenses have different ledger roles. Net worth includes manual holding values and today’s asset/liability balances. Forecasts, budgets and reserved-money labels do not post money. Future-dated actual postings are rejected; use dated schedules for future commitments.

Entries, account balances, monthly reporting, claim links, attachments and the stable retry marker commit together. IndexedDB serializes per-vault compare-and-write transactions, and a competing precomputed patch retries at the new revision. Entry amount/posting legs cannot be overwritten. A supported correction preserves the original, appends its audited compensating movement and optionally the corrected amount/category/date atomically; attached evidence stays with the original. Safe independent manual postings can be duplicated or batched. Dependent purchases with settled shares, refunds, cashback, billed cards or linked plans cannot be silently rewritten: resolve their actual linked movements first. Operation identity, reconciliation, valuation and amendment history are kept with the vault.

Spendfolio uses Web Crypto AES-GCM, locally derived keys, a random salt, PBKDF2-SHA-256 (600,000 iterations), and versioned encrypted record/backup formats. Data values and receipt bytes are sealed; keyed HMAC equality references and opaque document order keys support selective reads. The locked database still exposes collection sizes, equality/frequency patterns, day-within-month ordering and random posting identifiers; it does not store plaintext money, category keys, account names, or merchants. Unwrapped key material remains in an unlocked tab or short-lived report worker (or transiently during verified device enrollment). The vault locks across enabled same-origin tabs and after inactivity. Optional [device quick unlock](docs/device-unlock.md) uses a user-verified WebAuthn PRF credential to wrap the existing vault root key on this browser only; it does not store a passphrase, change record encryption or include the wrapper in exports. The app does not protect data from a compromised device, browser extension, or an untrusted copy of the app.

Backups are sealed chunk by chunk with an authenticated ordered whole-archive manifest using the vault passphrase. Restore verifies both outer and inner authentication, canonical source identities and ledger relationships; independently rebuilds and compares balances, monthly rollups, obligations and reference indexes; then activates a fresh staged generation using an atomic revision check. Recovery can be cancelled before activation. Abandoned staging and retired generations can be reclaimed without deleting the active book. The Settings screen reports the last prepared backup date and estimated browser storage. Earlier Spendfolio backups from this branch are supported using a tested migration; archives with already-invalid journal data are rejected rather than silently repaired. A different implementation’s independent backup schema requires a separate converter; third-party finance migration is not part of V1. It is a restore, not a merge. Keep enough free storage for both vault generations. There is no passphrase recovery. Browser resets, storage eviction, private browsing, or a different origin/browser can make an on-device vault unavailable. Keep encrypted backups separate from the browser and test your restore before relying on it.

See [Indian card EMI accounting](docs/card-emi.md), [device quick unlock](docs/device-unlock.md) and [verification and limits](docs/verification.md).
