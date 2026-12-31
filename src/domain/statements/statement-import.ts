import type { Command, Day, Id, Paise, Reader } from '../core/model'
import { integer, key, LIMIT, must, sum, validDay, validTime } from '../core/math'

/** Source evidence only. In particular, a credit's likely purpose is never a
 * command, and the source bill amount is never the amount left to pay. */
export const statementIssuers = ['hdfc', 'scapia', 'slice', 'sbi', 'generic-inr'] as const
export type StatementIssuer = (typeof statementIssuers)[number]
export const issuerNames: Record<StatementIssuer, string> = {
  hdfc: 'HDFC Bank',
  scapia: 'Scapia / Federal Bank',
  slice: 'Slice',
  sbi: 'SBI Card',
  'generic-inr': 'INR card statement',
}
/** Issuer badges offer a conversion; they are not evidence of an EMI posting. */
export const emiEligibilityText = (text: string) =>
  /\b(?:EMI\s+(?:(?:IS\s+)?ELIGIB(?:LE|ILITY)|AVAILABLE|OPTION)|ELIGIBLE\s+(?:FOR\s+)?(?:SMART\s+)?EMI|CONVERT(?:IBLE)?\s+(?:TO|INTO)\s+EMI)\b/i.test(
    text,
  )
export const statementKinds = [
  'purchase',
  'payment',
  'refund',
  'cashback',
  'fees',
  'emi',
  'other-charge',
  'other-credit',
] as const
export type StatementRowKind = (typeof statementKinds)[number]
export const statementBuckets = [
  'transactions',
  'emi',
  'spends',
  'combinedCredits',
  'cashback',
  'interest',
  'surcharge',
] as const
export type StatementBucket = (typeof statementBuckets)[number]
export const statementFields = [
  'previousBalance',
  'totalDebits',
  'totalCredits',
  'totalPurchases',
  'totalPayments',
  'totalRefunds',
  'totalDue',
  'minimumDue',
  'spends',
  'combinedCredits',
  'cashback',
  'emi',
  'financeCharges',
  'cashWithdrawal',
  'feesAndInterest',
  'interest',
  'surcharge',
] as const
export type StatementField = (typeof statementFields)[number]
export const statementFieldLabels: Record<StatementField, string> = {
  previousBalance: 'Previous balance',
  totalDebits: 'Total charges',
  totalCredits: 'Total credits',
  totalPurchases: 'Purchases',
  totalPayments: 'Payments',
  totalRefunds: 'Refunds',
  totalDue: 'Total due',
  minimumDue: 'Minimum due',
  spends: 'Spends',
  combinedCredits: 'Refunds and repayments',
  cashback: 'Cashback',
  emi: 'EMI charges',
  financeCharges: 'Finance charges',
  cashWithdrawal: 'Cash withdrawals',
  feesAndInterest: 'Fees and interest',
  interest: 'Interest',
  surcharge: 'Surcharge',
}
export const importIssues = [
  'unreadable-page',
  'unreadable-row',
  'missing-date',
  'ambiguous-direction',
  'conflicting-summary',
  'unsupported-section',
  'period-conflict',
  'row-outside-period',
  'summary-relationship',
] as const
export type ImportIssueCode = (typeof importIssues)[number]
export interface ImportIssue {
  code: ImportIssueCode
  page: number
}
export interface StatementImportRow {
  /** Stable within this source, including repeated identical purchases. */
  id: Id
  day: Day
  time?: string
  postedDay?: Day
  description: string
  amount: Paise
  direction: 'charge' | 'credit'
  kind: StatementRowKind
  bucket: StatementBucket
  page: number
  /** A count explicitly printed in Scapia's separate EMI-only column. */
  issuerInstallment?: { index: number; count: number }
  issuerInstallmentConflict?: true
}
// Require the combination of a repayment or collection method and an
// explicit return action; an ordinary purchase refund is not a returned
// card payment. Narration alone never changes the sign read from the PDF.
const repaymentWord = '(?:payments?|repayments?|pymt|pmt)'
const railMovement = '(?:debits?|payments?|repayments?)'
const repaymentMethod =
  '(?:auto(?:matic)? ?(?:pay(?:ment)?s?|debits?)|direct ?debits?|(?:e ?nach|n?ach)(?: ' +
  railMovement +
  ')?|(?:standing instructions?|e ?mandates?|ecs) ' +
  railMovement +
  ')'
