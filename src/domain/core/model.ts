import type { StatementReconciliation, StatementReviewCommand } from '../statements/statement-reconciliation'
import type { StatementSessionCommand } from '../statements/statement-session'
import type { StatementPreferences } from '../statements/statement-validation'
import type { StatementImport } from '../statements/statement-import'
/** Money is signed INR paise. Negative account balances denote liabilities. */
export type Paise = number
export type Id = string
export type Day = string
export type Kind = 'bank' | 'wallet' | 'cash' | 'card' | 'loan' | 'person' | 'investment' | 'fd' | 'insurance'
export const liquidKinds: Kind[] = ['bank', 'wallet', 'cash']
export const holdingKinds: Kind[] = ['investment', 'fd', 'insurance']

export interface Account {
  type: 'account'
  id: Id
  name: string
  kind: Kind
  balance: Paise
  limit?: Paise
  cycleDay?: number
  dueDay?: number
  institution?: string
  lastFour?: string
  archived?: boolean
  receivable?: Paise
  payable?: Paise
  /** How to place transactions dated on this card’s closing day when source evidence is absent. */
  closingDayNextBill?: boolean
}
export interface Category {
  id: Id
  name: string
  tint: string
  icon: string
  archived?: boolean
}
export interface Catalog {
  type: 'catalog'
  id: 'catalog'
  months: string[]
  categories: Category[]
  merchants: string[]
  tags: string[]
}
export interface Project {
  type: 'project'
  id: Id
  name: string
  kind: 'trip' | 'project'
  start: Day
  end?: Day
  goal?: Paise
  color: string
  notes?: string
  people: Id[]
  status: 'open' | 'complete'
}
export interface Budget {
  type: 'budget'
  id: Id
  category: Id
  amount: Paise
  month: string
}
export interface Reserve {
  type: 'reserve'
  id: Id
  name: string
  account: Id
  amount: Paise
  goal?: Paise
  loanPlan?: Id
  lastLoanDay?: Day
}
export interface Statement {
  type: 'statement'
  id: Id
  name: string
  card: Id
  start: Day
  close: Day
  due: Day
  total: Paise
  minimum: Paise
  ledger: Paise
  /** Closing-day payments present at this recording and their contribution to the saved close. */
  closingPayments: { entry: Id; counted: boolean }[]
  /** Then-active movable charge legs dated within the recorded cycle and their saved closing side. */
  closingCharges: { entry: Id; counted: boolean }[]
  rounding: boolean
  paid: Paise
  roundingEntry?: Id
  roundingDelta?: Paise
  sameDayPayment?: Paise
  /** Explicit issuer-confirmed credits, separate from payments and the printed bill. */
  creditApplied?: Paise
  minimumCreditApplied?: Paise
  sameDayCredit?: Paise
  /** Signed card movements dated inside this period but confirmed on the next bill. */
  deferred?: Paise
  /** Canonical statement creation or last explicit edit, not repayment updates. */
  recordedBy?: Id
  /** The closing-day rule confirmed for this bill, independent of future card settings. */
  closingDayNextBill?: boolean
  /** What a changed closing date took off this bill. The right date puts it back. */
  released?: ReleasedLink[]
  /** Entered by mistake. Kept for the audit trail and left out of every calculation. */
  withdrawn?: Day
}
/** A payment, credit or charge as it was linked to a bill. */
export interface ReleasedLink {
  entry: Id
  statement?: true
  allocation?: Paise
  statementCredit?: StatementCredit
}
/** Exact INR paise per a positive whole number of points, not a cash account. */
export interface RewardRate {
  points: number
  value: Paise
}
export interface RewardProgram {
  type: 'reward-program'
  id: Id
  card: Id
  name: string
  checkout?: RewardRate
  statement?: RewardRate & { minimumPoints: number }
}
export interface RewardUse {
  card: Id
  points: number
  rate: RewardRate
  value: Paise
  minimumPoints?: number
}
export interface StatementCredit {
  id: Id
  amount: Paise
  minimum?: Paise
}
export interface Rewards {
  type: 'reward'
  id: Id
  card: Id
  date: Day
  points: number
  note: string
  kind: 'earn' | 'adjust' | 'expire' | 'checkout' | 'statement-credit' | 'return'
  entry?: Id
  rate?: RewardRate
  value?: Paise
  minimumPoints?: number
}
export interface CashbackExpectation {
  type: 'cashback-expectation'
  id: Id
  purchase: Id
  day: Day
  rateBps?: number
  amount?: Paise
}
export interface CashbackLink {
  type: 'cashback-link'
  id: Id
  purchase: Id
  entry: Id
  day: Day
}
export interface Subscription {
  type: 'subscription'
  id: Id
  name: string
  amount: Paise
  category: Id
  account: Id
  next: Day
  cadence: 'monthly' | 'quarterly' | 'yearly'
  status: 'active' | 'paused' | 'cancelled'
  reminder: boolean
  lastPaid?: Day
  anchorDay?: number
}
export interface Template {
  type: 'template'
  id: Id
  name: string
  amount: Paise
  account: Id
  category: Id
  merchant?: string
  note?: string
  tags?: string[]
}
export type EmiOffer = 'regular' | 'upfront' | 'cashback' | 'zero'
export interface CardTerms {
  offer: EmiOffer
  checkout: Paise
  payInFull: Paise
  down: Paise
  booked: Paise
  aprBps: number
  booking: Day
  basis: 'monthly' | '30-day' | 'actual-365'
  firstDays?: number
  gstBps: number
  feeExGst: Paise
  feeTaxOverride?: Paise
  offset: Paise
  offerDate?: Day
}
export interface CardComponents {
  principal: Paise
  interest: Paise
  interestGst: Paise
  fee: Paise
  feeGst: Paise
  adjustment: Paise
}
export interface ActualBill extends CardComponents {
  day: Day
  statement?: Id
  remaining?: Paise
  issuerDay?: Day
  /** Separate ledger posting for GST printed on a later HDFC bill. */
  laterTax?: { entry: Id; day: Day; amount: Paise }
}
export interface Installment {
  id: Id
  due: Day
  principal: Paise
  interest: Paise
  fee: Paise
  paidPrincipal: Paise
  paidInterest: Paise
  paidFee: Paise
  interestGst?: Paise
  feeGst?: Paise
  roundingDelta?: Paise
  actual?: ActualBill
  prior?: CardComponents
}
export interface LoanTerms {
  aprBps: number
  emi: Paise
  months: number
  first: Day
  mode: 'tenure' | 'emi'
  effective: Day
  asOf?: Day
  anchorDay?: number
}
export interface Plan {
  type: 'plan'
  id: Id
  name: string
  debt: Id
  purchase?: Id
  project?: Id
  person?: Id
  certainty: 'exact' | 'estimated'
  noCost: boolean
  subsidy: Paise
  installments: Installment[]
  loanTerms?: LoanTerms
  cardTerms?: CardTerms
  emiAccount?: Id
  offsetNet?: Paise
  offsetPosted?: Day
  closed?: Day
  closeBill?: ActualBill
  staleQuote?: boolean
  converted?: Day
  cancelled?: Day
  /** Immutable issuer loan identity; separate from the user’s editable name. */
  issuerLoan?: string
  /** An opening unbilled balance, not a new purchase or an expense. */
  adopted?: { source: Id; first: number; total: number; opening: Id }
}
export interface Holding {
  type: 'holding'
  id: Id
  name: string
  account: Id
  invested: Paise
  next?: Day
  expected?: Paise
  lastPaid?: Day
  cadence?: 'once' | 'monthly' | 'yearly'
  note?: string
  entry?: Id
  anchorDay?: number
}
export interface Share {
  person: Id
  amount: Paise
  refunded: Paise
  settled: Paise
}
export interface Claim {
  type: 'claim'
  id: Id
  total: Paise
  refunded: Paise
  own: Paise
  ownRefunded: Paise
  shares: Share[]
  project?: Id
  category: Id
  funding: Funding[]
  cashback: Paise
  plans: Id[]
  reversed?: boolean
  rewardUse?: RewardUse
}
export interface Obligation {
  type: 'obligation'
  id: Id
  person: Id
  source: Id
  day: Day
  label: string
  kind: 'share' | 'lend' | 'borrow' | 'opening' | 'adjustment'
  original: Paise
  remaining: Paise
  purchase?: Id
}
export interface Reconciliation {
  type: 'reconciliation'
  id: Id
  account: Id
  day: Day
  reported: Paise
  before: Paise
  change: Paise
  entry?: Id
  note: string
  mode?: 'reconciliation' | 'valuation'
}
export interface Correction {
  type: 'correction'
  id: Id
  original: Id
  reversal: Id
  replacement?: Id
  day: Day
  reason: string
}
export interface ReceiptLink {
  type: 'receipt-link'
  id: Id
  receipt: Id
  entry: Id
  added: Day
  removed?: Day
  name?: string
  mime?: string
  size?: number
}
export interface ScheduleRevision {
  type: 'schedule-revision'
  id: Id
  plan: Id
  day: Day
  previous: Installment[]
  previousLoanTerms?: LoanTerms
  previousStaleQuote?: true
  after?: Installment[]
  afterStaleQuote?: true
  previousIssuerLoan?: string
  afterIssuerLoan?: string
}
/** Audit record of a movement linked to, moved between or released from a bill. */
export interface BillLink {
  type: 'bill-link'
  id: Id
  entry: Id
  day: Day
  previous: BillState
  after?: BillState
}
export interface BillState {
  statement?: Id
  statementCredit?: StatementCredit
  nextCycle?: Id[]
  statementAllocations?: Entry['statementAllocations']
}
/** A deleted entry can be restored for thirty days. Both postings stay in the journal. */
export interface Deletion {
  type: 'deletion'
  id: Id
  entry: Id
  reversal: Id
  day: Day
  restored?: Id
}
export interface Amendment {
  type: 'amendment'
  id: Id
  entry: Id
  day: Day
  previous: Pick<Entry, 'label' | 'note' | 'merchant' | 'tags' | 'time'>
}
export interface Reversed {
  type: 'reversed'
  id: Id
  by: Id
}
export type Document =
  | StatementPreferences
  | StatementReconciliation
  | StatementImport
  | BillLink
  | Deletion
  | Obligation
  | Reconciliation
  | Correction
  | ReceiptLink
  | ScheduleRevision
  | Amendment
  | Reversed
  | Account
  | Catalog
  | Project
  | Budget
  | Reserve
  | Statement
  | Rewards
  | RewardProgram
  | CashbackExpectation
  | CashbackLink
  | Subscription
  | Template
  | Plan
  | Holding
  | Claim
