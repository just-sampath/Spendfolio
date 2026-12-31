import type { ActualBill, CardComponents, Claim, Day, Entry, Id, Installment, Paise, Plan, Reader } from '../core/model'
import { billTotal, estimateCardEmi, expectedRow, taxOn } from '../cards/card-emi'
import { addMonths, integer, key, label, money, must, validDay } from '../core/math'
import { canonicalIssuerReference, unsupportedStatementType, emiEligibilityText } from './statement-import'
import type { ParsedStatement, StatementImport, StatementImportRow, StatementIssuer } from './statement-import'
import type { ReviewRowRef } from './statement-reconciliation'
import { cardDelta } from './statements'

export type { IssuerLoan } from './statement-import'
export interface IssuerPlanInput {
  name: string
  booked: Paise
  months: number
  first: number
  rateBps: number
  fee: Paise
  taxBps: number
  reference?: string
}
export function validIssuerTerms(terms: IssuerPlanInput) {
  return Boolean(
    terms.name &&
    terms.booked > 0 &&
    Number.isInteger(terms.first) &&
    Number.isInteger(terms.months) &&
    terms.first >= 1 &&
    terms.months >= terms.first &&
    terms.months <= 360 &&
    terms.rateBps >= 0 &&
    terms.rateBps <= 15000 &&
    terms.taxBps >= 0 &&
    terms.taxBps <= 10000 &&
    terms.fee >= 0,
  )
}
/** Issuers whose purchase can be confirmed as turned into an EMI from the statement. */
export const convertsToEmi = (issuer: StatementIssuer) => ['hdfc', 'scapia', 'slice'].includes(issuer)
/** A split can be recorded only when it bills principal and adds up to the printed amount.
 * The limit is the most principal that can be billed. */
export function splitsPrintedAmount(actual: CardComponents | undefined, amount: number, limit = Infinity) {
  return Boolean(actual && actual.principal > 0 && billTotal(actual) === amount && actual.principal <= limit)
}
type IssuerSource = StatementImport | ParsedStatement
type Issuer = 'hdfc' | 'scapia' | 'slice'
type Part = keyof CardComponents
export interface InstallmentEvidence {
  issuer: Issuer
  part: Part | 'combined'
  name?: string
  reference?: string
  identity?: string
  explicitLoanId?: string
  conflictingIdentity?: true
  index?: number
  count?: number
  ordinal?: number
  months?: number
  conflictingCount?: true
}
const dataOf = (source: IssuerSource) => ('data' in source ? source.data : source)
const cardOf = (source: IssuerSource) => ('card' in source ? source.card : undefined)
const days = (from: Day, to: Day) => (Date.parse(to) - Date.parse(from)) / 86_400_000
const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const missingLoanNames = new Set([
  'EMI',
  'INSTALLMENT',
  'INSTALMENT',
  'EMI INSTALLMENT',
  'EMI INSTALMENT',
  'EMI PAYMENT',
  'MONTHLY EMI',
  'CREDIT CARD EMI',
  'SMART EMI',
  'TERM EMI',
])
const ordinalPattern =
  /(?<![\d/.-])\b(?:EMI\s*|INST(?:AL(?:L)?MENT)?\s*(?:NO\.?\s*)?)?\(?\s*(\d{1,3})\s*(?:\/|\bOF\b)\s*(\d{1,3})\s*\)?(?![\d/-])/gi