const repayment =
  '(?:(?:credit card |card |bill )?' +
  repaymentWord +
  '|' +
  repaymentMethod +
  '(?: (?:card |bill )?' +
  repaymentWord +
  ')?)'
const benefit = '(?:cash ?back(?: credit)?|rewards?(?: points| redemption| credit)?|points? (?:redemption|redeemed))'
const reverse = '(?:revers(?:al|ed|e)|return(?:ed)?|bounc(?:e|ed)|dishonou?red|fail(?:ed|ure))'
const recover = '(?:revers(?:al|ed|e)|claw ?back|recover(?:y|ed)|revok(?:e|ed)|cancell?ed|cancellation|return(?:ed)?)'
const qualified = '(?:(?:received|credited|credit|debit|transaction|cheque|check|via upi|via neft) )?'
const pair = (object: string, event: string) =>
  '(?:' + object + ' ' + qualified + event + '|' + event + ' (?:of |for )?' + object + ')'
const returnedPayment = pair(repayment, reverse)
const paymentReturn = new RegExp('\\b' + returnedPayment + '\\b', 'i')
const benefitReversal = new RegExp('\\b' + pair(benefit, recover) + '\\b', 'i')
// Exempt only a narration that names the separate fee as the whole item,
// never a return that also mentions a fee, principal or a second amount.
const feeLabel = '(?:fees?|charges)'
const returnFee = new RegExp(
  '^(?:' + returnedPayment + ' ' + feeLabel + '|' + feeLabel + ' for ' + returnedPayment + ')$',
  'i',
)
type RowNarration = Pick<StatementImportRow, 'description' | 'direction'>
type Unreviewable = 'payment-return' | 'benefit-reversal' | 'return-fee-credit'
/** Shared by PDF layout readers, saved evidence and live reconciliation.
 * Older stored descriptions and parser kind suggestions remain immutable. */
export function specialStatementRow(
  row: RowNarration,
):
  | { type: 'standalone-return-fee'; kind: 'fees' }
  | { type: Unreviewable; kind: 'other-charge' | 'other-credit' }
  | undefined {
  const words = row.description
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  const credit = row.direction === 'credit',
    kind = credit ? 'other-credit' : 'other-charge'
  if (returnFee.test(words))
    return credit ? { type: 'return-fee-credit', kind } : { type: 'standalone-return-fee', kind: 'fees' }
  if (paymentReturn.test(words)) return { type: 'payment-return', kind }
  if (benefitReversal.test(words)) return { type: 'benefit-reversal', kind }
}
export function unsupportedStatementType(row: RowNarration) {
  const classified = specialStatementRow(row)
  return classified?.type === 'standalone-return-fee' ? undefined : classified?.type
}
export const displayedStatementKind = (
  row: Pick<StatementImportRow, 'direction' | 'description' | 'kind'>,
): StatementRowKind => specialStatementRow(row)?.kind ?? row.kind
/** Terms actually read from an issuer loan table. They are evidence to
 * confirm, not an instruction to create a loan or any ledger posting. */
export interface IssuerLoan {
  reference: string
  original: Paise
  months: number
  rateBps: number
  remaining: Paise
}
export function canonicalIssuerReference(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const ref = value.normalize('NFKC').trim().toUpperCase().replace(/[‐-―]/gu, '-')
  return /^[A-Z0-9][A-Z0-9_-]{2,51}$/.test(ref) && /\d/.test(ref) ? ref : undefined
}
export interface ParsedStatement {
  version: 1
  issuer: StatementIssuer
  currency: 'INR'
  pages: ('text' | 'ocr' | 'unreadable')[]
  /** Labels found on the source, not inferred from the days of its purchases. */
  period: { start?: Day; close?: Day; statementDate?: Day; due?: Day; yearDerived?: ('start' | 'close' | 'due')[] }
  printed: Partial<Record<StatementField, Paise>>
  rows: StatementImportRow[]
  issues: ImportIssue[]
  issuerLoans?: IssuerLoan[]
}
export interface StatementImport {
  type: 'statement-import'
  id: Id
  card: Id
  sourceHash: string
  stagedOn: Day
  data: ParsedStatement
  /** Confirmation is about the issuer's displayed rounding only. No posting. */
  reviewed: { issuerRounding?: Paise; defaultTime?: string }
  /** Each placement keeps its own immutable source and review history. A
   * discarded placement can hand off the bytes to one fresh review only. */
  discarded?: { day: Day; operation: Id; reusedBy?: Id }
  reactivated?: { previous: Id; operation: Id }
}
export const MAX_IMPORT_BYTES = 24 * 1024 * 1024
export const MAX_IMPORT_PAGES = 36
export const MAX_IMPORT_ROWS = 1500
export const MAX_IMPORT_ISSUES = MAX_IMPORT_ROWS + MAX_IMPORT_PAGES
export const statementImportId = (sourceHash: string, placement?: Id) =>
  'statement-import:' + sourceHash + (placement ? ':' + placement : '')