export type Editable = Project | Budget | Reserve | Subscription | Template | Holding

export interface Funding {
  account: Id
  amount: Paise
}
export interface Leg {
  account: Id
  delta: Paise
}
export type EventKind =
  | 'purchase'
  | 'income'
  | 'transfer'
  | 'opening'
  | 'adjustment'
  | 'refund'
  | 'cashback'
  | 'card-payment'
  | 'lend'
  | 'borrow'
  | 'settle-in'
  | 'settle-out'
  | 'loan-draw'
  | 'emi-payment'
  | 'valuation'
  | 'reversal'
  | 'emi-convert'
  | 'emi-bill'
  | 'emi-offset'
  | 'emi-close'
  | 'emi-adopt'
  | 'emi-tax'
  | 'statement-rounding'
  | 'reward-credit'
  | 'loan-contribution'
export interface Entry {
  id: Id
  day: Day
  time?: string
  timeFilled?: true
  issuerDay?: Day
  kind: EventKind
  label: string
  amount: Paise
  own: Paise
  legs: Leg[]
  category?: Id
  project?: Id
  person?: Id
  linked?: Id
  statement?: Id
  merchant?: string
  tags?: string[]
  note?: string
  receipt?: Id
  receipts?: Id[]
  reversalKind?: EventKind
  installment?: Id
  cardPaymentTo?: Id
  allocations?: { obligation: Id; amount: Paise }[]
  statementAllocations?: { id: Id; amount: Paise }[]
  projectSettlements?: { project: Id; amount: Paise }[]
  shares?: { person: Id; amount: Paise }[]
  split?: Funding[]
  rewardUse?: RewardUse
  statementCredit?: StatementCredit
  loanReserve?: { id: Id; amount: Paise }
  /** Cards on which the user confirmed this charge is on the following bill. */
  nextCycle?: Id[]
  /** The renewal or premium date this posting paid, the payment before it, and the
   * date that became due next. */
  occurrence?: { due: Day; lastPaid?: Day; next?: Day }
  /** Set on an entry that no longer counts, with the posting that cancels it. */
  voided?: { by: Id; how: 'reversed' | 'corrected' | 'deleted' }
  /** A deleted entry or its cancelling posting: kept in the journal, left out of lists. */
  hidden?: true
  roundingUndo?: true
  /** Delta from a prior rounding adjustment to a newly confirmed net amount. */
  roundingRevision?: true
  income: Paise
  spend: Paise
  cashback: Paise
  refund: Paise
  cashIn: Paise
  cashOut: Paise
}
export interface Slice {
  gross: Paise
  own: Paise
  recovered: Paise
  refunded: Paise
  expected: Paise
}
export interface Rollup {
  month: string
  entries: number
  income: Paise
  spend: Paise
  cashback: Paise
  refund: Paise
  cashIn: Paise
  cashOut: Paise
  categories: Record<string, Paise>
  days: Record<string, Paise>
  accounts: Record<Id, Record<Day, Paise>>
  projects: Record<Id, Slice>
  cardPayments?: Record<Id, Record<Day, Paise>>
  rewardCredits?: Paise
  rewardSavings?: Paise
}
export interface Attachment {
  id: Id
  name: string
  mime: string
  bytes: Uint8Array<ArrayBuffer>
}
export interface Meta {
  id: Id
  day: Day
  time?: string
  timeFilled?: true
  issuerImport?: true
  manual?: boolean
  label: string
  note?: string
  merchant?: string
  tags?: string[]
  receipt?: Id
}
/** A persisted manual choice is tied to the live closing bill that was shown.
 * Undefined means the posting came from a non-form path; null is a checked absence. */
