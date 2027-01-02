# Indian credit-card EMI accounting

The **Indian credit-card EMI with issuer statement postings** checkbox changes the accounting workflow. A conventional directly repaid loan or card schedule still has its own simple schedule-and-pay flow.

## Terms and forecasts

A card plan stores the eligible checkout price, the price actually available for paying in full, any down payment, booked principal, lender APR and tenure, a booking date, first-period basis, GST rate or actual row overrides, fee before GST, and a confirmed or expected offset. Supported modes:

1. **Regular or converted after purchase:** interest is an extra cost unless a posted credit says otherwise.
2. **Upfront merchant subvention:** the original purchase records the discounted checkout. The discount is not posted as second income, cashback or refund.
3. **Separately posted cashback:** the original purchase remains at checkout price. The forecast shows the promised offset separately. It becomes a ledger credit only after the user confirms the issuer posted it. Posted clawbacks are retained as separate entries.
4. **True 0%:** APR and scheduled interest must be zero. Fees and fee tax can still be due.

The estimator discounts fixed pre-tax installments with integer fixed-point arithmetic, applies the requested first-period basis, rounds interest and taxes to paise, and leaves the last row with exactly zero remaining principal. It reports any estimated residual interest adjustment separately. For regular amortization, it derives a level installment from the booked principal. The lender may use different day counts, fee timing, tax rounding and repayment rules. Exact entered rows and actual issuer postings override estimates.

The ₹35,000 / 14% / six-month / ₹299 pre-GST fee example (30-day first period at 18% GST) produces ₹33,614.16 booked principal, ₹1,385.84 estimated merchant offset and interest, ₹249.45 GST on interest, a ₹6,256.74 first bill, and ₹35,602.27 all-in. The tested extra cost against ₹35,000 pay-in-full is ₹602.27. It is not a personalized credit offer.
Reference examples: [Indian Credit Card EMI Calculator](https://just-sampath.github.io/indian-credit-card-emi-calculator/), [SBI Card EMI terms and illustrations](https://www.sbicard.com/sbi-card-en/assets/docs/html/personal/offers/calculator/cal-tc.html) and [RBI credit card directions](https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13027).

## Posted movements

1. Record the purchase once against the actual card and any mixed funding. Enter the net posted purchase for an upfront offer or the full checkout for a separate cashback offer.
2. Create a plan linking that purchase. The quote alone does not change balances. A purchase can have several plans, and together they cannot take more than its card paid; each one takes the principal that was booked, whatever its instalments turn out to be. A plan can also cover card or loan debt without naming a purchase. One debt is never on both kinds: a new plan is refused when it and the plans already there would pay more than the card or loan owes. To move the debt to the purchase's own EMI, cancel the other plan first. On a card this also works after a payment while instalments remain: the payment stays and the rest of the plan goes. Converted principal is no longer in that balance, so it leaves room for other debt. Until the issuer converts it, instalments can be added, changed or removed, or the quote cancelled.
3. When the issuer converts the purchase, confirm the posting. The booked principal moves from card payable to a dedicated unbilled plan liability; net worth and spending do not change. Only the issuer's own postings move that liability; it cannot pay for something or be adjusted by hand.
4. When a statement installment posts, enter actual principal, interest, GST on interest, fee, fee GST, signed issuer rounding, posted date and optionally the statement. The posted date cannot be before the conversion. The statement can also be linked later from the entry. Principal moves from unbilled liability to card payable; actual interest, taxes and fees add finance cost once.
5. A separate bank-to-card payment pays the card payable. If a friend pays the card directly, link their original purchase share to reduce both the card payable and their receivable. No duplicate transaction expense is created.
6. Enter separately confirmed card refunds, cashback credits and clawbacks. Cashback cannot predate the purchase. No date may end with more clawbacks than received cashback for the offer, even when earlier movements are entered later or went to a different account. A partial refund or overpayment does not foreclose an EMI. An issuer closure explicitly moves all remaining unbilled principal and any confirmed fees/interest into posted card payable.

The card view shows posted payable, remaining linked bill, credit utilisation including linked unbilled principal, and unbilled plan principal separately. Credit issuers may use a different available-limit calculation. A forecast is never a financial posting or a suggestion that the issuer has processed anything.


### Actual principal variance

If an actual issuer row pays a different principal than forecast, the actual components are preserved and the entire remaining unbilled principal is deterministically redistributed over pending rows. Estimated interest/GST is recalculated; exact lender rows retain prior components and the quote is prominently marked as needing confirmation. A residual row remains when the final posted principal is short; users can enter a confirmed updated schedule without overwriting posted rows. Generic direct EMI payment cannot post against a statement-mode card plan. A card payment settles posted card payable, not its unbilled principal. Friend reimbursement and trip allocation are independent of the issuer debt.
