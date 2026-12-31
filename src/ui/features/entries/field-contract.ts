import type { EntryMode, FormMode } from '../../shared/core/types'
import { checkFormFields } from '../../shared/forms/form-data'
import type { SubmittedForm } from '../../shared/forms/form-data'
import type { CardTerms, Holding, LoanTerms, Project, Subscription } from '../../../domain/core/model'
import { offerNames } from '../../../domain/cards/card-emi'

/** Native names used by the editor, draft, and command readers. The DOM name is
 * stable even when copy, layout, or the control used to edit it changes. */
export const entryField = {
  account: 'account',
  actualCredit: 'actual-credit',
  actualFee: 'actual-fee',
  actualFeeGst: 'actual-fee-gst',
  actualInterest: 'actual-interest',
  actualInterestGst: 'actual-interest-gst',
  actualPrincipal: 'actual-principal',
  actualRounding: 'actual-rounding',
  actualStatement: 'actual-statement',
  alternate: 'alternate',
  amount: 'amount',
  apr: 'apr',
  archived: 'archived',
  basis: 'basis',
  billAmount: 'bill-amount',
  billMinimum: 'bill-minimum',
  booked: 'booked',
  booking: 'booking',
  cadence: 'cadence',
  card: 'card',
  catColor: 'cat-color',
  catIcon: 'cat-icon',
  catCount: 'cat-count',
  catId: 'cat-id',
  catName: 'cat-name',
  category: 'category',
  certainty: 'certainty',
  checkout: 'checkout',
  checkoutPoints: 'checkout-points',
  checkoutValue: 'checkout-value',
  clawback: 'clawback',
  close: 'close',
  color: 'color',
  confirmed: 'confirmed',
  count: 'count',
  covers: 'covers',
  credit: 'credit',
  creditApplied: 'credit-applied',
  creditMinimum: 'credit-minimum',
  creditReference: 'credit-reference',
  creditStatement: 'credit-statement',
  cycle: 'cycle',
  day: 'day',
  debt: 'debt',
  down: 'down',
  due: 'due',
  emi: 'emi',
  end: 'end',
  expected: 'expected',
  fee: 'fee',
  feeEx: 'fee-ex',
  feeTax: 'fee-tax',
  first: 'first',
  firstDays: 'first-days',
  from: 'from',
  fundAccount: 'fund-account',
  fundCount: 'fund-count',
  fundValue: 'fund-value',
  goal: 'goal',
  gst: 'gst',
  instCount: 'inst-count',
  instDue: 'inst-due',
  instFee: 'inst-fee',
  instFeeGst: 'inst-fee-gst',
  instGst: 'inst-gst',
  instInterest: 'inst-interest',
  instPrincipal: 'inst-principal',
  institution: 'institution',
  interest: 'interest',
  invested: 'invested',
  lastfour: 'lastfour',
  limit: 'limit',
  loan: 'loan',
  loanMode: 'loan-mode',
  merchant: 'merchant',
  minimum: 'minimum',
  minimumPoints: 'minimum-points',
  month: 'month',
  months: 'months',
  next: 'next',
  nextCycle: 'next-cycle',
  noCost: 'no-cost',
  note: 'note',
  offer: 'offer',
  offerDate: 'offer-date',
  offset: 'offset',
  offsetAccount: 'offset-account',
  offsetAmount: 'offset-amount',
  opening: 'opening',
  ownRefund: 'own-refund',
  people: 'people',
  person: 'person',
  points: 'points',
  principal: 'principal',
  programName: 'program-name',
  project: 'project',
  projectKind: 'project-kind',
  purchase: 'purchase',
  purchaseId: 'purchase-id',
  rate: 'rate',
  receipt: 'receipt',
  refundCategory: 'refund-category',
  remaining: 'remaining',
  reminder: 'reminder',
  reported: 'reported',
  reserve: 'reserve',
  rewardKind: 'reward-kind',
  rounding: 'rounding',
  shareCount: 'share-count',
  sharePerson: 'share-person',
  shareValue: 'share-value',
  start: 'start',
  statement: 'statement',
  statementPoints: 'statement-points',
  statementValue: 'statement-value',
  status: 'status',
  subsidy: 'subsidy',
  tag: 'tag',
  tags: 'tags',
  time: 'time',
  title: 'title',
  to: 'to',
} as const