const explicitLoan =
  /\b(?:LOAN\s*(?:A\/?C\s*)?(?:NBR|NUM(?:BER)?|NO\.?|ID|REF(?:ERENCE)?)|(?:EMI|PLAN)\s+(?:REF(?:ERENCE)?|ID))\s*[:#=-]?\s*([A-Z0-9][A-Z0-9_-]{2,51})(?![A-Z0-9_-])/i
const narrativeReference = /\b(?:NBR|REF(?:ERENCE)?)\s*[:#=-]?\s*([A-Z0-9][A-Z0-9_-]{2,51})(?![A-Z0-9_-])/i
const gst = /\b(?:GST|IGST|CGST|SGST|UTGST)\b/i
const dedicatedFee =
  /\b(?:(?:EMI|SMART\s*EMI|LOAN)\s*[,/ -]*\s*(?:PROC(?:ESS(?:ING)?)?\s+)?FEES?|(?:EMI|LOAN)\s*[,/ -]*\s*(?:PROCESSING|CONVERSION)\s+CHARGES?|(?:PROCESSING|CONVERSION)\s+(?:FEES?|CHARGES?)\s+(?:FOR|ON)\s+(?:SMART\s*EMI|EMI|LOAN))\b/i
const processingFee = /\b(?:PROCESS(?:ING)?|CONVERSION|PROC)\s*[,/ -]*\s*(?:FEES?|CHARGES?)\b/i
const membershipFee = /\b(?:ANNUAL|MEMBERSHIP|JOINING|RENEWAL)(?:\s+(?:MEMBERSHIP|CARD))*\s+(?:FEES?|CHARGES?)\b/i
const cardFee = /\b(?:CARD|PLATFORM)\s+(?:FEES?|CHARGES?)\b/i
const unrelatedInterestTax = /\b(?:REVOLVING|LATE\s+PAYMENT|CARD\s+FINANCE|CASH\s+ADVANCE)\b/i
const namedEmiInterestTax =
  /\b(?:(?:EM[IL]|LOAN)\s*[,/ -]*\s*INT(?:EREST)?\s*[,/ -]*\s*(?:GST|IGST|CGST|SGST)|(?:GST|IGST|CGST|SGST)\s+(?:ON|FOR)\s+(?:LOAN|EM[IL])\s+INT(?:EREST)?)\b/i
const explicitInterestTax =
  /\b(?:(?:EMI\s*[,/ -]*\s*)?INT(?:EREST)?\s*[,/ -]*\s*(?:GST|IGST|CGST|SGST)|(?:GST|IGST|CGST|SGST)\s+(?:ON|FOR)\s+(?:(?:CARD|LOAN|EMI)\s+)?INT(?:EREST)?)\b/i
const hdfcNativeTax = /^\s*(?:I?GST|[CSU]GST)\s*-\s*[A-Z]{2,8}\d{2,12}\s*-\s*RATE\s*18(?:\.0+)?\s*%?\s*$/i
const interestLabel = /^\s*(?:(?:SMART\s*)?EM[IL]\s*[,/ -]*\s*)?INT(?:EREST)?\b/i
const principalLabel = /^\s*(?:SMART\s*)?EM[IL]\s*[,/ -]*\s*PRIN(?:CIPAL)?\b/i
const installmentWords = /\b(?:EMI|INSTAL(?:L)?MENT)\b/i
const conversionWords =
  /\b(?:(?:EMI|SMART\s*EMI|FLEXIPAY|LOAN)\s+(?:CONVERSION|CONVERTED|BOOKING|BOOKED)|(?:CONVERSION|CONVERTED)\s+(?:TO|INTO|OF)\s+(?:SMART\s*)?EMI)\b/i
const partKeys = ['principal', 'interest', 'interestGst', 'fee', 'feeGst', 'adjustment'] as const
export const emptyComponents = (): CardComponents => ({
  principal: 0,
  interest: 0,
  interestGst: 0,
  fee: 0,
  feeGst: 0,
  adjustment: 0,
})

/** Explicit source reference; never a merchant's bare digits or the 2/6 ordinal. */
export function loanReference(description: string) {
  const proof = loanIdentity(description)
  return proof.conflictingIdentity ? undefined : proof.reference
}
function printedOrdinal(
  text: string,
): { index?: number; count?: number; ordinal?: number; months?: number; conflictingCount?: true } | undefined {
  const pairs = [...text.matchAll(ordinalPattern)].map((m) => [+m[1], +m[2]] as const)
  if (!pairs.length) return
  if (pairs.some(([i, n]) => i < 1 || i > n || n > 360 || i !== pairs[0][0] || n !== pairs[0][1]))
    return { conflictingCount: true }
  const [index, count] = pairs[0]
  return { index, count, ordinal: index, months: count }
}
const refMatches = (text: string, pattern: RegExp) =>
  [...text.matchAll(new RegExp(pattern.source, 'gi'))].map((m) => canonicalIssuerReference(m[1])).filter(Boolean)
function loanIdentity(text: string) {
  const ids = refMatches(text, explicitLoan),
    refs = refMatches(text.replace(new RegExp(explicitLoan.source, 'gi'), ' '), narrativeReference)
  const explicitLoanId = ids[0],
    reference = refs[0] ?? explicitLoanId
  const conflict = new Set(ids).size > 1 || new Set(refs).size > 1
  return {
    reference,
    identity: explicitLoanId ?? reference,
    explicitLoanId,
    ...(conflict && { conflictingIdentity: true as const }),
  }
}
function combinedName(text: string) {
  const name = text
    .replace(ordinalPattern, ' ')
    .replace(explicitLoan, ' ')
    .replace(narrativeReference, ' ')
    .replace(/^\s*(?:EMI|INSTALL?MENT|SMART EMI)\s*[:/,-]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  const id = normalize(name)
  return id && !missingLoanNames.has(id) ? { name, identity: id } : undefined
}
function referenceIdentity(ref: string | undefined, name: string | undefined) {
  return ref ?? (name ? normalize(name) : undefined)
}
function hdfcInstallment(row: StatementImportRow): InstallmentEvidence | undefined {
  const text = row.description
  if (emiEligibilityText(text) || unsupportedStatementType(row) || row.direction !== 'charge') return
  if (row.kind === 'purchase' && !principalLabel.test(text) && !dedicatedFee.test(text)) return
  const isTax = gst.test(text),
    identity = loanIdentity(text),
    { reference, explicitLoanId: loan } = identity
  const ordinal = printedOrdinal(text)
  if (/^\s*(?:SMART\s*)?EML\b/i.test(text) && !reference && !ordinal) return
  let part: Part | undefined
  if (isTax && (membershipFee.test(text) || processingFee.test(text) || dedicatedFee.test(text))) {
    // An unqualified card processing fee is never an interest tax. It can
    // belong to this EMI only when it names EMI/loan or prints its reference.
    if (!membershipFee.test(text) && (dedicatedFee.test(text) || reference || installmentWords.test(text)))
      part = 'feeGst'
  } else if (!isTax && principalLabel.test(text)) part = 'principal'
  else if (!isTax && interestLabel.test(text) && (installmentWords.test(text) || reference || ordinal))
    part = 'interest'
  else if (!isTax && (dedicatedFee.test(text) || (processingFee.test(text) && Boolean(reference || loan)))) part = 'fee'
  if (part) return { issuer: 'hdfc', part, ...identity, ...ordinal }
}

function earlierCutoff(source: IssuerSource, row: StatementImportRow) {
  const { start } = dataOf(source).period
  return Boolean((start && row.day < start) || (row.postedDay && row.day < row.postedDay))
}
function sameGroupOccurs(a: StatementImportRow, x: InstallmentEvidence, b: StatementImportRow, y: InstallmentEvidence) {
  const namedOccurrence = Boolean(x.index && x.index === y.index && x.identity && x.identity === y.identity)
  return (
    !x.conflictingIdentity &&
    !y.conflictingIdentity &&
    !x.conflictingCount &&
    !y.conflictingCount &&
    (!x.explicitLoanId || !y.explicitLoanId || x.explicitLoanId === y.explicitLoanId) &&
    a.day === b.day &&
    (namedOccurrence || !a.time || !b.time || a.time === b.time) &&
    (!x.reference ||
      !y.reference ||
      x.reference === y.reference ||
      Boolean(x.identity && y.identity && x.identity === y.identity)) &&
    (!x.index || !y.index || x.index === y.index) &&
    (!x.count || !y.count || x.count === y.count)
  )
}
function sameCycleHdfcTax(source: IssuerSource, row: StatementImportRow) {
  if (
    !gst.test(row.description) ||
    membershipFee.test(row.description) ||
    cardFee.test(row.description) ||
    unrelatedInterestTax.test(row.description)
  )
    return
  const identity = loanIdentity(row.description),
    ref = identity.reference,
    ordinal = printedOrdinal(row.description)
  const rows = dataOf(source).rows
  const feeNamed = processingFee.test(row.description) || dedicatedFee.test(row.description)
  if (identity.conflictingIdentity || ordinal?.conflictingCount || (earlierCutoff(source, row) && !ref && !feeNamed))
    return
  const interestNamed = explicitInterestTax.test(row.description)
  if (
    emiEligibilityText(row.description) ||
    row.direction !== 'charge' ||
    row.kind !== 'fees' ||
    unsupportedStatementType(row)
  )
    return
  const isPotentialCharge = (x: StatementImportRow) => x.id !== row.id && x.direction === 'charge' && x.day === row.day
  const candidates = rows.flatMap((other) => {
    if (!isPotentialCharge(other) || taxOn(other.amount, 1800) !== row.amount) return []
    const x = hdfcInstallment(other)
    if (
      !x ||
      (x.part !== 'interest' && x.part !== 'fee') ||
      (feeNamed && x.part !== 'fee') ||
      (interestNamed && x.part !== 'interest')
    )
      return []
    if (ref && ref !== x.reference && ref !== x.identity) return []
    if (!sameGroupOccurs(row, { issuer: 'hdfc', ...identity, part: 'interestGst', ...ordinal }, other, x)) return []
    return [x]
  })
  // A bare number or a percentage alone does not make otherwise unrelated
  // tax part of an EMI. Only a specifically identified or bare same-day tax
  // with one exact compatible source interest/fee can be grouped.
  if (
    candidates.length !== 1 ||
    (!feeNamed &&
      !interestNamed &&
      !ref &&
      !/^(?:(?:I|C|S|UT)?GST)(?:\s*@?\s*18(?:\.0+)?\s*%)?$/i.test(row.description.trim()))
  )
    return
  const matching = candidates[0]
  if (
    !ref &&
    !feeNamed &&
    !interestNamed &&
    rows.some(
      (x) =>
        isPotentialCharge(x) &&
        x.kind === 'fees' &&
        !hdfcInstallment(x) &&
        !gst.test(x.description) &&
        taxOn(x.amount, 1800) === row.amount,
    )
  )
    return
  return {
    ...matching,
    ...ordinal,
    reference: ref ?? matching.reference,
    part: matching.part === 'fee' ? 'feeGst' : 'interestGst',
  } satisfies InstallmentEvidence
}

export function installmentEvidence(source: IssuerSource, row: StatementImportRow): InstallmentEvidence | undefined {
  if (row.direction !== 'charge' || unsupportedStatementType(row)) return
  const { issuer } = dataOf(source)
  if (issuer === 'hdfc') {
    const e = hdfcInstallment(row)
    if (e?.part === 'principal' || e?.part === 'interest') return e
    if (e?.part === 'fee' || e?.part === 'feeGst') {
      if (e.part === 'feeGst' && sameCycleHdfcTax(source, row)?.part !== 'feeGst') return
      // Processing fees can be assessed before any installment, even when
      // the issuer prints a loan reference. Only a specific contemporaneous
      // principal occurrence makes one a billed installment component.
      const roots = dataOf(source).rows.filter((x) => {
        const p = hdfcInstallment(x)
        return (
          p?.part === 'principal' &&
          sameGroupOccurs(row, e, x, p) &&
          ((e.reference && e.reference === p.reference) ||
            (e.identity && e.identity === p.identity) ||
            (dedicatedFee.test(row.description) && !e.reference))
        )
      })
      if (roots.length === 1) return e
      return undefined
    }
    return sameCycleHdfcTax(source, row)
  }
  if ((issuer === 'scapia' || issuer === 'slice') && row.bucket === 'emi' && row.kind === 'emi') {
    const identity = loanIdentity(row.description),
      desc = combinedName(row.description),
      narration = printedOrdinal(row.description)
    const cell = row.issuerInstallment
    const conflict = Boolean(
      row.issuerInstallmentConflict ||
      narration?.conflictingCount ||
      (cell && narration && (cell.index !== narration.index || cell.count !== narration.count)),
    )
    const count = conflict ? undefined : cell ? { ...cell, ordinal: cell.index, months: cell.count } : narration
    return {
      issuer,
      part: 'combined',
      name: desc?.name,
      ...identity,
      identity: identity.identity ?? referenceIdentity(undefined, desc?.identity),
      ...count,
      ...(conflict && { conflictingCount: true }),
    }
  }
}

export interface HdfcInterestTax {
  reference?: string
  rateBps: 1800
  explicitLoanId?: string
  conflictingIdentity?: true
}
export function hdfcLaterTax(source: IssuerSource, row: StatementImportRow): HdfcInterestTax | undefined {
  if (
    dataOf(source).issuer !== 'hdfc' ||
    row.direction !== 'charge' ||
    row.kind !== 'fees' ||
    unsupportedStatementType(row) ||
    !gst.test(row.description) ||
    membershipFee.test(row.description) ||
    cardFee.test(row.description) ||
    processingFee.test(row.description) ||
    dedicatedFee.test(row.description) ||
    unrelatedInterestTax.test(row.description) ||
    /\b(?:CGST|SGST|UTGST)\b/i.test(row.description) ||
    sameCycleHdfcTax(source, row)
  )
    return
  // An explicit printed reference must not compete with an unrelated
  // percentage. A native close-day tax code without a transaction reference
  // is only eligible for a unique, verified 18% previous-interest match.
  const { reference, explicitLoanId, conflictingIdentity } = loanIdentity(row.description)
  if (
    (reference && /^\s*(?:I?GST)\b/i.test(row.description)) ||
    namedEmiInterestTax.test(row.description) ||
    (earlierCutoff(source, row) && hdfcNativeTax.test(row.description))
  )
    return {
      reference,
      rateBps: 1800,
      ...(explicitLoanId && { explicitLoanId }),
      ...(conflictingIdentity && { conflictingIdentity }),
    }
}

function installmentGroup(
  source: IssuerSource,
  row: StatementImportRow,
  open?: readonly StatementImportRow[] | ReadonlySet<Id>,
): ReviewRowRef[] | undefined {
  const e = installmentEvidence(source, row)
  if (!e) return []
  if (e.conflictingIdentity || e.conflictingCount) return undefined
  if (e.part === 'combined') return [{ row: row.id }]
  const active = open
    ? Array.isArray(open)
      ? new Set((open as readonly StatementImportRow[]).map((r) => r.id))
      : (open as ReadonlySet<Id>)
    : undefined
  if (active && !active.has(row.id)) return []
  const candidates = dataOf(source).rows.flatMap((r) => {
    if (active && !active.has(r.id)) return []
    const p = installmentEvidence(source, r)
    return p && p.part !== 'combined' && p.issuer === e.issuer && sameGroupOccurs(row, e, r, p)
      ? [{ row: r, e: p, part: p.part }]
      : []
  })
  const sameIdentity = (a: InstallmentEvidence, b: InstallmentEvidence) =>
    Boolean(
      (a.identity && b.identity && a.identity === b.identity) ||
      (a.reference && b.reference && a.reference === b.reference) ||
      (!a.identity && !a.reference && !b.identity && !b.reference),
    )
  const scoped = candidates.filter((x) => sameIdentity(e, x.e))
  // Unlabelled adjacent components may only join a group with one printed
  // principal and one possible occurrence on the same day, not just because
  // their amounts look plausible.
  const principal = candidates.filter((x) => x.part === 'principal')
  const companions =
    principal.length === 1
      ? candidates.filter(
          (x) =>
            (!x.e.identity && !x.e.reference) || (!e.identity && !e.reference && sameIdentity(x.e, principal[0].e)),
        )
      : []
  const group = [...new Map([...scoped, ...companions].map((x) => [x.row.id, x])).values()]
  const unique = partKeys.every((part) => group.filter((x) => x.part === part).length <= 1)
  const internallyCompatible = group.every((a) => group.every((b) => sameGroupOccurs(a.row, a.e, b.row, b.e)))
  if (!unique || !internallyCompatible || !group.some((x) => x.part === 'principal')) return undefined
  return group
    .sort((a, b) => partKeys.indexOf(a.part) - partKeys.indexOf(b.part))
    .map((x) => ({ row: x.row.id, component: x.part }))
}

export function installmentParts(
  source: IssuerSource,
  row: StatementImportRow,
  open?: readonly StatementImportRow[] | ReadonlySet<Id>,
): ReviewRowRef[] {
  const found = installmentGroup(source, row, open)
  if (found) return found
  const e = installmentEvidence(source, row)
  return e &&
    (!open ||
      (Array.isArray(open)
        ? (open as readonly StatementImportRow[]).some((x) => x.id === row.id)
        : (open as ReadonlySet<Id>).has(row.id)))
    ? [{ row: row.id, ...(e.part !== 'combined' && { component: e.part }) }]
    : []
}

/** Outstanding after a proven occurrence plus the actual printed principal
 * is the balance immediately before that occurrence, not the original loan. */
export function issuerLoanOpening(source: IssuerSource, row: StatementImportRow, refs = installmentParts(source, row)) {
  const e = installmentEvidence(source, row)
  if (e?.issuer !== 'hdfc' || e.conflictingIdentity || e.conflictingCount || (!e.identity && !e.reference)) return
  const loan = dataOf(source).issuerLoans?.find((x) => x.reference === (e.explicitLoanId ?? e.identity ?? e.reference))
  const principal = refs.find((r) => r.component === 'principal'),
    p = principal && dataOf(source).rows.find((x) => x.id === principal.row)
  if (!loan || !p || (e.count && e.count !== loan.months)) return
  const booked = loan.remaining + p.amount
  if (!Number.isSafeInteger(booked) || booked > loan.original || (e.index === 1 && booked !== loan.original)) return
  return { loan, booked }
}

type IssuerPlan = Plan & { issuerLoan?: string; adopted?: { source: Id; first: number; total: number; opening: Id } }
type IssuerActual = ActualBill & { issuerDay?: Day; laterTax?: { entry: Id; day: Day; amount: Paise } }
const position = (p: IssuerPlan, i: number) => ({
  index: (p.adopted?.first ?? 1) + i,
  count: p.adopted?.total ?? p.installments.length,
})
const identityFor = (p: IssuerPlan, e: InstallmentEvidence) => {
  if (e.issuer === 'hdfc')
    return (
      !p.issuerLoan ||
      (!e.identity && !e.reference) ||
      (e.explicitLoanId
        ? canonicalIssuerReference(p.issuerLoan) === e.explicitLoanId
        : canonicalIssuerReference(p.issuerLoan) === e.reference ||
          canonicalIssuerReference(p.issuerLoan) === e.identity)
    )
  if (p.issuerLoan && e.identity) return normalize(p.issuerLoan) === normalize(e.identity)
  return true
}

function installmentError(source: IssuerSource, refs: readonly ReviewRowRef[], plan: IssuerPlan, installmentId: Id) {
  const card = cardOf(source),
    i = plan.installments.findIndex((x) => x.id === installmentId),
    rows = dataOf(source).rows
  if (
    (card && plan.debt !== card) ||
    !plan.cardTerms ||
    plan.cancelled ||
    i < 0 ||
    (plan.closed && !plan.installments[i].actual)
  )
    return 'Choose the installment on the same card.'
  if (!refs.length || new Set(refs.map((r) => r.row)).size !== refs.length)
    return 'Choose one clear group of original EMI rows.'
  const group = refs
    .map((r) => ({ ref: r, row: rows.find((x) => x.id === r.row) }))
    .map((x) => ({ ...x, e: x.row && installmentEvidence(source, x.row) }))
  if (group.some((x) => !x.e)) return 'Only actual installment rows can post a billed EMI.'
  const known = group.map((x) => ({ r: x.ref, row: x.row!, e: x.e! })),
    pos = position(plan, i)
  if (known.some((x) => x.e.conflictingIdentity))
    return 'The source shows conflicting issuer loan references; confirm it outside this import.'
  if (known.some((x) => x.e.conflictingCount))
    return 'The source shows conflicting installment numbers; confirm it outside this import.'
  if (known.some((x) => (x.e.index && x.e.index !== pos.index) || (x.e.count && x.e.count !== pos.count)))
    return 'The printed installment number or total does not match this plan.'
  if (known.some((x) => !identityFor(plan, x.e))) return 'The printed loan identity does not match this plan.'
  if (known.some((x) => (x.e.part === 'combined' ? x.r.component !== undefined : x.r.component !== x.e.part)))
    return 'Keep each printed EMI line in its original principal, interest, fee or tax component.'
  if (known.some((x) => x.e.part === 'combined'))
    return known.length === 1 ? undefined : 'A combined installment is a single complete amount.'
  if (
    new Set(known.map((x) => x.e.part)).size !== known.length ||
    !known.every((x) => known.every((y) => sameGroupOccurs(x.row, x.e, y.row, y.e)))
  )
    return 'These lines are not one proven installment occurrence.'
  if (!known.some((x) => x.e.part === 'principal')) return 'Start with the printed principal line for this installment.'
  // Do not allow omitting independently established charges from the same
  // group, or including a lookalike charge from a different group.
  const canonical = installmentGroup(source, known.find((x) => x.e.part === 'principal')!.row)
  if (
    !canonical ||
    canonical.length !== known.length ||
    canonical.some((c) => !refs.some((r) => r.row === c.row && r.component === c.component))
  )
    return 'Post all and only the components proven for this installment.'
}

export function assertIssuerInstallment(
  source: IssuerSource,
  refs: readonly ReviewRowRef[],
  plan: Plan,
  installmentId: Id,
  posted?: CardComponents,
) {
  const error = installmentError(source, refs, plan, installmentId)
  must(!error, error ?? 'Choose a supported issuer installment.')
  if (posted) {
    const rows = dataOf(source).rows,
      combined = refs.length === 1 && !refs[0].component
    if (combined)
      must(
        billTotal(posted) === rows.find((x) => x.id === refs[0].row)!.amount,
        'The selected components must equal the printed installment.',
      )
    else
      for (const part of partKeys)
        must(
          posted[part] === (rows.find((x) => x.id === refs.find((r) => r.component === part)?.row)?.amount ?? 0),
          'The posted component must match its exact printed amount.',
        )
  }
}
export interface InstallmentChoice {
  plan: Plan
  installment: Installment
  index: number
  expected: CardComponents
  components: CardComponents
  refs: ReviewRowRef[]
  exact: boolean
}
export function installmentChoices(
  source: IssuerSource,
  row: StatementImportRow,
  plans: readonly Plan[],
  refs = installmentParts(source, row),
): InstallmentChoice[] {
  const e = installmentEvidence(source, row)
  if (!e || !refs.length) return []
  const rows = dataOf(source).rows
  const linked = refs.flatMap((ref) => {
    const r = rows.find((r) => r.id === ref.row)
    return r ? [r] : []
  })
  const printed = Object.assign(
    emptyComponents(),
    Object.fromEntries(
      refs.flatMap((ref) => (ref.component ? [[ref.component, rows.find((x) => x.id === ref.row)?.amount ?? 0]] : [])),
    ),
  )
  return plans
    .flatMap((plan: IssuerPlan) =>
      plan.installments.flatMap((installment, at) => {
        const { index } = position(plan, at)
        if (installmentError(source, refs, plan, installment.id)) return []
        const expected = installment.actual
          ? (Object.fromEntries(partKeys.map((k) => [k, installment.actual![k]])) as unknown as CardComponents)
          : expectedRow(installment)
        const named = Boolean(
          e.identity &&
          (e.identity === normalize(plan.name) ||
            (plan.issuerLoan && normalize(e.identity) === normalize(plan.issuerLoan))),
        )
        const day = installment.actual
          ? ((installment.actual as IssuerActual).issuerDay ?? installment.actual.day)
          : installment.due
        const near = Math.abs(days(day, row.day)) <= 7
        const exact =
          e.part === 'combined'
            ? billTotal(expected) === row.amount
            : partKeys.every((k) => printed[k] === 0 || printed[k] === expected[k])
        if (!near && !installment.actual && e.index !== index) return []
        if (installment.actual && (row.day !== day || !exact)) return []
        if (e.issuer === 'hdfc' && (!e.reference || !plan.issuerLoan) && !exact && !named) return []
        if (e.issuer !== 'hdfc' && !named && (!exact || !near)) return []
        return [
          {
            plan,
            installment,
            index,
            expected,
            components: e.part === 'combined' ? expected : printed,
            refs,
            exact: exact && linked.length === refs.length,
          },
        ]
      }),
    )
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        Math.abs(days(a.installment.due, row.day)) - Math.abs(days(b.installment.due, row.day)) ||
        a.plan.id.localeCompare(b.plan.id) ||
        a.index - b.index,
    )
}

export type PreviousInterestRefs = ReadonlyMap<string, readonly { plan: Id; installment: Id; day?: Day; close?: Day }[]>
export interface TaxChoice {
  plan: Plan
  installment: Installment
  actual: ActualBill
  expected: Paise
  exactRef: boolean
  exactAmount: boolean
}
export function assessLaterTax(
  source: IssuerSource,
  row: StatementImportRow,
  plans: readonly Plan[],
  previousInterestRefs: PreviousInterestRefs = new Map(),
) {
  const proof = hdfcLaterTax(source, row)
  const candidates: TaxChoice[] = [],
    duplicateChoices: TaxChoice[] = []
  if (!proof || proof.conflictingIdentity) return { choices: candidates, duplicate: false, duplicateChoices }
  const { start } = dataOf(source).period,
    card = cardOf(source)
  // A delayed interest tax is a previous billing occurrence, not any prior
  // installment with the same tax amount. The current cycle start bounds the
  // preceding monthly period; where it is missing, use the printed tax date.
  const previousStart = start
    ? addMonths(start, -1)
    : new Date(Date.parse(addMonths(row.day, -1)) + 86400000).toISOString().slice(0, 10)
  const verified = proof.reference ? (previousInterestRefs.get(proof.reference) ?? []) : []
  for (const p of plans as readonly IssuerPlan[]) {
    if (
      !p.cardTerms ||
      (card && p.debt !== card) ||
      p.cancelled ||
      (proof.explicitLoanId && p.issuerLoan && canonicalIssuerReference(p.issuerLoan) !== proof.explicitLoanId)
    )
      continue
    for (const installment of p.installments) {
      const actual = installment.actual as IssuerActual | undefined
      if (!actual || actual.interest <= 0) continue
      const date = actual.issuerDay ?? actual.day,
        elapsed = days(date, row.day)
      const definitive = verified.some(
        (x) => x.plan === p.id && x.installment === installment.id && x.day === date && x.close === row.day,
      )
      if (
        elapsed < 0 ||
        elapsed > 62 ||
        (start && date >= start) ||
        (date < previousStart && !definitive) ||
        taxOn(actual.interest, proof.rateBps) !== row.amount
      )
        continue
      const exactRef =
        verified.some((x) => x.plan === p.id && x.installment === installment.id && (!x.day || x.day === date)) ||
        Boolean(proof.reference && canonicalIssuerReference(p.issuerLoan) === proof.reference)
      // A transaction reference repeating from an earlier PDF wins over a
      // candidate whose loan number merely happens to have the same digits.
      if (
        proof.reference &&
        (!exactRef ||
          (verified.length &&
            !verified.some((x) => x.plan === p.id && x.installment === installment.id && (!x.day || x.day === date))))
      )
        continue
      const choice = { plan: p, installment, actual, expected: row.amount, exactRef, exactAmount: true }
      if (actual.interestGst || actual.laterTax) duplicateChoices.push(choice)
      else candidates.push(choice)
    }
  }
  // When a reference-less line can also be the tax already included on
  // another candidate, leave it unresolved instead of counting twice.
  return {
    choices: !proof.reference && duplicateChoices.length ? [] : candidates,
    duplicate: duplicateChoices.length > 0,
    duplicateChoices,
  }
}
export function taxChoices(
  source: IssuerSource,
  row: StatementImportRow,
  plans: readonly Plan[],
  previousInterestRefs?: PreviousInterestRefs,
) {
  return assessLaterTax(source, row, plans, previousInterestRefs).choices
}

/** The plan keeps its full name; retain the ordinal in the bounded journal label. */
export function statementInstallmentLabel(name: string, index: number) {
  const suffix = ' installment ' + index,
    clipped = name.slice(0, 100 - suffix.length),
    last = clipped.charCodeAt(clipped.length - 1)
  return (last >= 0xd800 && last <= 0xdbff ? clipped.slice(0, -1) : clipped).trimEnd() + suffix
}

/** A forecast based only on user-confirmed terms. It creates neither an
 * opening movement nor an actual: the statement action owns both atomically. */
export function confirmedIssuerPlan(
  input: IssuerPlanInput,
  card: Id,
  printedDay: Day,
  id: Id,
  purchase?: Id | Pick<Entry, 'id' | 'day'>,
): Plan {
  const name = label(input.name),
    booked = money(input.booked),
    rateBps = integer(input.rateBps, 15_000),
    fee = money(input.fee, true),
    gstBps = integer(input.taxBps, 10_000)
  const first = integer(input.first, 360),
    months = integer(input.months, 360)
  must(
    first >= 1 && months >= first && rateBps >= 0 && gstBps >= 0,
    'Confirm the rate, tax, total installments and the current installment number.',
  )
  if (purchase) must(first === 1, 'A new conversion must record the first installment.')
  validDay(printedDay)
  key(id)
  key(card)
  const purchaseId = typeof purchase === 'string' ? key(purchase) : purchase ? key(purchase.id) : undefined
  const booking = typeof purchase === 'object' ? validDay(purchase.day) : printedDay
  const estimate = estimateCardEmi(
    {
      offer: rateBps === 0 ? 'zero' : 'regular',
      checkout: booked,
      payInFull: booked,
      down: 0,
      booked,
      aprBps: rateBps,
      booking,
      basis: 'monthly',
      gstBps,
      feeExGst: fee,
      offset: 0,
    },
    months - first + 1,
    printedDay,
  )
  const result: IssuerPlan = {
    type: 'plan',
    id,
    name,
    debt: card,
    ...(purchaseId && { purchase: purchaseId }),
    certainty: 'estimated',
    noCost: rateBps === 0,
    subsidy: 0,
    cardTerms: estimate.terms,
    installments: estimate.installments.map((x, i) => ({ ...x, id: key(id + ':i' + (first + i)) })),
  }
  if (input.reference !== undefined) {
    const reference = label(input.reference, 120)
    result.issuerLoan = canonicalIssuerReference(reference) ?? normalize(reference)
    must(result.issuerLoan, 'Enter a usable issuer reference.')
  }
  return result
}

export function statementConversionEvidence(source: IssuerSource, row: StatementImportRow) {
  if (
    row.direction !== 'credit' ||
    !convertsToEmi(dataOf(source).issuer) ||
    emiEligibilityText(row.description) ||
    unsupportedStatementType(row) ||
    row.kind === 'cashback' ||
    row.kind === 'payment'
  )
    return false
  return (
    conversionWords.test(row.description) ||
    Boolean(installmentWords.test(row.description) && loanReference(row.description))
  )
}
type Later = readonly (IssuerSource | StatementImportRow)[] | IssuerSource
const conversionLabel = (s: string) =>
  normalize(
    s
      .replace(conversionWords, ' ')
      .replace(explicitLoan, ' ')
      .replace(narrativeReference, ' ')
      .replace(/\b(?:REFUND|REVERSAL|REVERSED|CREDIT)\b/gi, ' '),
  )
/** The exact eligible first installment options for this credit AND original
 * purchase. Do not validate one loan then let an unrelated selected row replace
 * its identity. Slice has no printed ordinal: a unique name establishes its
 * candidate; the user still explicitly confirms the first installment. */
export function conversionFirstOptions(
  source: IssuerSource,
  row: StatementImportRow,
  purchase: Entry,
  later: Later = [],
) {
  const issuer = dataOf(source).issuer,
    card = cardOf(source),
    creditProof = loanIdentity(row.description),
    ref = creditProof.reference
  if (creditProof.conflictingIdentity) return []
  const other: Array<{ source: IssuerSource; row: StatementImportRow }> = dataOf(source).rows.map((r) => ({
    source,
    row: r,
  }))
  const add = (l: IssuerSource | StatementImportRow) => {
    if ('direction' in l) {
      other.push({ source, row: l })
      return
    }
    if (dataOf(l).issuer === issuer && (!cardOf(l) || cardOf(l) === card) && !('discarded' in l && l.discarded))
      other.push(...dataOf(l).rows.map((r) => ({ source: l, row: r })))
  }
  if (Array.isArray(later)) later.forEach(add)
  else add(later as IssuerSource)
  const firsts = other.flatMap((x) => {
    const e = installmentEvidence(x.source, x.row)
    if (
      !e ||
      e.conflictingCount ||
      e.conflictingIdentity ||
      (e.part !== 'principal' && e.part !== 'combined') ||
      !(e.index === 1 || (e.issuer === 'slice' && e.index === undefined)) ||
      days(row.day, x.row.day) < 0 ||
      days(row.day, x.row.day) > 62
    )
      return []
    const refs = installmentGroup(x.source, x.row)
    return refs?.length ? [{ ...x, evidence: e, refs }] : []
  })
  if (ref)
    return firsts.filter((x) =>
      creditProof.explicitLoanId && x.evidence.explicitLoanId
        ? creditProof.explicitLoanId === x.evidence.explicitLoanId
        : x.evidence.reference === ref || x.evidence.identity === ref,
    )
  const creditName = conversionLabel(row.description),
    names = [conversionLabel(purchase.label), conversionLabel(purchase.merchant ?? '')].filter(Boolean)
  const explicit = statementConversionEvidence(source, row)
  if (!explicit && (!creditName || !names.includes(creditName))) return []
  const named = firsts.filter((x) =>
    Boolean(
      (x.evidence.identity && names.includes(normalize(x.evidence.identity))) ||
      (x.evidence.name && names.includes(conversionLabel(x.evidence.name))),
    ),
  )
  if (named.length === 1) return named
  if (named.length > 1) return []
  return firsts.length === 1 && firsts[0].evidence.index === 1 ? firsts : []
}
export function conversionCandidates(
  source: IssuerSource,
  row: StatementImportRow,
  entries: readonly Entry[],
  plans: readonly Plan[],
  later: Later = [],
) {
  const issuer = dataOf(source).issuer,
    card = cardOf(source)
  if (
    !card ||
    !convertsToEmi(issuer) ||
    row.direction !== 'credit' ||
    unsupportedStatementType(row) ||
    row.kind === 'cashback' ||
    row.kind === 'payment' ||
    emiEligibilityText(row.description)
  )
    return []
  const explicit = statementConversionEvidence(source, row),
    ref = loanReference(row.description)
  return entries.filter(
    (e) =>
      e.kind === 'purchase' &&
      !e.hidden &&
      !e.voided &&
      !e.shares?.length &&
      !e.rewardUse &&
      e.amount === row.amount &&
      cardDelta(e, card) === -row.amount &&
      e.legs.filter((l) => l.account === card).length === 1 &&
      days(e.day, row.day) >= 0 &&
      days(e.day, row.day) <= 62 &&
      !plans.some((p) => p.purchase === e.id && p.converted && !p.cancelled) &&
      (conversionFirstOptions(source, row, e, later).length > 0 ||
        (explicit &&
          Boolean(
            ref &&
            plans.some(
              (p) =>
                canonicalIssuerReference((p as IssuerPlan).issuerLoan) === ref && p.purchase === e.id && !p.cancelled,
            ),
          ))),
  )
}

export const hasConversionPurchaseClaim = (claim: Claim | undefined) =>
  Boolean(
    claim?.type === 'claim' &&
    !claim.reversed &&
    !claim.refunded &&
    !claim.cashback &&
    !claim.shares.length &&
    !claim.rewardUse,
  )
export async function readConversionCandidates(
  r: Pick<Reader, 'document'>,
  source: IssuerSource,
  row: StatementImportRow,
  entries: readonly Entry[],
  plans: readonly Plan[],
  later: Later = [],
) {
  const candidates = conversionCandidates(source, row, entries, plans, later)
  const claims = await Promise.all(candidates.map((e) => r.document<Claim>(e.id)))
  return candidates.filter((_, i) => hasConversionPurchaseClaim(claims[i]))
}

/** A strict distinction is used only when both row narrations establish
 * disjoint roles. A generic fee/tax/credit does not prove a new occurrence. */
const kindsForCredit = [
  'credit:other',
  'credit:refund',
  'credit:cashback',
  'credit:payment',
  'credit:conversion',
  'credit:offset',
  'credit:reward',
] as const
const feeRoles = [
  'fee:membership',
  'fee:processing',
  'fee:card',
  'fee:generic',
  'fee:revolving',
  'emi:fee',
  'emi:interest',
] as const
const taxRoles = [
  'tax:emi-interest',
  'tax:membership-fee',
  'tax:processing-fee',
  'tax:card-fee',
  'tax:generic',
  'tax:revolving',
  'emi:interestGst',
  'emi:feeGst',
] as const
export function issuerIdentityRoles(source: IssuerSource, row: StatementImportRow): readonly string[] {
  const e = installmentEvidence(source, row)
  if (e) {
    if (e.part === 'interestGst') return ['emi:interestGst', 'tax:emi-interest']
    if (e.part === 'feeGst') return ['emi:feeGst', 'tax:processing-fee']
    if (e.part === 'fee') return ['emi:fee', 'fee:processing']
    return ['emi:' + e.part]
  }
  if (hdfcLaterTax(source, row)) return ['tax:emi-interest', 'emi:interestGst']
  if (row.kind === 'fees' && gst.test(row.description)) {
    if (unrelatedInterestTax.test(row.description)) return ['tax:revolving']
    if (membershipFee.test(row.description)) return ['tax:membership-fee']
    if (processingFee.test(row.description) || dedicatedFee.test(row.description))
      return ['tax:processing-fee', 'emi:feeGst']
    if (cardFee.test(row.description)) return ['tax:membership-fee', 'tax:card-fee', 'tax:processing-fee', 'emi:feeGst']
    return taxRoles
  }
  if (row.kind === 'fees') {
    if (unrelatedInterestTax.test(row.description)) return ['fee:revolving']
    if (membershipFee.test(row.description)) return ['fee:membership']
    if (processingFee.test(row.description) || dedicatedFee.test(row.description)) return ['fee:processing', 'emi:fee']
    if (cardFee.test(row.description)) return ['fee:membership', 'fee:processing', 'fee:card', 'emi:fee']
    // An unqualified fee/charge can be a merchant charge or a different
    // issuer's financial movement. Never prove a distinct event from it.
    return [...feeRoles, ...taxRoles, 'purchase']
  }
  if (row.direction === 'credit') {
    if (
      /\b(?:REWARD\s+(?:POINTS|REDEMPTION)|POINTS\s+(?:REDEMPTION|REDEEMED)|REDEEMED\s+(?:REWARD\s+)?POINTS)\b/i.test(
        row.description,
      )
    )
      return ['credit:reward']
    if (/\b(?:EMI|INTEREST)\s+(?:OFFSET|SUBVENTION)\b/i.test(row.description))
      return ['credit:offset', 'credit:cashback']
    if (statementConversionEvidence(source, row)) return ['credit:conversion', 'credit:refund']
    if (row.kind === 'refund') return ['credit:refund', 'credit:conversion']
    if (row.kind === 'cashback') return ['credit:cashback', 'credit:offset']
    if (row.kind === 'other-credit') return kindsForCredit
    return ['credit:' + row.kind]
  }
  if (row.kind === 'emi' || row.kind === 'other-charge')
    return ['purchase', ...feeRoles, ...taxRoles, 'emi:principal', 'emi:combined']
  return ['purchase']
}
const trustworthy = (source: IssuerSource, row: StatementImportRow) =>
  dataOf(source).pages[row.page - 1] === 'text' && !dataOf(source).issues.some((x) => x.page === row.page)
export function possibleStatementRoleOverlap(
  a: IssuerSource,
  x: StatementImportRow,
  b: IssuerSource,
  y: StatementImportRow,
) {
  const e = installmentEvidence(a, x),
    f = installmentEvidence(b, y),
    t = hdfcLaterTax(a, x),
    u = hdfcLaterTax(b, y)
  if (trustworthy(a, x) && trustworthy(b, y)) {
    if (
      e &&
      f &&
      e.issuer === f.issuer &&
      !e.conflictingCount &&
      !f.conflictingCount &&
      !e.conflictingIdentity &&
      !f.conflictingIdentity &&
      ((e.explicitLoanId && f.explicitLoanId && e.explicitLoanId !== f.explicitLoanId) ||
        (e.reference && f.reference && e.reference !== f.reference && !e.explicitLoanId && !f.explicitLoanId) ||
        (e.index && f.index && e.index !== f.index) ||
        (e.count && f.count && e.count !== f.count))
    )
      return false
    if (t?.reference && u?.reference && !t.conflictingIdentity && !u.conflictingIdentity && t.reference !== u.reference)
      return false
  }
  const other = issuerIdentityRoles(b, y)
  return issuerIdentityRoles(a, x).some((role) => other.includes(role))
}
/** Positive disjoint evidence, never inferred from only a different name
 * or from a generic fee/credit. This complements shared source history. */
export const definitelyDistinctStatementRoles = (
  a: IssuerSource,
  x: StatementImportRow,
  b: IssuerSource,
  y: StatementImportRow,
) => !possibleStatementRoleOverlap(a, x, b, y)
