# Spendfolio interface

Spendfolio uses one visual language across the private book: a quiet reading surface for ledger facts, raised keys for actions, and a single yellow accent for the primary action. Tabular figures keep rupee and paise amounts aligned, and every amount shows its paise; only a number still being typed is left as typed. Text, signs and shape accompany status colours. Light and dark modes share the same components and hierarchy.

- **Today:** available liquid money after reserves, clearly before upcoming obligations. The next recorded card bill and recent activity appear early, including on compact phones. Details still show net worth, debt and friend balances independently.
- **Entry:** one editable native amount input, an optional on-screen keypad, date and required local time, optional notes, and editable quick templates. The keypad writes to that same real input; allocation, validation, saving and history use the existing ledger. Changing the entry type keeps what was already typed. The action deck stays visible when the form scrolls or the viewport gets shorter. The desktop side workbench is the same form.
- **Reading:** accounts group cash, cards, loans, savings and archived records. Card activity separates the issuer cycle from a calendar month. EMI cost, issuer installments and money between people remain distinct. Insights separate personal spending, cash flow and a scoped report builder.
- **Putting things right:** a corrected or reversed entry stays in the journal, struck through and marked. A deleted entry leaves every balance, bill and total at once, waits under Recently deleted at the end of Activity, and can be restored for 30 days. Its record stays sealed in the vault after that, for the book's own history. A statement can be corrected, dates included, or withdrawn.
- **Privacy:** the vault, backup, restore and Quick Unlock keep all data on the device. No simulated balances, automatic postings or sync. The only new localStorage entry is a non-financial appearance preference. The two Reddit Sans variable families are OFL-1.1, bundled as local WOFF2 assets and included in the existing offline precache.

## Verification

Run the production build, unit tests and Chromium browser suite. Tests exercise real entry and corrections, keyboard-shortened viewports, unfunded and split checkout, exact statement and loan flows, encrypted backup and restore, and Quick Unlock with a virtual platform authenticator. Responsive coverage includes narrow and large phones, tablet portrait and landscape, laptop and 1080p desktop viewports. Pen pointer dispatch tests actual native controls. Representative screenshots are from the synthetic book, not an artwork or a prototype.

Physical hardware, OS-level keyboards, and physical biometric method selection are not implied by viewport, pen-event, short-window, or virtual-authenticator tests.
