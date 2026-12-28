# Spendfolio interface

Spendfolio uses one visual language across the private book: a quiet reading surface for ledger facts, raised keys for actions, and a single yellow accent for the primary action. Tabular figures keep rupee and paise amounts aligned. Text, signs and shape accompany status colours. Light and dark modes share the same components and hierarchy.

- **Today:** available liquid money after reserves, clearly before upcoming obligations. The next recorded card bill and recent activity appear early, including on compact phones. Details still show net worth, debt and friend balances independently.
- **Entry:** one editable native amount input, an optional on-screen keypad, date and required local time, optional notes, and editable quick templates. The keypad writes to that same real input; allocation, validation, saving and history use the existing ledger. The action deck stays visible when the form scrolls or the viewport gets shorter. The desktop side workbench is the same form.
- **Reading:** accounts group cash, cards, loans, savings and archived records. Card activity separates the issuer cycle from a calendar month. EMI cost, issuer installments and money between people remain distinct. Insights separate personal spending, cash flow and a scoped report builder.
- **Privacy:** the vault, backup, restore, Quick Unlock and immutable corrections use the pre-existing implementations. No simulated balances, automatic postings, hard-delete window or sync. The only new localStorage entry is a non-financial appearance preference. The two Reddit Sans variable families are OFL-1.1, bundled as local WOFF2 assets and included in the existing offline precache.

## Verification

Run the production build, unit tests and Chromium browser suite. Tests exercise real entry and corrections, keyboard-shortened viewports, unfunded and split checkout, exact statement and loan flows, encrypted backup and restore, and Quick Unlock with a virtual platform authenticator. Responsive coverage includes narrow and large phones, tablet portrait and landscape, laptop and 1080p desktop viewports. Pen pointer dispatch tests actual native controls. Representative screenshots are from the synthetic book, not an artwork or a prototype.

Physical hardware, OS-level keyboards, and physical biometric method selection are not implied by viewport, pen-event, short-window, or virtual-authenticator tests.
