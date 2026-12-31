# Spendfolio

A private money book for India. Record what you spend, earn, move, lend and owe, and see where you stand, exact to the paisa.

It runs entirely in your browser. There is no account to create and no tracking, and your book is encrypted and kept on your own device.

**[Open Spendfolio](https://www.spendfolio.online)** and choose **Explore with sample data** to look around. Nothing in the sample book is saved.

> [!WARNING]
> Spendfolio is still being built. Don't make it the only record of your money yet.

![The Today screen: money available, what is coming up, recent entries and six months of cash flow](docs/screenshots/excellence/final-desktop-today.jpg)

| Add an entry | Credit card, dark | Today on a phone |
| :---: | :---: | :---: |
| <img src="docs/screenshots/excellence/final-phone-entry.jpg" alt="New entry form with the amount keypad" width="240"> | <img src="docs/screenshots/excellence/final-phone-card-dark.jpg" alt="Card bill with the amount left to pay and its due date" width="240"> | <img src="docs/screenshots/excellence/final-phone-today.jpg" alt="Today screen on a phone" width="240"> |

All amounts and people in the pictures are made up.

## What it does

- **Everyday money:** bank accounts, wallets and cash, with expenses, income and transfers. Pay for one purchase from several accounts, attach receipts, and save templates for things you buy often.
- **Credit cards:** bills with their minimum and total due, part payments, refunds, cashback and reward points.
- **EMIs and loans:** card EMIs the way Indian banks bill them, including No Cost EMI, interest, fees and GST, as well as ordinary loans.
- **Shared money:** split a purchase with friends, lend and borrow, and record who has paid you back.
- **Card statements:** read a PDF statement on your device, compare it with your book and add what is missing. Importing a PDF never records money by itself.
- **Planning:** budgets, money set aside, subscriptions, trips and projects, and holdings such as FDs and insurance.
- **Insights:** spending, cash flow and net worth, reports you can filter, and card analytics by month or by bill.

Correcting or deleting an entry never erases it. The book adds an entry that cancels it, and you can bring a deleted one back for 30 days.

### What it doesn't do

- It doesn't connect to your bank or record anything on its own.
- It doesn't sync between devices. To move your book, restore a backup on the other device.
- It doesn't import from other finance apps, and it only handles rupees.
- It reads statements from HDFC Bank, Scapia / Federal Bank and Slice. SBI Card is supported from published samples, but hasn't been tried on a real statement. Other layouts may be read only in part.

## Your data

- **Your passphrase can't be recovered.** If you lose it, neither the book nor its backups can be opened.
- **Clearing your browser's data deletes the book.** Keep an encrypted backup somewhere else, and try restoring it once before you rely on it.
- **Restoring replaces the book.** It doesn't merge two books. Every backup is checked in full before it is offered to you, and again when you restore it.
- **The book locks** after 10 minutes without use. On supported devices you can also unlock it with your fingerprint, face or device PIN.
- **CSV exports are not encrypted,** and they are not backups.
- **It can't protect you** from malware on your device or a harmful browser extension.

It also works offline once **Vault** shows **Offline ready**. For how the encryption, backups and restore work, see [Vault and backups](docs/vault-and-backups.md).

## Run it yourself

You need Node 22.13 or newer and Bun 1.5.0.

```sh
npm install --global bun@1.5.0
bun install --frozen-lockfile
bun run dev
```

Open http://localhost:5173 and choose **Explore with sample data**. To try the offline version, use the production build instead:

```sh
bun run build
bun run preview --host 127.0.0.1
```

A private vault needs HTTPS or localhost.

## The code

React 19, TypeScript and Vite. There is no backend.

```text
src/
  domain/         Money rules, without React, storage or styles
    core/           Arithmetic, and the types nearly every file uses
    ledger/         Recording, correcting and deleting entries
    statements/     Card bills, and matching a statement to the book
    cards/          EMI, reward and card figures
    planning/       Budgets, loans, subscriptions and what is coming up
  data/           Storage and reading
    core/           The encrypted vault, saving and queries
    integrity/      The checks a restored book must pass
    statements/     The PDF and scan reader
    cards/          Card activity and analytics
    reports/        Reports, worked out in the background
    demo/           The sample book
  ui/             The screens
    features/       One folder for each area of the app
    shared/         What two or more areas use: types, forms, device and components
    shell/          The frame: navigation, locking and the open book
    styles/         The common styles
tests/            Fast tests, in folders by subject like the code
scripts/          Build, checks, benchmark and screenshots
docs/             The rules and how each part works
```

Amounts are whole paise, every entry balances to zero, and an entry's amounts are never edited. Each change is saved completely or not at all.

### Checks

```sh
bun run format        # format the source
bun run check         # types
bun run lint
bun run test          # all fast tests
bun run verify:quick  # format, types, lint and the main money tests
```

GitHub runs the format check, types, lint, all the tests and the build on every pull request. No test opens a real browser, so look at a changed screen yourself.

The screenshots and the benchmark need Chromium. Install it with `npx playwright install chromium`, then use `bun run screenshots` (after a build) or `bun run bench`.

## Read more

| Topic | Page |
| --- | --- |
| Before changing code | [Working rules](AGENTS.md) · [Financial invariants](docs/financial-invariants.md) · [Which tests cover what](docs/contributor-verification.md) |
| Cards | [EMI accounting](docs/card-emi.md) · [Rewards](docs/rewards-accounting.md) · [Card analytics](docs/card-analytics.md) |
| Statements | [Importing a PDF](docs/statement-import.md) · [Comparing it with your book](docs/statement-reconciliation.md) |
| Security | [Vault and backups](docs/vault-and-backups.md) · [Device unlock](docs/device-unlock.md) |
| Quality | [What is tested, and the limits](docs/verification.md) · [Past faults and their tests](docs/regression-ledger.md) |
| Design | [Interface](docs/design.md) · [Category icons](docs/category-icons.md) |