export async function latestStatementPlacement(r: Pick<Reader, 'document'>, sourceHash: string) {
  let id = statementImportId(sourceHash)
  let previous: Id | undefined
  const seen = new Set<Id>()
  for (;;) {
    must(!seen.has(id), 'The statement import history contains a repeated placement.')
    seen.add(id)
    const d = await r.document<StatementImport>(id)
    if (!d && !previous) return undefined
    must(
      d?.type === 'statement-import' && d.sourceHash === sourceHash && d.reactivated?.previous === previous,
      'The statement import history is missing a placement.',
    )
    if (!d.discarded?.reusedBy) return d
    previous = id
    id = d.discarded.reusedBy
  }
}
/** Partial dates can prove a duplicate close but never prove a whole interval. */
export function sameImportPeriod(a: ParsedStatement['period'], b: ParsedStatement['period']) {
  return Boolean(
    a.close &&
    b.close &&
    (a.close === b.close ||
      (a.start && b.start && a.start <= a.close && b.start <= b.close && a.start <= b.close && b.start <= a.close)),
  )
}
const exactFields = (o: unknown, allowed: readonly string[]) =>
  must(
    o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => allowed.includes(k)),
    'Invalid statement evidence fields.',
  )
const has = <T extends string>(values: readonly T[], value: T) => values.includes(value)
const safeString = (value: unknown, max: number) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= max &&
  !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
