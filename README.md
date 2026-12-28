# Spendfolio

A private, local-first personal finance PWA. This repository is independent of other utility apps; its financial core is separate from its visual design.

## Run

```sh
npm ci
npm run dev -- --host 127.0.0.1
npm test
npm run build
npm run test:e2e
```

The production bundle lives in `dist/`. Serve it over HTTPS (or localhost for development). Use your browser's install/add-to-home-screen command. Once the initial app assets have been cached, the application works without a network. A static hosting origin must remain stable because browser storage is origin-specific.

## V1 candidate

- Manual accounts, income, expenses, transfers, hand cash, mixed funding, categories, notes, merchants, tags, transaction splits, templates, batch entry and account archiving.
- Credit card accounts and manually recorded billing cycles, payments, refunds, cashback, reward points and explicitly confirmed rupee rounding; no automated statement extraction or live bank balance claims.
- Loan/EMI plans with manual exact or evenly allocated estimates, principal/interest/fees, instalment-linked payments, shared expenses and person receivables, trips, budgets and earmarks.
- Subscriptions and insurance with manually maintained renewal dates and linked payments. Investments and FD accounts with manual valuation, maturity and interest records. No market data feeds.
- Monthly comparison, cash flow vs spending, category/merchant breakdown, custom filters, historical trends and encrypted optional attachments.
- Encrypted on-device vault, password-protected backup and explicit restore. No login, analytics, synchronization, backend, bank connections or external runtime services.

MyMoney migration and automatic statement ingestion are out of scope for V1. This is a review candidate, not a certified financial system. Confirm calculations against statements, keep external backups, and do not migrate real history until the release gates in the technical design are satisfied.

## Architecture

| File/directory         | Responsibility                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `src/domain.ts`        | Pure deterministic ledger rules, currency math, posting invariants, summaries, schedules. No UI, database or network. |
| `src/store.ts`         | Encrypted records, indexed queries, atomic writes, revision checks, backups and restore.                              |
| `src/application.ts`   | Typed application interface, catalog validation, coherent snapshots, portfolio projections and report requests.       |
| `src/report.ts`        | Deterministic report aggregation, selective filtering and bounded keyset pages.                                       |
| `src/report.worker.ts` | Cancellable background on-device report computation.                                                                  |
| `src/ui/`              | Replaceable React UI and CSS. No database or encryption access.                                                       |
| `src/main.tsx`         | UI entry point. A replacement design can use the same application interface.                                          |
| `scripts/pwa.mjs`      | Builds a versioned application-only offline cache.                                                                    |
| `tests/`               | Independent domain, persistence and browser tests; synthetic benchmark harness.                                       |

See [technical design](docs/technical-design.md) for rules, limitations and verification criteria.