const fields = entryField
const batchColumns = ['kind', 'day', 'time', 'label', 'amount', 'account', 'category', 'to'] as const
const scheduleColumns = ['due', 'principal', 'interest', 'fee', 'tax', 'fee-tax'] as const

export const batchField = (column: (typeof batchColumns)[number], row: number) => `${column}-${row}` as const
export const scheduleField = (column: (typeof scheduleColumns)[number], row: string) => `${column}-${row}` as const
export const batchRowFields = (row: number) => batchColumns.map((column) => batchField(column, row))
export const scheduleRowFields = (row: string) => scheduleColumns.map((column) => scheduleField(column, row))
export const archiveCategoryField = (id: string) => `archive-${id}` as const
export const refundShareField = (person: string) => `refund-${person}` as const
export type EntryField =
  | (typeof entryField)[keyof typeof entryField]
  | ReturnType<typeof batchField | typeof scheduleField | typeof archiveCategoryField | typeof refundShareField>

/** The answers of each fixed list, with what the form calls them. */
export const projectKindNames = { trip: 'Trip', project: 'Project' } satisfies Record<Project['kind'], string>
export const projectStatusNames = { open: 'In progress', complete: 'Complete' } satisfies Record<
  Project['status'],
  string
>
export const subscriptionCadenceNames = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
} satisfies Record<Subscription['cadence'], string>
export const subscriptionStatusNames = {
  active: 'Active',
  paused: 'Paused',
  cancelled: 'Cancelled',
} satisfies Record<Subscription['status'], string>
export const holdingCadenceNames = { once: 'One-time', monthly: 'Monthly', yearly: 'Yearly' } satisfies Record<
  NonNullable<Holding['cadence']>,
  string
>
export const loanModeNames = {
  tenure: 'Keep EMI; change tenure',
  emi: 'Keep term; recalculate EMI',
} satisfies Record<LoanTerms['mode'], string>
export const firstPeriodNames = {
  monthly: 'APR ÷ 12',
  '30-day': '30-day pro-ration',
  'actual-365': 'Actual first days ÷ 365',
} satisfies Record<CardTerms['basis'], string>
export const listed = <Id extends string>(names: Record<Id, string>) => Object.keys(names) as Id[]
export const emiOffers = listed(offerNames)

export const rewardRateFields = {
  checkout: { points: fields.checkoutPoints, value: fields.checkoutValue },
  statement: { points: fields.statementPoints, value: fields.statementValue },
} as const

export const fundingFields = [fields.fundAccount, fields.fundValue] as const
export const shareFields = [fields.sharePerson, fields.shareValue] as const

const meta = [fields.title, fields.day, fields.time, fields.note, fields.merchant, fields.tags] as const
const linked = [fields.purchase, fields.purchaseId] as const
const statementCredit = [fields.creditStatement, fields.creditApplied, fields.creditMinimum] as const
const paid = [fields.account, fields.amount] as const
const person = [fields.person, ...paid] as const
const planRows = [
  fields.instDue,
  fields.instPrincipal,
  fields.instInterest,
  fields.instFee,
  fields.instGst,
  fields.instFeeGst,
] as const
const categoryRows = [fields.catId, fields.catName, fields.catColor, fields.catIcon] as const
const quote = [
  fields.offer,
  fields.checkout,
  fields.alternate,
  fields.down,
  fields.booked,
  fields.apr,
  fields.booking,
  fields.basis,
  fields.firstDays,
  fields.gst,
  fields.feeEx,
  fields.feeTax,
  fields.offset,
  fields.offerDate,
] as const
const actual = [
  fields.actualPrincipal,
  fields.actualInterest,
  fields.actualInterestGst,
  fields.actualFee,
  fields.actualFeeGst,
  fields.actualRounding,
  fields.remaining,
  fields.actualStatement,
] as const

const entryModes = {
  purchase: [
    fields.amount,
    fields.category,
    fields.project,
    fields.fundCount,
    ...fundingFields,
    ...shareFields,
    fields.shareCount,
    fields.nextCycle,
  ],
  income: paid,
  transfer: [fields.amount, fields.from, fields.to],
  refund: [...paid, ...linked, fields.ownRefund, fields.refundCategory],
  cashback: [...paid, ...linked, ...statementCredit],
  'card-payment': [fields.card, fields.statement, fields.fundCount, ...fundingFields, ...linked],
  adjustment: paid,
  valuation: paid,
  lend: person,
  borrow: person,
  'settle-in': [...person, ...linked],
  'settle-out': [...person, ...linked],
  'loan-draw': [...paid, fields.loan],
  reversal: [],
  amend: [],
} satisfies Record<EntryMode, readonly EntryField[]>