const creditKinds: readonly StatementRowKind[] = ['payment', 'refund', 'cashback', 'other-credit']
export function validateParsedStatement(d: ParsedStatement) {
  exactFields(d, ['version', 'issuer', 'currency', 'pages', 'period', 'printed', 'rows', 'issues', 'issuerLoans'])
  must(
    d.version === 1 && d.currency === 'INR' && has(statementIssuers, d.issuer),
    'Unsupported statement import format.',
  )
  must(
    Array.isArray(d.pages) &&
      d.pages.length > 0 &&
      d.pages.length <= MAX_IMPORT_PAGES &&
      d.pages.every((p) => ['text', 'ocr', 'unreadable'].includes(p)),
    'Invalid statement page information.',
  )
  exactFields(d.period, ['start', 'close', 'statementDate', 'due', 'yearDerived'])
  for (const k of ['start', 'close', 'statementDate', 'due'] as const)
    if (d.period[k] !== undefined) validDay(d.period[k]!)
  if (d.period.yearDerived !== undefined)
    must(
      Array.isArray(d.period.yearDerived) &&
        d.period.yearDerived.length <= 3 &&
        new Set(d.period.yearDerived).size === d.period.yearDerived.length &&
        d.period.yearDerived.every((k) => ['start', 'close', 'due'].includes(k) && d.period[k]),
      'Invalid inferred statement date provenance.',
    )
  exactFields(d.printed, statementFields)
  for (const [name, value] of Object.entries(d.printed)) {
    integer(value, LIMIT)
    must(name === 'previousBalance' || name === 'totalDue' || value >= 0, 'Invalid negative statement figure.')
  }
  if (d.issuerLoans !== undefined) {
    must(
      d.issuer === 'hdfc' &&
        Array.isArray(d.issuerLoans) &&
        d.issuerLoans.length > 0 &&
        d.issuerLoans.length <= MAX_IMPORT_ROWS,
      'Invalid issuer loan evidence.',
    )
    const refs = new Set<string>()
    for (const loan of d.issuerLoans) {
      exactFields(loan, ['reference', 'original', 'months', 'rateBps', 'remaining'])
      const ref = canonicalIssuerReference(loan.reference)
      must(ref && ref === loan.reference && !refs.has(ref), 'Invalid or repeated issuer loan reference.')
      refs.add(ref)
      const original = integer(loan.original, LIMIT),
        remaining = integer(loan.remaining, LIMIT)
      const months = integer(loan.months, 360),
        rateBps = integer(loan.rateBps, 15_000)
      must(
        original > 0 && remaining >= 0 && remaining <= original && months >= 1 && rateBps >= 0,
        'Invalid issuer loan terms.',
      )
    }
  }
  must(
    Array.isArray(d.rows) && d.rows.length > 0 && d.rows.length <= MAX_IMPORT_ROWS,
    'This statement contains no usable rows or too many rows.',
  )
  for (const [i, r] of d.rows.entries()) {
    exactFields(r, [
      'id',
      'day',
      'time',
      'postedDay',
      'description',
      'amount',
      'direction',
      'kind',
      'bucket',
      'page',
      'issuerInstallment',
      'issuerInstallmentConflict',
    ])
    must(
      r.id === 'row:' + (i + 1) &&
        safeString(r.description, 280) &&
        Number.isInteger(r.page) &&
        r.page >= 1 &&
        r.page <= d.pages.length &&
        d.pages[r.page - 1] !== 'unreadable',
      'Invalid statement row.',
    )
    validDay(r.day)
    if (r.time !== undefined) validTime(r.time)
    if (r.postedDay !== undefined) validDay(r.postedDay)
    must(integer(r.amount, LIMIT) > 0, 'Invalid statement row amount.')
    must(
      has(statementKinds, r.kind) &&
        has(statementBuckets, r.bucket) &&
        r.direction === (creditKinds.includes(r.kind) ? 'credit' : 'charge'),
      'Invalid statement row direction or classification.',
    )
    const allowedBuckets: Record<StatementIssuer, readonly StatementBucket[]> = {
      hdfc: ['transactions'],
      scapia: ['transactions', 'emi'],
      slice: ['spends', 'combinedCredits', 'cashback', 'emi', 'interest', 'surcharge'],
      sbi: ['transactions'],
      'generic-inr': ['transactions'],
    }
    must(has(allowedBuckets[d.issuer], r.bucket), 'Invalid statement row section.')
    if (d.issuer === 'slice')
      must(
        r.kind ===
          (
            {
              spends: 'purchase',
              combinedCredits: 'other-credit',
              cashback: 'cashback',
              emi: 'emi',
              interest: 'fees',
              surcharge: 'fees',
            } as Partial<Record<StatementBucket, StatementRowKind>>
          )[r.bucket],
        'Invalid Slice movement.',
      )
    if (r.issuerInstallmentConflict !== undefined)
      must(
        d.issuer === 'scapia' &&
          r.bucket === 'emi' &&
          r.kind === 'emi' &&
          r.issuerInstallmentConflict === true &&
          r.issuerInstallment === undefined,
        'Invalid printed installment inconsistency.',
      )
    if (r.issuerInstallment !== undefined) {
      exactFields(r.issuerInstallment, ['index', 'count'])
      const index = integer(r.issuerInstallment.index, 360),
        count = integer(r.issuerInstallment.count, 360)
      must(
        d.issuer === 'scapia' && r.bucket === 'emi' && r.kind === 'emi' && index >= 1 && index <= count,
        'Invalid printed installment count.',
      )
    }
    if (d.issuer === 'scapia' && r.bucket === 'emi') {
      const special = specialStatementRow(r)
      // The previous parser stored some explicit collection fees as unconfirmed
      // movements. Keep those stored observations readable without changing them.
      must(
        r.kind === 'emi' ||
          (special && (r.kind === special.kind || (r.kind === 'other-charge' && special.kind === 'fees'))),
        'Invalid Scapia EMI movement.',
      )
    }
  }
  must(Array.isArray(d.issues) && d.issues.length <= MAX_IMPORT_ISSUES, 'Invalid statement warning list.')
  for (const issue of d.issues) {
    exactFields(issue, ['code', 'page'])
    must(
      has(importIssues, issue.code) && Number.isInteger(issue.page) && issue.page >= 1 && issue.page <= d.pages.length,
      'Invalid statement warning.',
    )
  }
  assessStatementImport(d) // Derivations must fit exact integer arithmetic, including on restore.
}
export interface ImportCheck {
  field: StatementField
  extracted: Paise
  printed?: Paise
  difference?: Paise
}
export interface ImportAssessment {
  charges: Paise
  credits: Paise
  net: Paise
  checks: ImportCheck[]
  /** No statement math or OCR can establish that each row was read correctly. */
  status: 'figures-match' | 'needs-review' | 'unverified'
  roundingCandidate?: Paise
  completeness: 'review-needed' | 'no-known-gaps'
  periodValid: boolean
}
export function assessStatementImport(d: ParsedStatement): ImportAssessment {
  const field = (k: StatementField) => d.printed[k]
  const amount = (kind: (r: StatementImportRow) => boolean) => sum(d.rows.filter(kind).map((r) => r.amount))
  const charges = amount((r) => r.direction === 'charge'),
    credits = amount((r) => r.direction === 'credit')
  const values: Partial<Record<StatementField, Paise>> = {}
  if (d.issuer === 'slice') {
    for (const k of ['spends', 'combinedCredits', 'cashback', 'emi', 'interest', 'surcharge'] as const)
      values[k] = amount((r) => r.bucket === k)
    // Slice's period ledger summary explicitly includes the components of its bill.
    if (
      ['spends', 'combinedCredits', 'cashback', 'emi', 'interest', 'surcharge'].every(
        (k) => d.printed[k as StatementField] !== undefined,
      )
    )
      values.totalDue = sum([charges, -credits])
  } else {
    if (d.issuer !== 'generic-inr' || field('totalDebits') !== undefined) values.totalDebits = charges
    if (d.issuer !== 'generic-inr' || field('totalCredits') !== undefined) values.totalCredits = credits
    const before = field('previousBalance')
    if (d.issuer === 'hdfc' && before !== undefined && field('financeCharges') !== undefined)
      values.totalDue = sum([before, charges, -credits, field('financeCharges')!])
    if (
      d.issuer === 'scapia' &&
      before !== undefined &&
      field('cashWithdrawal') !== undefined &&
      field('feesAndInterest') !== undefined
    )
      values.totalDue = sum([before, charges, -credits, field('cashWithdrawal')!, field('feesAndInterest')!])
    if (d.issuer === 'sbi' && before !== undefined) values.totalDue = sum([before, charges, -credits])
    // Generic summary labels without exact issuer semantics are not treated
    // as checks for inaccurately guessed sub-types.
  }
  const checks = Object.entries(values).map(([k, extracted]): ImportCheck => {
    const field = k as StatementField,
      printed = d.printed[field]
    return { field, extracted, printed, difference: printed === undefined ? undefined : integer(printed - extracted) }
  })
  const difference = checks.filter((x) => x.difference !== undefined && x.difference !== 0)
  const missing =
    checks.some((x) => x.printed === undefined) ||
    d.printed.totalDue === undefined ||
    !checks.some((x) => x.field === 'totalDue')
  const { start, close, due, statementDate } = d.period
  const periodValid = Boolean(start && close && due && start <= close && close <= due)
  const periodConflict = Boolean(
    (start && close && start > close) || (close && due && close > due) || (statementDate && due && statementDate > due),
  )
  const unaccountedRows = d.rows.some((r) =>
    Boolean((start && (r.postedDay ?? r.day) < start) || (close && (r.postedDay ?? r.day) > close)),
  )
  const summaryRelationship =
    d.printed.minimumDue !== undefined &&
    d.printed.totalDue !== undefined &&
    d.printed.minimumDue > Math.max(0, d.printed.totalDue)
  const gaps =
    !d.rows.length ||
    d.issues.length > 0 ||
    d.pages.includes('unreadable') ||
    periodConflict ||
    summaryRelationship ||
    unaccountedRows
  const delta = difference[0]?.difference
  const roundingCandidate =
    !gaps &&
    !missing &&
    difference.length === 1 &&
    difference[0].field === 'totalDue' &&
    delta &&
    Math.abs(delta) <= 100
      ? delta
      : undefined
  return {
    charges,
    credits,
    net: sum([charges, -credits]),
    checks,
    periodValid,
    completeness: gaps ? 'review-needed' : 'no-known-gaps',
    status: gaps || difference.length ? 'needs-review' : missing ? 'unverified' : 'figures-match',
    roundingCandidate,
  }
}
/** Open imports before discarded ones, the latest statement first. */
export const newestImports = <
  T extends Pick<StatementImport, 'id' | 'stagedOn' | 'discarded'> & { data: Pick<ParsedStatement, 'period'> },
