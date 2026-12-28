# Spendfolio

A private, India-first money book. Record what you spend, move, owe, share and put aside without sending your finances to a service. This is a clean-room V1 from the README-only starting point. It does not share a presentation or accounting implementation with another branch.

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

All figures and people in the screenshots are synthetic.

## What V1 covers

- Bank, wallet and cash balances; transfers and ATM withdrawals; income, expenses, balance adjustments and reusable templates.
- Multiple funding sources, multiple people per purchase, linked reimbursements, borrowing and lending. A transfer or repayment is not an expense.
- Cards with utilisation, separate statement snapshots, statement reconciliation, minimum and total due, partial payments, rewards points and linked refunds/cashback. An explicitly acknowledged difference of up to ₹1 can be marked as issuer rounding.
- Trips/projects with gross cost, personal share, outstanding shares and linked EMIs. Category budgets and earmarked cash reserves are separate from ledger movements.
- Manual scheduled loans, actual and estimated EMI schedules, and the separate Indian credit-card EMI workflow below.
- Subscriptions, manually confirmed renewals, optional on-device reminders while the app is open, holdings, FD maturities, manual valuations and insurance premium schedules.
- Activity search/filtering, cash-flow trends and net worth, private receipt attachments, encrypted vault backup and staged restore.

No automatic posting, transaction imports from third-party apps, bank/card PDF imports, live bank connections, OCR, vouchers, accounts on a server, telemetry or cross-device sync. Reports can export unencrypted monthly totals as a CSV; do not treat a CSV as a backup.

## Exact money and privacy

Ledger rules in `src/domain` have no dependency on React, browser storage or styles. The UI invokes commands through `src/data/repository.ts`. Signed INR paise are checked safe integers; BigInt is used where multiplying/rate precision would otherwise exceed exact JS integer arithmetic. The sum of all posting legs must be zero. Cash, debt, receivables and expenses have different ledger roles. Net worth includes manual holding values and today’s asset/liability balances. Forecasts, budgets and reserved-money labels do not post money.

Entries, account balances, monthly reporting, claim links, attachments and the stable retry marker commit together. IndexedDB serializes per-vault compare-and-write transactions, and a competing precomputed patch retries at the new revision. Entry amount/posting legs cannot be overwritten from the description editor; supported simple reversals append a new posting. Operation identity and amendment history are kept with the vault. Other linked movements are corrected through their own posted refund, repayment, clawback or adjustment workflow.

Spendfolio uses Web Crypto AES-GCM, locally derived keys, a random salt, PBKDF2-SHA-256 (600,000 iterations), and versioned encrypted record/backup formats. Data values and receipt bytes are sealed; the locked database still exposes collection sizes and index ordering within opaque monthly buckets. Key material remains in an unlocked tab or short-lived report worker. The vault locks across enabled same-origin tabs and after inactivity. The app does not protect data from a compromised device, browser extension, or an untrusted copy of the app.

Backups are sealed chunk by chunk using the vault passphrase. Restore verifies the final seal and stages a fresh database generation before replacing the active pointer. It is a restore, not a merge. Keep enough free storage for both vault generations. There is no passphrase recovery. Browser resets, storage eviction, private browsing, or a different origin/browser can make an on-device vault unavailable. Keep encrypted backups separate from the browser and test your restore before relying on it.

See [Indian card EMI accounting](docs/card-emi.md) and [verification and limits](docs/verification.md).
