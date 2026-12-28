# Functional feedback — without the design refresh

The selected mock designs are not being imported. This change addresses actionable behaviour from the mobile feedback with the existing styles, information architecture and offline vault.

## Daily journal

- Existing purchase splits are the amount **actually requested back** from each person. If a ₹100 net-funded purchase is notionally split equally but you request ₹30 from one friend, the app records ₹30 receivable and ₹70 personal spending. Only real receivables are created. Multiple friends may each have arbitrary paise amounts.
- Gross checkout minus actual cashpoints redemption is the funded amount. Multiple real funding sources can fund that remainder; points are not an account or cash. Full points redemption creates a purchase and points history but no fictitious funding source.
- Changed new/edit forms confirm before dismissal, browser Back or replacement with another form. No confirmation on pristine or successfully saved forms. Automatic vault security locking is not postponed.
- Corrections retain original posting, compensating posting and replacement with an automatically recorded correction reason. The original is struck through and marked, and neither it nor its compensating posting counts in money in or out. No mandatory explanation field; normal notes remain available.
- Newly entered actual transactions still use a mandatory local date and time; historical records with unknown time remain valid.

## Queries, accounts and cards

- Merchant filters select from the existing merchant catalogue (native keyboard/type-ahead selection).
- Report scopes select one or more accounts or all; each movement matches once. Net personal spend is attributed across actual funding legs in exact paise, with deterministic remainder allocation. Refunds follow the receiving account. Personal spending already excludes others' collectible shares, so collecting a reimbursement is neither income nor a second discount to spending.
- Income, personal spending and purchase reimbursements can be included separately. Net is income less personal spending; net liquid cash flow is shown separately. Earmarked external loan contributions are distinct and not income. Transfers/card payments do not count as spending. CSV uses the same computed scope and exact values, with current and period measures distinguished.
- Account-filtered bank history exposes current balance and matching transactions. Upcoming subscription renewals are explicitly named, not bank dues.
- Card activity supports both a recorded bill and a calendar month. Calendar uses the actual recorded local dates, never moves debt across dates, and is not an amount due. A bill-cycle view respects explicit same-day after-close settlements/credits, and charges confirmed as printed on the next bill. Posted card amounts are separate from points-only activity, and the printed bill is unchanged.

## Non-card loans

- Configure or revise a monthly reducing-balance forecast from lender-confirmed remaining principal, annual interest rate, effective date, next due date and either fixed EMI (revise remaining tenure) or fixed remaining term (recalculate EMI). Prior payments and previous schedules are retained; actual lender interest and fees need not equal the estimate. Future forecast rows create no cash movement.
- Actual loan principal/interest/fees are manually entered and funding is checked exactly. Only principal reduces debt; interest and fees are spending. A payment made before an instalment is due either pays it early or comes on top of it, and the form asks when the amounts do not show which.
- Family loan contribution receipts are real cash receipts assigned to a specific loan reserve, not ordinary income. The reserve subtracts from available cash; a linked actual principal payment explicitly releases the used reserve. Multiple receipts can be tracked with their own descriptions/date/time. Receipts may not exceed outstanding principal, reserved funding cannot be spent by unrelated movements, and payments cannot strand earmarked principal. The acquisition of outside funds changes recorded net worth, not income. No automatic classification of an external bank transfer.
- The new reserve and actual payment records are authenticated in the existing encrypted archive. The restore verifier independently checks journal links, exact amounts, reserve balances and revision references. Older archives remain compatible.
- Monthly amortization is an estimate, not an issuer or lender-specific daily-interest rule. For excess or returned family funding, reconcile the real-world allocation before recording a contribution; there is no automatic excess-contribution refund workflow.

## Deferred visual and security choices

The comparison's layout, colour, typography, visual account separation, custom number pad, compact entry reorganization, dark variants and other visual preferences remain for the later design pass. The existing passphrase encryption and automatic idle/page-hide lock are unchanged. Fingerprint/face quick unlock would need separate explicit security design: supported platform-authenticator/WebAuthn PRF encryption key wrapping with device-bound enrollment, user verification and passphrase fallback. Storing a passphrase, plaintext key or a PIN-only encrypted copy is not an acceptable substitute.