>(
  items: readonly T[],
) => {
  const order = (x: T) =>
    (x.discarded ? '0' : '1') + (x.data.period.close ?? x.data.period.statementDate ?? x.stagedOn) + x.stagedOn + x.id
  return [...items].sort((a, b) => (order(a) < order(b) ? 1 : -1))
}
export function validateStatementImport(d: StatementImport) {
  exactFields(d, ['type', 'id', 'card', 'sourceHash', 'stagedOn', 'data', 'reviewed', 'discarded', 'reactivated'])
  if (d.reactivated !== undefined) {
    exactFields(d.reactivated, ['previous', 'operation'])
    must(key(d.reactivated.previous) !== d.id, 'An import cannot replace itself.')
    key(d.reactivated.operation)
  }
  must(
    d.type === 'statement-import' &&
      typeof d.sourceHash === 'string' &&
      /^[0-9a-f]{64}$/.test(d.sourceHash) &&
      key(d.id) === statementImportId(d.sourceHash, d.reactivated?.operation),
    'Invalid statement source identity.',
  )
  key(d.card)
  validDay(d.stagedOn)
  if (d.discarded !== undefined) {
    exactFields(d.discarded, ['day', 'operation', 'reusedBy'])
    key(d.discarded.operation)
    if (d.discarded.reusedBy !== undefined) must(key(d.discarded.reusedBy) !== d.id, 'An import cannot replace itself.')
    must(validDay(d.discarded.day) >= d.stagedOn, 'The discard cannot predate the original import.')
  }
  validateParsedStatement(d.data)
  exactFields(d.reviewed, ['issuerRounding', 'defaultTime'])
  if (d.reviewed.defaultTime !== undefined) validTime(d.reviewed.defaultTime)
  if (d.reviewed.issuerRounding !== undefined) {
    const candidate = assessStatementImport(d.data).roundingCandidate
    must(
      candidate !== undefined && candidate === d.reviewed.issuerRounding,
      'The reviewed rounding does not match the printed statement.',
    )
  }
}

