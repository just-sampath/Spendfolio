# V2 · Local credit card statement import
## What the importer does

In **Credit cards → Statement imports → Import PDF**, pick a statement for the selected card. The app reads embedded text or, when necessary, scans the page with a local English OCR worker. PDFs locked by the issuer can be opened with their existing password. The preview keeps printed bill figures separate from row totals, lists missing or conflicting fields and dates, and never treats an incomplete scan as a verified book. Understood rounding of at most ₹1 can be explicitly noted when the bill is the only discrepant value. It does not change an amount or create a rounding entry.

**Save for review** stores only normalized source evidence in the existing encrypted vault. It does not create a card statement, transaction, categorization, reward redemption, loan movement, bill payment, or balance change. It does not retain the PDF, its filename, a page image, or the password. The sample book is memory-only.

Native and scanned PDFs are supported for the tested Slice, Scapia/Federal Bank, and HDFC layouts. An explicit INR generic card table is supported conservatively; its headline balance formula is not assumed. Blank, foreign-currency, damaged, unknown and unsupported sections may require the manual entry flow. Date or monetary details not present in the source are not copied from the selected card or today's date. A year omitted by an issuer can be resolved only from an unambiguous compatible cycle; the record and preview identify that derivation.

The offline shell caches local program and engine files, not documents or extraction output. The reader does not connect to a CDN: the build pins PDF.js, Tesseract.js, Tesseract core and English language data, lazily starts their workers, and ships notices in the deployed assets. PDF parsing ignores forms and actions. The file limit is 24 MiB, 36 pages and 1,500 usable rows; individual page sizes, rendered pixels and the total processing time are bounded. High-resolution scans take longer than text PDFs. They can be canceled.

## V3 / V4 contract

See [the domain types](../src/domain/statement-import.ts), [repository](../src/data/repository.ts), and [PDF adapter](../src/data/statement-pdf). Keep the structured source evidence immutable. Use a separate record for reconciliation decisions and analytical provenance.

| Field | Promise |
| --- | --- |
| Statement import ID | `statement-import:<SHA-256 of exact PDF bytes>`. Reopening the same source is idempotent across cards and vault tabs. A second staged import with the same card and a known closing date is blocked, even if its bytes differ. |
| `data.version` | 1. `issuer` is a layout identifier, not proof of identity. `currency` is INR. |
| `card` | The existing card account chosen by the person. PDF identity is not silently mapped onto an account. |
| `data.period` | Optional source `start`, `close`, `statementDate`, `due` (ISO local dates). A statement generation date is not automatically a closing date. `yearDerived` names any year resolved against the source's dated rows/printed cycle. Missing dates are not inferred from transaction bounds. |
| `data.printed` | Independently extracted labels. Each value is signed integer paise where appropriate. Unknown differs from zero. `totalDue` is printed, not outstanding.|
| `data.rows` | Stable `row:N` identity within a source; positive paise and explicit `charge` or `credit`. Optional time remains absent if the issuer omitted it. Kind is a suggestion only. Preserve identical but distinct rows and link using the pair of import ID and row ID. |
| `data.pages`, `data.issues` | Source page count, text/scan method by page, and unreadable/ambiguous/unsupported evidence. Rows use 1-based page references. |
| `assessStatementImport` | Runtime-derived checks. `figures-match` applies only to compared totals; it is not an OCR accuracy certificate or a ledger reconciliation. Do not equate an unmatched credit with repayment, refund or cashback. |
| `reviewed.issuerRounding` | Explicit source notation only; never an accounting adjustment. |

Stage through `ledger.command({type:'statement-import',id,day,label,staged})`. Find imports by card with `ledger.relatedPage('statement-import','card',cardId,limit,cursor)` or by source ID with `ledger.document`. A restore checks the normalized evidence against the immutable staging operation. No new physical store or storage migration is required. Earlier app versions cannot restore a newer backup containing document kinds they do not understand.

V3 should match against actual account movements, present both sides and check the revision at confirmation. Never silently add postings based on OCR or carry printed balances into the ledger. Respect effective movement, reversals, shared purchases, unknown types, exact-fingerprint and semantic duplicate handling. Transactions predating a billing period or on its close need context, not blanket date substitution. V4 should keep source statement figures, matched ledger movements, unsettled value and estimates clearly separate.

## Test materials

`tests/fixtures/statement-pdf/` contains fabricated examples only (plain, password protected and image-only). The generator uses ReportLab and Pillow, but CI uses the checked-in synthetic fixtures and needs neither. Owner-supplied statements are private and never checked in, attached to CI or used in public screenshots.
