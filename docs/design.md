# Spendfolio interface

Spendfolio uses one visual language across the private book: a quiet reading surface for ledger facts, a distinct deep-green balance and issuer-bill surface, and a single yellow accent for the primary action. Controls use the same touch target, shape, border, focus and state; the tactile numeric keys are reserved for the entry pad. The UI-independent core remains the one write path. Tabular figures keep rupee and paise amounts aligned, and every amount shows its paise; only a number still being typed is left as typed. Text, signs and shape accompany status colours. Light and dark modes share the same components and hierarchy.

- **Today:** available liquid money after reserves, clearly before upcoming obligations. The next recorded card bill and recent activity appear early, including on compact phones. Details still show net worth, debt and friend balances independently.
- **Entry:** one editable native amount input, an on-screen keypad by default on touch and a hardware/device keyboard alternative by explicit choice. The amount input suppresses the software keyboard while the app keypad owns entry; typing another field collapses the app keypad. Everyday entries need only one optional note; the journal derives a short searchable label without losing the full note. Explicit descriptions and notes stay editable for templates and linked/corrected entries. Date and local time are required for manual postings, and missing submitted evidence cannot silently fall back to the opening day. The keypad writes to that same real input; allocation, validation, saving and history use the existing ledger. Changing the entry type keeps what was already typed. Mode-specific view components are deliberately replaceable; they share the typed native field contracts, draft controller and command readers. The action deck stays visible when the form scrolls or the viewport gets shorter. The desktop side workbench is the same form.
- **Reading:** accounts group cash, cards, loans, savings and archived records. Card activity separates the issuer cycle from a calendar month. EMI cost, issuer installments and money between people remain distinct. Insights open on this month's personal spending. Cash flow and the report builder start on six months, and dates, accounts and a merchant chosen in the report builder apply to all three, and are named under the title. What is ticked under Include counts only in the report builder, and never changes cash flow. Insights hides the header's month control, which would not change them. Dates in the wrong order show no figures and cannot be exported. In Activity, Clear filters takes off what was added there and keeps the dates, and the scope that a link opened with. An entry's details show what moved first, and rarely used actions sit under More actions. On a phone an instalment is one line that opens to show its parts. GST that came on a later bill is named beside the instalment, and is not in the amount that its own bill paid.
- **Putting things right:** a corrected or reversed entry stays in the journal, struck through and marked. A deleted entry leaves every balance, bill and total at once, waits under Recently deleted at the end of Activity, and can be restored for 30 days. It comes back as it was: on the same side of a bill’s close, against the same bill, debts and renewal date. An entry whose purchase is also deleted waits until that purchase is back. Totals leave out an entry that was corrected or taken back on its own date, together with the posting that cancels it, under every filter. A refund counts under its purchase’s merchant and tags unless it was given a merchant of its own, and so does an entry reversed on a later day. Before a new closing date is saved, the form names what it takes off the bill, and the right date puts that back. A saved valuation or balance check is marked when its posting is deleted, corrected or reversed. Its record stays sealed in the vault after that, for the book's own history. A statement can be corrected, dates included, or withdrawn.
- **Privacy:** the vault, backup, restore and Quick Unlock keep all data on the device. No simulated balances, automatic postings or sync. The only new localStorage entry is a non-financial appearance preference. The two Reddit Sans variable families are OFL-1.1, bundled as local WOFF2 assets and included in the existing offline precache.

## Type, corners and selection

- `tokens.css` holds the only text sizes: 12, 13, 14, 16, 20 and 28px. A large figure uses `<Money large>`, which sizes itself to its card. Weights are 400, 500 and 600, with 700 only for large figures. Selecting something never changes its weight.
- Nothing is smaller than 12px, and text does not shrink on a phone. Phone fields use 16px so that the page does not zoom.
- An amount never breaks across lines. The label or button beside it wraps.
- A page is at most 1440px wide, and the top bar starts and ends with it. Accounts has two columns where a row still fits on one line in each.
- An entry's name is always shown in full. Its row follows the width of its own list, not of the window.
- Corners are 7, 10 or 15px, or a full pill. An inner corner is the outer one less the padding between them.
- Every panel heading row has the same minimum height, with or without a button.
- A selected switch is dark. Yellow marks only the main action.

## Controls

- On a tablet held sideways the amount keypad sits beside the entry form, so that it covers no field.
- Every target is at least 44 by 44px on a phone. Below 356px the brand mark gives up its place in the top bar, because Today is also in the bar below.
- Hover styles apply only where there is a mouse, so nothing stays lit after a tap. The page you are on is marked in the sidebar, the bottom bar and the top bar.
- A field that stops a save says why under the field, in the app's own words (`src/ui/shared/forms/field-messages.ts`). One listener covers every form.
- A negative amount is shown with a true minus sign. Exports and typed amounts use the plain hyphen.

## Verification

Use the fast type/lint/format, rendered form saves and financial checks during iteration. Do not rerun a complete suite per edit. Tests exercise rendered form saves, corrections, statement and loan flows, encrypted backup and restore, and Quick Unlock with a simulated authenticator. No automated test covers layout, touch, pen or the on-screen keyboard, so look at a visible change in a browser. Representative screenshots are from the synthetic book, not an artwork or a prototype.

Physical hardware, OS-level keyboards, and physical biometric method selection are not implied by viewport, pen-event, short-window, or virtual-authenticator tests.
