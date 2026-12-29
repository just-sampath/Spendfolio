# V2 · Local credit card statement import
## What the importer does

In **Credit cards → Statement imports → Import PDF**, pick a statement for the selected card. The app reads embedded text or, when necessary, scans the page with a local English OCR worker. PDFs locked by the issuer can be opened with their existing password. The preview keeps printed bill figures separate from row totals, lists missing or conflicting fields and dates, and never treats an incomplete scan as a verified book. Understood rounding of at most ₹1 can be explicitly noted when the bill is the only discrepant value. It does not change an amount or create a rounding entry.

**Save for review** stores only normalized source evidence in the existing encrypted vault. It does not create a card statement, transaction, categorization, reward redemption, loan movement, bill payment, or balance change. It does not retain the PDF, its filename, a page image, or the password. The sample book is memory-only.

Native and scanned PDFs are supported for the tested Slice, Scapia/Federal Bank, and HDFC layouts. SBI Card statements are read from their embedded text. That layout follows published samples and has not yet been tried on a real statement. Purchases marked M, which moved to an EMI, are left out as the issuer leaves them out of its totals, and tax lines without a date take the closing date. HDFC’s table of international transactions is not read, so a month with foreign spending stays unconfirmed. Generic tables require an explicit INR declaration or INR amount-column label; choosing an INR card is not currency evidence. Explicitly foreign, conflicting or unverified currencies are not imported. The generic layout has no assumed headline balance formula. Blank, damaged or unsupported sections may require the manual entry flow. Date or monetary details not present in the source are not copied from the selected card or today's date. A year omitted by an issuer can be resolved only from an unambiguous compatible cycle; the record and preview identify that derivation.

The reader compares the masked card number on the first page with the last digits saved for the chosen card. If they differ, the preview says so, names another saved card that fits, and saves only after a separate confirmation. The number is not stored.

In a layout without its own reader, a line that looks like a payment but has no credit sign is left out with a warning. It is never offered as a purchase.

For HDFC and Scapia scans, explicit amount-cell signs such as CR, DR, or + are read separately from the digits. Green credit ink cannot override an explicit debit mark. If the original amount crop and the full-cell read disagree on a green credit, only a set of readings that uniquely matches the printed credit subtotal can be used. Black ink alone is not evidence of a charge: unsigned scan rows need safe amount readings and corroborating printed credit and debit subtotals. Scapia may leave one paise of debit difference visible and unresolved; that is not accepted as rounding. Ambiguous rows are omitted with a source warning, not offered as purchases or used to prove a bill. Check the original before making a manual entry.

The offline shell caches local program and engine files, not documents or extraction output. An update downloads only the files whose content changed. The engine files for browsers without WebAssembly SIMD stay on the server and need a connection. The reader does not connect to a CDN: the build pins PDF.js, Tesseract.js, Tesseract core and English language data, lazily starts their workers, and ships notices in the deployed assets. PDF parsing ignores forms and actions. The file limit is 24 MiB, 36 pages and 1,500 usable rows; individual page sizes, rendered pixels and the total processing time are bounded. High-resolution scans take longer than text PDFs. They can be cancelled.

## Source contract for V3 and V4

See [the domain types](../src/domain/statement-import.ts), [repository](../src/data/repository.ts), and [PDF adapter](../src/data/statement-pdf). Keep the structured source evidence immutable. Use a separate record for reconciliation decisions and analytical provenance.

| Field | Promise |
| --- | --- |
| Statement import ID | `statement-import:<SHA-256 of exact PDF bytes>`. Reopening the same source is idempotent across cards and vault tabs. On the same card, active sources with identical known closing dates or overlapping known periods cannot both be staged, even if their bytes differ. |
| `data.version` | 1. `issuer` is a layout identifier, not proof of identity. `currency` is INR. |
| `card` | The existing card account chosen by the person. PDF identity is not silently mapped onto an account. |
| `data.period` | Optional source `start`, `close`, `statementDate`, `due` (ISO local dates). A statement generation date is not automatically a closing date. `yearDerived` names any year resolved against the source's dated rows/printed cycle. Missing dates are not inferred from transaction bounds. Confirmed template fields can include a later Scapia page’s labeled billing cycle or the separate HDFC due-date cell. Conflicting evidentiary dates remain unresolved; activity outside a printed period does not extend it. Scapia dates an instalment on the statement date, the day after the close, and bills it on that statement, so the row keeps its date and is posted on the close. HDFC dates the tax on last month’s EMI on the previous close, so that row is posted on the first day of the cycle. |
| `data.printed` | Independently extracted labels. Each value is signed integer paise where appropriate. Unknown differs from zero. `totalDue` is printed, not outstanding.|
| `data.rows` | Stable `row:N` identity within a source; positive paise and explicit `charge` or `credit`. Optional time remains absent if the issuer omitted it. Kind is a suggestion only. Preserve identical but distinct rows and link using the pair of import ID and row ID. |
| `data.pages`, `data.issues` | Source page count, text/scan method by page, and unreadable/ambiguous/unsupported evidence. Rows use 1-based page references. |
| `assessStatementImport` | Runtime-derived checks. `figures-match` applies only to compared totals; it is not an OCR accuracy certificate or a ledger reconciliation. Do not equate an unmatched credit with repayment, refund or cashback. |
| `reviewed.issuerRounding` | Explicit source notation only; never an accounting adjustment. |
| `discarded` | Optional local audit marker for an unposted source taken out of review. An eligible source may have dates confirmed, but no row decisions, source postings or bill association. It is not a deletion or a financial movement. |

Stage through `ledger.command({type:'statement-import',id,day,label,staged})`. Find imports by card with `ledger.relatedPage('statement-import','card',cardId,limit,cursor)` or by source ID with `ledger.document`. If the wrong PDF blocks a corrected one, use **Discard unposted import** in the import list and explicitly confirm. Its evidence stays in history, but it no longer blocks a replacement. Confirming just the dates does not block this recovery. A source with decisions, postings, an attached bill, or a bill created from the review cannot be discarded. Restore checks the original staging, any date confirmations, and the later discard in order. No new physical store or storage migration is required. Use the current app to restore backups that contain the new discard operation.

V3 keeps a separate decision history, requires explicit confirmation and revalidates effective links against actual card movements. See [statement reconciliation](statement-reconciliation.md) for date and rounding rules, the posting workflow, and the read-only V4 contract.

## Test materials

`tests/fixtures/statement-pdf/` contains fabricated examples only (plain, password protected and image-only). The generator uses ReportLab and Pillow, but CI uses the checked-in synthetic fixtures and needs neither. Owner-supplied statements are private and never checked in, attached to CI or used in public screenshots.
