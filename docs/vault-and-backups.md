# Vault and backups

## How the book is encrypted

- Records and receipts are encrypted with AES-GCM through the browser's Web Crypto. The keys are derived on the device from the passphrase, with a random salt and PBKDF2-SHA-256 (600,000 iterations).
- The passphrase is never stored and cannot be recovered.
- While the book is unlocked, its key material stays in the open tab or a short-lived report worker, and briefly during device unlock setup.
- The book locks after 10 minutes without use. Locking it in one tab locks the others.
- [Device unlock](device-unlock.md) is optional. It wraps the existing key for one browser only. It does not store the passphrase, change how records are encrypted, or go into a backup.

## What a locked book still shows

Somebody who can read the browser's storage cannot see amounts, categories, account names or merchants. They can see:

- how many records of each type there are;
- which hidden references are equal and how often they appear, because lookups use keyed HMAC references;
- the order of entries within a month, and random entry identifiers.

The app does not protect the book from a compromised device, a browser extension, or an untrusted copy of the app.

## Backups

- A backup is one encrypted file, sealed in parts with the vault passphrase. A manifest covers the order and the number of all the parts.
- Every backup is read back and put through the restore checks before it is offered. One that would not restore says so, and does not count as the last backup.
- **Vault** shows the date of the last prepared backup and the estimated browser storage. A verified backup means it was checked and a download was requested, not that the browser saved it. Check your downloads; while this Vault screen stays open, **Download backup again** requests the same encrypted file.
- Clearing browser data, storage eviction, private browsing, or a different browser or address can make the book unavailable. Keep backups outside the browser, and test a restore before you rely on one.
- The CSV export of monthly totals is not encrypted and is not a backup.

## Restore

- Restore replaces the book. It does not merge two books.
- A backup can be of any size. It is read in steps.
- It checks the encryption, the identity of each record and how the records relate. It rebuilds the balances, monthly totals, debts and indexes on its own and compares them with the backup.
- The restored book is prepared beside the current one and takes over in a single step at the end. Until then you can cancel, and the current book stays as it was. Keep enough free storage for both.
- A backup with an invalid journal is refused, never silently repaired.
- Only the current backup format is accepted. Older vaults and backups are not converted, and files from other finance apps cannot be restored.