const forms = {
  account: [
    fields.opening,
    fields.institution,
    fields.lastfour,
    fields.limit,
    fields.cycle,
    fields.due,
    fields.archived,
  ],
  project: [fields.projectKind, fields.start, fields.end, fields.goal, fields.color, fields.people, fields.status],
  subscription: [...paid, fields.category, fields.next, fields.cadence, fields.status, fields.reminder],
  holding: [fields.account, fields.invested, fields.next, fields.expected, fields.cadence, fields.purchaseId],
  budget: [fields.category, fields.month, fields.amount],
  reserve: [...paid, fields.goal],
  template: [...paid, fields.category],
  catalog: [fields.catCount, ...categoryRows, fields.tag],
  batch: [],
  statement: [fields.start, fields.close, fields.due, fields.amount, fields.minimum, fields.rounding],
  rewards: [fields.card, fields.points, fields.rewardKind],
  'reward-program': [
    fields.programName,
    fields.checkoutPoints,
    fields.checkoutValue,
    fields.statementPoints,
    fields.statementValue,
    fields.minimumPoints,
  ],
  'reward-credit': [fields.card, fields.points, fields.actualCredit, ...statementCredit, fields.confirmed],
  reconcile: [fields.reported],
  plan: [
    ...linked,
    fields.debt,
    fields.project,
    fields.person,
    fields.noCost,
    fields.subsidy,
    ...quote,
    fields.instCount,
    ...planRows,
    fields.count,
    fields.first,
    fields.principal,
    fields.interest,
    fields.fee,
  ],
  'card-emi-post': [...actual, fields.offsetAccount, fields.offsetAmount, fields.clawback, fields.confirmed],
  installment: [fields.fundCount, ...fundingFields, fields.statement],
  'loan-payment': [
    fields.account,
    fields.principal,
    fields.interest,
    fields.fee,
    fields.reserve,
    fields.first,
    fields.covers,
  ],
  requote: [fields.certainty],
  'loan-revise': [fields.apr, fields.emi, fields.months, fields.first, fields.loanMode],
  'loan-contribution': paid,
  'cashback-expectation': [fields.rate, fields.expected],
  'link-cashback': [fields.credit, fields.creditReference],
  'receipt-add': [fields.receipt],
} satisfies Record<Exclude<FormMode, 'entry'>, readonly EntryField[]>

const multiple = [...fundingFields, ...shareFields, ...planRows, ...categoryRows, fields.people, fields.nextCycle]
const dynamicColumns = (field: string, columns: readonly string[], suffix: RegExp) =>
  columns.some((column) => field.startsWith(column + '-') && suffix.test(field.slice(column.length + 1)))

/** Whether an entry of this type has this field, whatever else decides if it is drawn. */
export const entryHasField = (mode: EntryMode, field: EntryField) =>
  (entryModes[mode] as readonly EntryField[]).includes(field)

export function checkEditorSubmission(
  submitted: SubmittedForm,
  form: FormMode,
  mode: EntryMode = 'purchase',
  boundRows?: readonly EntryField[],
) {
  const known = form === 'entry' ? [...meta, fields.receipt, ...entryModes[mode]] : [...meta, ...forms[form]]
  if (boundRows) {
    checkFormFields(submitted, [...known, ...boundRows], multiple)
    return
  }
  // A generic form shell does not own the current row IDs. Dynamic command
  // readers call this again with the exact keys from their rendered rows.
  checkFormFields(
    submitted,
    known,
    multiple,
    (name) =>
      (form === 'batch' && dynamicColumns(name, batchColumns, /^\d+$/)) ||
      (form === 'requote' && dynamicColumns(name, scheduleColumns, /./)) ||
      (form === 'catalog' && name.startsWith('archive-') && name.length > 'archive-'.length) ||
      (form === 'entry' && mode === 'refund' && name.startsWith('refund-') && name.length > 'refund-'.length),
  )
}