export interface BillPaymentChoice {
  statement?: Id
  beforeClose?: true
  expectedClosingBill?: Id | null
}
export type Command =
  | StatementSessionCommand
  | (Meta & { type: 'statement-preferences'; missingTime?: string; tolerance?: number })
  | (Meta & StatementReviewCommand)
  | (Meta & { type: 'account'; account: Account; opening: Paise })
  | (Meta & { type: 'catalog'; categories?: Category[]; merchant?: string; tag?: string })
  | (Meta & { type: 'save'; record: Editable; replaces?: Id })
  | (Meta & {
      type: 'purchase'
      funding: Funding[]
      category: Id
      shares: { person: Id; amount: Paise }[]
      project?: Id
      subscription?: Id
      subscriptionDue?: Day
      holding?: Id
      holdingDue?: Day
      pastRenewal?: true
      nextCycle?: Id[]
      redemption?: { card: Id; points: number }
      checkout?: Paise
    })
  | (Meta & {
      type: 'income' | 'cashback' | 'refund'
      account: Id
      amount: Paise
      purchase?: Id
      allocation?: { own: Paise; shares: { person: Id; amount: Paise }[] }
      category?: Id
      statementCredit?: StatementCredit
    })
  | (Meta & { type: 'transfer'; from: Id; to: Id; amount: Paise })
  | (Meta & { type: 'adjustment' | 'valuation'; account: Id; amount: Paise; absolute?: boolean })
  | (Meta & BillPaymentChoice & { type: 'card-payment'; funding: Funding[]; card: Id; purchase?: Id })
  | (Meta & {
      type: 'statement'
      statement: Omit<
        Statement,
        | 'type'
        | 'paid'
        | 'ledger'
        | 'closingPayments'
        | 'closingCharges'
        | 'creditApplied'
        | 'minimumCreditApplied'
        | 'sameDayCredit'
        | 'deferred'
        | 'released'
        | 'withdrawn'
      >
    })
  | (Meta & { type: 'statement-import'; staged: StatementImport })
  | (Meta & { type: 'statement-import-discard'; importId: Id })
  | (Meta & {
      type: 'statement-import-reactivate'
      previous: Id
      card: Id
      issuerRounding?: Paise
      defaultTime?: string
    })
  | (Meta & { type: 'statement-withdraw'; statement: Id })
  | (Meta & { type: 'card-closing-preference'; card: Id; nextBill?: boolean })
  | (Meta & { type: 'statement-payment-allocation'; entry: Id; bill: Id; restore?: true; prior?: Id })
  | (Meta & { type: 'bill-link'; entry: Id; statement?: Id; amount?: Paise; minimum?: Paise; nextCycle?: Id[] })
  | (Meta & { type: 'reward'; card: Id; points: number; kind: 'earn' | 'adjust' | 'expire' })
  | (Meta & { type: 'reward-program'; program: RewardProgram })
  | (Meta & { type: 'reward-credit'; card: Id; points: number; amount: Paise; statementCredit?: StatementCredit })
  | (Meta & { type: 'cashback-expectation'; purchase: Id; rateBps?: number; amount?: Paise })
  | (Meta & { type: 'link-cashback'; purchase: Id; credit: Id })
  | (Meta & {
      type: 'lend' | 'borrow' | 'settle-in' | 'settle-out'
      person: Id
      account: Id
      amount: Paise
      purchase?: Id
      obligation?: Id
    })
  | (Meta & { type: 'loan-draw'; loan: Id; account: Id; amount: Paise })
  | (Meta & { type: 'loan-revise'; plan: Id; terms: LoanTerms })
  | (Meta & { type: 'loan-contribution'; plan: Id; account: Id; amount: Paise })
  | (Meta & { type: 'plan'; plan: Plan })
  | (Meta &
      BillPaymentChoice & {
        type: 'emi-payment'
        plan: Id
        installment: Id
        funding: Funding[]
        loanActual?: { principal: Paise; interest: Paise; fee: Paise; reserve: Paise; next: Day }
      })
  | (Meta & { type: 'emi-convert'; plan: Id })
  | (Meta & { type: 'emi-adopt'; plan: Plan; source: Id; first: number; total: number })
  | (Meta & { type: 'emi-tax'; card: Id; amount: Paise; plan?: Id; installment?: Id; reference?: string })
  | (Meta & { type: 'emi-bill'; plan: Id; installment: Id; actual: ActualBill; issuerLoan?: string })
  | (Meta & { type: 'emi-offset'; plan: Id; account: Id; amount: Paise; clawback: boolean })
  | (Meta & { type: 'emi-close'; plan: Id; actual: ActualBill })
  | (Meta & { type: 'plan-cancel'; plan: Id })
  | (Meta & { type: 'remove-budget'; budget: Id })
  | (Meta & { type: 'delete' | 'restore'; entry: Id })
  | (Meta & { type: 'reversal'; entry: Id; how?: 'corrected' | 'deleted'; statementUndo?: Id; keepQuote?: true })
  | (Meta & { type: 'amend'; entry: Id })
  | (Meta & { type: 'reconcile'; account: Id; reported: Paise })
  | (Meta & { type: 'requote'; plan: Id; installments: Installment[]; certainty: 'exact' | 'estimated' })
  | (Meta & { type: 'receipt-add' | 'receipt-remove'; entry: Id; attachment: Id })
  | (Meta & { type: 'correct'; entry: Id; replacement?: SimpleCommand; reason?: string })
  /** With a revision, the batch is saved only on the book that its preview showed. */
  | (Meta & { type: 'batch'; postings: SimpleCommand[]; expectedRevision?: number })