export function validateStatementImportCommand(c: Extract<Command, { type: 'statement-import' }>) {
  exactFields(c, ['type', 'id', 'day', 'label', 'staged'])
  must(
    c.type === 'statement-import' && c.day === c.staged?.stagedOn,
    'The import review must keep its own date and cannot include a raw file.',
  )
  validateStatementImport(c.staged)
  must(
    !c.staged.discarded && !c.staged.reactivated,
    'Stage a fresh source through this action or explicitly reactivate a discarded one.',
  )
}
export function validateStatementImportDiscardCommand(c: Extract<Command, { type: 'statement-import-discard' }>) {
  exactFields(c, ['type', 'id', 'day', 'label', 'importId'])
  key(c.importId)
}
type Reactivation = Extract<Command, { type: 'statement-import-reactivate' }> & { defaultTime?: string }
export function reactivateStatementImport(old: StatementImport, c: Reactivation): StatementImport {
  exactFields(c, ['type', 'id', 'day', 'label', 'previous', 'card', 'issuerRounding', 'defaultTime'])
  must(
    c.previous === old.id && old.discarded && old.discarded.day <= c.day,
    'Only a discarded statement placement can be reactivated.',
  )
  const d: StatementImport = {
    type: 'statement-import',
    id: statementImportId(old.sourceHash, c.id),
    card: c.card,
    sourceHash: old.sourceHash,
    stagedOn: c.day,
    data: old.data,
    reviewed: {
      ...(c.issuerRounding !== undefined && { issuerRounding: c.issuerRounding }),
      ...(c.defaultTime !== undefined && { defaultTime: c.defaultTime }),
    },
    reactivated: { previous: old.id, operation: c.id },
  }
  validateStatementImport(d)
  return d
}