export type SimpleCommand =
  | Extract<Command, { type: 'purchase' | 'transfer' }>
  | (Meta & { type: 'income'; account: Id; amount: Paise })
  | (Meta & { type: 'valuation' | 'adjustment'; account: Id; amount: Paise; absolute?: boolean })

export interface Reader {
  document<T extends Document>(id: Id): Promise<T | undefined>
  entry(id: Id): Promise<Entry | undefined>
  month(month: string): Promise<Rollup | undefined>
  list<T extends Document>(kind: T['type']): Promise<T[]>
  related?<T extends Document>(kind: T['type'], field: string, value: Id): Promise<T[]>
  /** Every entry that moved this account between two days, both included. */
  movements(account: Id, from: Day, through: Day): Promise<Entry[]>
  /** Entries linked to one record across all accounts, with inclusive dates. */
  linkedEntries(linked: Id, from: Day, through: Day): Promise<Entry[]>
  /** The command that recorded an entry, when this book still has it. */
  recorded?(id: Id): Promise<Command | undefined>
  operationRevision?(id: Id): Promise<number | undefined>
}
export interface Patch {
  docs: Document[]
  entry?: Entry
  rollup?: Rollup
  entries?: Entry[]
  rollups?: Rollup[]
  removeReceipts?: Id[]
  removeDocs?: Id[]
}
export const defaultCatalog = (): Catalog => ({
  type: 'catalog',
  id: 'catalog',
  months: [],
  tags: [],
  merchants: [],
  categories: [
    { id: 'food', name: 'Food & cafes', tint: '#d9b5d3', icon: 'coffee' },
    { id: 'home', name: 'Home & bills', tint: '#a9bfab', icon: 'house' },
    { id: 'groceries', name: 'Groceries', tint: '#e5c792', icon: 'basket' },
    { id: 'travel', name: 'Travel', tint: '#b4b3db', icon: 'plane' },
    { id: 'transport', name: 'Getting around', tint: '#a7bfd0', icon: 'train' },
    { id: 'shopping', name: 'Shopping', tint: '#dcac9a', icon: 'bag' },
    { id: 'tools', name: 'Software & AI', tint: '#b6b5d4', icon: 'spark' },
    { id: 'fees', name: 'Interest & fees', tint: '#d2bcab', icon: 'wallet' },
    { id: 'health', name: 'Health', tint: '#bdcda9', icon: 'heart' },
    { id: 'other', name: 'Other', tint: '#cfc6ba', icon: 'dot' },
  ],
})

/** Every member of a union, as a list. A missing or misspelled one does not compile. */
export const everyKind = <Kind extends string>(kinds: Record<Kind, true>) => Object.keys(kinds) as Kind[]
