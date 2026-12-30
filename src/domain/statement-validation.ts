import type { Account, Entry, Id, Paise } from './model'
import { must, validTime } from './math'
import {
  assessStatementImport,
  displayedStatementKind,
  unsupportedStatementType,
  emiEligibilityText,
} from './statement-import'
import type { StatementImport, StatementImportRow } from './statement-import'
import { dayDistance, movementKind, signedRow } from './statement-rows'
import type { ReviewCycle, ReviewKind } from './statement-reconciliation'
import { cardDelta } from './statements'
import { installmentEvidence, hdfcLaterTax, definitelyDistinctStatementRoles } from './statement-emi'

export interface StatementPreferences {
  type: 'statement-preferences'
  id: 'statement-preferences'
  missingTime: string
  tolerance: number
}
export const defaultStatementPreferences: StatementPreferences = {
  type: 'statement-preferences',
  id: 'statement-preferences',
  missingTime: '00:30',
  tolerance: 5,
}
export function validateStatementPreferences(p: StatementPreferences) {
  must(
    p.type === 'statement-preferences' &&
      p.id === 'statement-preferences' &&
      Object.keys(p).every((k) => ['type', 'id', 'missingTime', 'tolerance'].includes(k)) &&
      Number.isInteger(p.tolerance) &&
      p.tolerance >= 0 &&
      p.tolerance <= 60,
    'Choose a matching window from 0 to 60 minutes.',
  )
  validTime(p.missingTime)
}
const DAY = 86_400_000
const minutes = (day: string, time: string) =>
  Date.parse(day) / 60_000 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
export const priorDay = (d: string) => new Date(Date.parse(d) - DAY).toISOString().slice(0, 10)
export const normalizeMerchant = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const eligibleEmi = (r: StatementImportRow) =>
  r.direction === 'charge' && r.kind === 'purchase' && emiEligibilityText(r.description)
export const isInstallmentRow = (r: StatementImportRow) =>
  !unsupportedStatementType(r) &&
  !eligibleEmi(r) &&
  r.direction === 'charge' &&
  (r.bucket === 'emi' ||
    r.kind === 'emi' ||
    /^\s*(?:EM[IIL][, ]*)?(?:PRIN(?:CIPAL)?|INT(?:EREST)?)\b.*\b(?:EM[IIL]|NBR|LOAN)\b/i.test(r.description) ||
    /^\s*EM[IIL]\s*[,.: -]*(?:principal|interest|PRIN|INT|\d{1,3}\s*\/)\b/i.test(r.description))
export const statementTime = (r: StatementImportRow, source?: StatementImport) =>
  r.time === '00:00' && !isInstallmentRow(r) && !(source && (installmentEvidence(source, r) || hdfcLaterTax(source, r)))
    ? undefined
    : r.time
export const sourceOrder = (a: StatementImportRow, b: StatementImportRow) =>
  compare(a.day, b.day) ||
  compare(statementTime(a) ?? '', statementTime(b) ?? '') ||
  Number(a.id.slice(4)) - Number(b.id.slice(4))
const entryOrder = (a: Entry, b: Entry) =>
  compare(a.day, b.day) || compare(a.time ?? '', b.time ?? '') || compare(a.id, b.id)
const names = (e: Entry) => new Set([e.label, e.merchant].filter((s): s is string => Boolean(s)).map(normalizeMerchant))
const merchantFits = (r: StatementImportRow, e: Entry) => names(e).has(normalizeMerchant(r.description))
export const userClosingRule = (a: Account, issuer?: string) =>
  a.closingDayNextBill ?? (issuer !== undefined ? issuer === 'hdfc' : /\bhdfc\b/i.test(a.institution ?? a.name))
export const sourceDefaultClosingRule = (source: StatementImport, close: string) =>
  source.data.period.statementDate !== undefined
    ? source.data.period.statementDate === close
    : source.data.issuer === 'hdfc'
export const sourceClosingRule = (a: Account, source: StatementImport, close: string) =>
  a.closingDayNextBill ?? sourceDefaultClosingRule(source, close)
const reward = (r: StatementImportRow) =>
  /\b(?:reward\s+(?:points|redemption)|points\s+(?:redemption|redeemed)|redeemed\s+(?:reward\s+)?points)\b/i.test(
    r.description,
  )
const conversion = (r: StatementImportRow) => /\bemi\s+conversion\b|\bconverted\s+to\s+emi\b/i.test(r.description)
const offset = (r: StatementImportRow) => /\b(?:emi|interest)\s+(?:offset|subvention)\b/i.test(r.description)
const tax = (r: StatementImportRow) => /\b[ICSU]?GST\b/i.test(r.description)
const sourceWords = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const standaloneMovementFee = /\b(?:cash\s+(?:advance|withdrawal)|card\s+to\s+bank)\s+(?:fee|fees|charge|charges)\b/i
const specializedFee = /\b(?:foreclos(?:ure|ed)|emi\s+conversion)\s+(?:fee|fees|charge|charges)\b/i
export const explicitOrdinaryFee = (r: StatementImportRow) =>
  /\b(?:annual|membership|renewal|card|platform)\s+(?:fee|charges?)\b/i.test(sourceWords(r.description)) ||
  standaloneMovementFee.test(sourceWords(r.description))
/** Specialized principal movements require their own accounting path; an
 * independently identified fee on the same service is not principal. */
export const isSpecialCharge = (text: string) => {
  const words = sourceWords(text)
  return (
    !standaloneMovementFee.test(words) &&
    !specializedFee.test(words) &&
    /\b(?:cash\s+(?:advance|withdrawal)|card\s+to\s+bank|foreclos(?:ure|ed)|emi\s+conversion)\b/i.test(words)
  )
}
/** Shared interpretation of immutable source. Ambiguous credit/charge can
 * overlap several classes, but explicit source types remain disjoint. */
export function sourceReviewKinds(r: StatementImportRow, source?: StatementImport): ReviewKind[] {
  const bad = unsupportedStatementType(r)
  if (bad) return []
  if (r.direction === 'credit') {
    if (reward(r)) return ['reward-credit']
    if (conversion(r)) return ['emi-conversion', 'refund']
    if (offset(r)) return ['emi-offset', 'cashback']
    if (r.kind === 'other-credit')
      return ['refund', 'payment', 'cashback', 'reward-credit', 'emi-conversion', 'emi-offset']
    if (r.kind === 'refund') return ['refund', 'emi-conversion']
    if (r.kind === 'cashback') return ['cashback', 'emi-offset']
    return r.kind === 'payment' ? ['payment'] : []
  }
  if (isSpecialCharge(r.description)) return []
  if (eligibleEmi(r)) return ['purchase']
  if (source && hdfcLaterTax(source, r)) return ['emi-tax']
  if (isInstallmentRow(r) || (source && installmentEvidence(source, r))) return ['emi']
  if (explicitOrdinaryFee(r)) return ['fees']
  const k = displayedStatementKind(r)
  if (k === 'fees') return tax(r) ? ['fees', 'emi-tax'] : ['fees']
  if (k === 'purchase') return ['purchase']
  if (k === 'other-charge') return ['purchase', 'fees', 'emi', 'emi-tax', 'emi-offset']
  return []
}
export function explicitReviewKind(r: StatementImportRow, source?: StatementImport): ReviewKind | undefined {
  if (unsupportedStatementType(r) || (r.direction === 'charge' && isSpecialCharge(r.description))) return
  if (r.direction === 'credit' && reward(r)) return 'reward-credit'
  if (r.direction === 'credit' && conversion(r)) return 'emi-conversion'
  if (r.direction === 'credit' && offset(r)) return 'emi-offset'
  if (source && hdfcLaterTax(source, r)) return 'emi-tax'
  if (isInstallmentRow(r) || (source && installmentEvidence(source, r))) return 'emi'
  if (eligibleEmi(r)) return 'purchase'
  if (explicitOrdinaryFee(r)) return 'fees'
  const k = displayedStatementKind(r)
  return k === 'purchase' || k === 'payment' || k === 'refund' || k === 'cashback' || k === 'fees' ? k : undefined
}
/** True if two source narrations have not supplied enough independent evidence
 * to prove distinct. A one-letter OCR difference cannot prove a second charge. */
function oneGlyph(a: string, b: string) {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0,
    j = 0,
    d = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++d > 1) return false
    if (a.length >= b.length) i++
    if (b.length >= a.length) j++
  }
  return d + (a.length - i) + (b.length - j) <= 1
}
export const sameOrOneGlyphName = (a: string, b: string) => oneGlyph(normalizeMerchant(a), normalizeMerchant(b))
const trustworthy = (s: StatementImport, r: StatementImportRow) =>
  s.data.pages[r.page - 1] === 'text' && !s.data.issues.some((x) => x.page === r.page)
const genericName = (s: string) =>
  /^(?:(?:card|service|issuer|other|miscellaneous|general)\s+)?(?:payment|cashback|refund|purchase|charges?|credits?|debits?|transaction|gst|interest|fees?)(?:\s+received)?$/.test(
    s,
  )
const creditMerchant = (s: string) =>
  normalizeMerchant(s)
    .replace(/\b(?:refund(?:ed|s)?|returned|reversed|reversal|cashback|cash back|credit(?:ed)?|received)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
export function sourceIdentityOverlap(
  a: StatementImport,
  x: StatementImportRow,
  b: StatementImport,
  y: StatementImportRow,
  tolerance = 5,
) {
  if (a.card !== b.card || signedRow(x) !== signedRow(y)) return false
  // A separately supported explicit fee versus purchase or refund versus
  // cashback/payment remains distinct; conversion/refund, benefit/offset
  // and unknown type deliberately share possibilities.
  if (definitelyDistinctStatementRoles(a, x, b, y)) return false
  const xt = statementTime(x, a),
    yt = statementTime(y, b)
  const date =
    x.day === y.day ||
    x.postedDay === y.day ||
    y.postedDay === x.day ||
    Boolean(x.postedDay && x.postedDay === y.postedDay)
  const gap = xt && yt ? Math.abs(minutes(x.day, xt) - minutes(y.day, yt)) : Infinity
  if (!date && gap > tolerance) return false
  if (xt && yt && gap > tolerance && trustworthy(a, x) && trustworthy(b, y)) return false
  const xn = normalizeMerchant(x.description),
    yn = normalizeMerchant(y.description)
  if (xn === yn) return true
  if (genericName(xn) || genericName(yn)) return true
  const xm = x.direction === 'credit' ? creditMerchant(x.description) : xn,
    ym = y.direction === 'credit' ? creditMerchant(y.description) : yn
  if (!xm || !ym || xm === ym) return true
  if (!trustworthy(a, x) || !trustworthy(b, y)) return oneGlyph(xm, ym) || oneGlyph(xn, yn)
  // Different printed names on two genuine purchase or fee rows identify
  // separate merchants. Generic repayment and credit descriptions differ
  // between statement formats; name alone cannot disambiguate them.
  if (
    x.direction === 'credit' &&
    (!['refund', 'cashback'].includes(x.kind) || !['refund', 'cashback'].includes(y.kind))
  )
    return true
  return false
}
export type AutoPostingKind = 'purchase' | 'fees' | 'cashback'
export function autoPostingKind(r: StatementImportRow, source?: StatementImport): AutoPostingKind | undefined {
  const k = explicitReviewKind(r, source)
  if (
    unsupportedStatementType(r) ||
    (r.direction === 'charge' && isSpecialCharge(r.description)) ||
    isInstallmentRow(r) ||
    (k === 'fees' && tax(r) && !explicitOrdinaryFee(r))
  )
    return
  return k === 'purchase' || k === 'fees' || k === 'cashback' ? k : undefined
}
export type ValidationStatus = 'matched' | 'missing' | 'possible' | 'needs-you' | 'book-only'
export interface ValidationItem {
  row?: Id
  entry?: Entry
  status: ValidationStatus
  as?: ReviewKind
  reason?: string
  candidates?: Entry[]
  committed?: boolean
  settlement?: { entry: Id; bill: Id; amount: Paise; billName: string }
  autoKind?: AutoPostingKind
  preset?: { name: string; category?: Id }
  amount?: Paise
  possibleReason?: 'time' | 'date' | 'amount' | 'type'
}
export interface StatementValidation {
  items: ValidationItem[]
  bulkSettlements?: NonNullable<ValidationItem['settlement']>[]
  counts: Record<ValidationStatus, number>
  warning: boolean
  preferences: Pick<StatementPreferences, 'missingTime' | 'tolerance'>
}
export interface ValidationInput {
  source: StatementImport
  cycle: ReviewCycle
  entries: Entry[]
  period: readonly Entry[]
  linked: ReadonlyMap<Id, Entry>
  reserved: ReadonlySet<Id>
  conflict: ReadonlyMap<Id, string>
  deferred: ReadonlySet<Id>
  otherOwned?: ReadonlySet<Id>
  guard?: string
  preferences: StatementPreferences
  categoryHistory?: readonly Entry[]
  merchantHistory?: ReadonlyMap<string, Entry>
  blocked?: ReadonlyMap<Id, string>
  historicalRows?: ReadonlyMap<Id, string>
}
interface Edge {
  row: Id
  entry: Entry
  as: ReviewKind
  sameMerchant: boolean
  gap: number
}
function preference(
  r: StatementImportRow,
  e: Entry,
  cycle: ReviewCycle,
  p: StatementPreferences,
  statementDate?: string,
  source?: StatementImport,
) {
  const rt = statementTime(r, source),
    et = e.timeFilled ? undefined : e.time
  const ed = e.issuerDay ?? e.day,
    day = r.day === ed || (isInstallmentRow(r) && r.day === (statementDate ?? cycle.close) && priorDay(r.day) === e.day)
  const distance = rt && et ? Math.abs(minutes(r.day, rt) - minutes(ed, et)) : Infinity
  const gap = day && rt && et && r.day !== ed ? Math.abs(minutes(r.day, rt) - minutes(r.day, et)) : distance
  return { day, exact: (day && (!rt || !et || gap <= p.tolerance)) || distance <= p.tolerance, gap }
}
/** Successive shortest augmentations optimize cardinality first, then strong
 * merchant evidence and total printed-time error. No greedy swap can improve
 * a named exact match at the expense of another stronger match. */
function assignment(rows: Id[], entries: Entry[], edges: Map<Id, Edge[]>, namedOnly = false) {
  const result = new Map<Id, Edge>(),
    entryIds = new Set(entries.map((e) => e.id)),
    n = rows.length,
    m = entries.length
  // A fully indistinguishable complete component can be paired directly.
  const all = rows.flatMap((id) => edges.get(id) ?? [])
  if (
    all.length === n * m &&
    all.every((e) => e.gap === Infinity) &&
    all.every((e) => e.sameMerchant === all[0].sameMerchant) &&
    (!namedOnly || all[0].sameMerchant)
  ) {
    for (let i = 0; i < Math.min(n, m); i++) {
      const hit = edges.get(rows[i])!.find((x) => x.entry.id === entries[i].id)!
      result.set(rows[i], hit)
    }
    return result
  }
  type Arc = { to: number; rev: number; cap: number; cost: number; edge?: Edge }
  const sink = n + m + 1,
    nodes = sink + 1,
    g: Arc[][] = Array.from({ length: nodes }, () => []),
    index = new Map(entries.map((e, i) => [e.id, i + n + 1]))
  const link = (u: number, v: number, cost: number, edge?: Edge) => {
    g[u].push({ to: v, rev: g[v].length, cap: 1, cost, edge })
    g[v].push({ to: u, rev: g[u].length - 1, cap: 0, cost: -cost })
  }
  for (let i = 0; i < n; i++) {
    link(0, i + 1, 0)
    for (const e of edges.get(rows[i]) ?? []) {
      if (!entryIds.has(e.entry.id) || (namedOnly && !e.sameMerchant)) continue
      link(
        i + 1,
        index.get(e.entry.id)!,
        (e.sameMerchant ? 0 : 121 * (Math.min(n, m) + 1)) + (Number.isFinite(e.gap) ? e.gap : 120),
        e,
      )
    }
  }
  for (let j = 0; j < m; j++) link(n + j + 1, sink, 0)
  for (;;) {
    const dis = Array(nodes).fill(Infinity),
      pv = Array(nodes).fill(-1),
      pe = Array(nodes).fill(-1),
      inQ = Array(nodes).fill(false),
      q = [0]
    dis[0] = 0
    inQ[0] = true
    for (let i = 0; i < q.length; i++) {
      const u = q[i]
      inQ[u] = false
      for (let j = 0; j < g[u].length; j++) {
        const a = g[u][j]
        if (!a.cap || dis[a.to] <= dis[u] + a.cost) continue
        dis[a.to] = dis[u] + a.cost
        pv[a.to] = u
        pe[a.to] = j
        if (!inQ[a.to]) {
          q.push(a.to)
          inQ[a.to] = true
        }
      }
    }
    if (pv[sink] < 0) break
    for (let v = sink; v !== 0; v = pv[v]) {
      const a = g[pv[v]][pe[v]]
      a.cap--
      g[v][a.rev].cap++
    }
  }
  for (let i = 0; i < n; i++) for (const a of g[i + 1]) if (a.edge && !a.cap) result.set(rows[i], a.edge)
  return result
}
export function compareStatement(input: ValidationInput): StatementValidation {
  const { source, cycle, preferences } = input,
    rows = source.data.rows.toSorted(sourceOrder)
  const ordered = input.entries
    .filter((e) => !e.hidden && !e.voided && e.kind !== 'reversal' && cardDelta(e, source.card) !== 0)
    .toSorted(entryOrder)
  const amounts = new Map<Paise, Entry[]>(),
    days = new Map<string, Entry[]>(),
    rowValues = new Map<Id, StatementImportRow>()
  for (const e of ordered) {
    const delta = cardDelta(e, source.card),
      a = amounts.get(delta) ?? [],
      d = days.get(e.day) ?? []
    a.push(e)
    amounts.set(delta, a)
    d.push(e)
    days.set(e.day, d)
  }
  const exact = new Map<Id, Edge[]>(),
    near = new Map<Id, { entry: Entry; reason: NonNullable<ValidationItem['possibleReason']> }[]>(),
    selected = new Map<Id, Edge>(),
    used = new Set<Id>(input.reserved),
    reverse = new Map<Id, Id[]>(),
    ambiguous = new Set<Id>(),
    deferredCandidates = new Map<Id, Entry[]>()
  for (const r of rows) {
    rowValues.set(r.id, r)
    if (input.linked.has(r.id)) continue
    const waitingOnly = Boolean(
      unsupportedStatementType(r) || input.historicalRows?.has(r.id) || input.deferred.has(r.id),
    )
    const delta = signedRow(r),
      candidates: Edge[] = [],
      possible: NonNullable<ReturnType<typeof near.get>> = []
    for (const e of amounts.get(delta) ?? []) {
      // A separate immutable source already accounts for this movement.
      // Only show it as conflicting when the two printed rows overlap.
      if (input.otherOwned?.has(e.id) && !input.historicalRows?.has(r.id)) continue
      if (dayDistance(r.day, e.issuerDay ?? e.day) > 7 && (!r.postedDay || dayDistance(r.postedDay, e.day) > 7))
        continue
      const as = movementKind(e, source.card),
        f = preference(r, e, cycle, preferences, source.data.period.statementDate, source),
        k = explicitReviewKind(r, source)
      if (
        f.exact &&
        as &&
        as === k &&
        sourceReviewKinds(r, source).includes(as) &&
        !used.has(e.id) &&
        !input.conflict.has(e.id) &&
        as !== 'emi'
      )
        candidates.push({ row: r.id, entry: e, as, sameMerchant: merchantFits(r, e), gap: f.gap })
      else if (!used.has(e.id) || input.conflict.has(e.id))
        possible.push({
          entry: e,
          reason: as !== k || as === 'emi' ? 'type' : !f.exact ? (f.day ? 'time' : 'date') : 'type',
        })
    }
    if (autoPostingKind(r, source) === 'purchase')
      for (const e of days.get(r.day) ?? [])
        if (
          !input.otherOwned?.has(e.id) &&
          !used.has(e.id) &&
          movementKind(e, source.card) === 'purchase' &&
          cardDelta(e, source.card) < 0 &&
          cardDelta(e, source.card) !== delta &&
          merchantFits(r, e)
        )
          possible.push({ entry: e, reason: 'amount' })
    // Set aside means undecided, not distinct. Keep its potential ledger entries
    // reserved from book-only actions, without consuming any automatic match slot.
    if (waitingOnly) {
      deferredCandidates.set(r.id, [
        ...new Map([...candidates, ...possible].map((x) => [x.entry.id, x.entry])).values(),
      ])
      continue
    }
    if (possible.length) near.set(r.id, possible)
    candidates.sort(
      (a, b) =>
        Number(b.sameMerchant) - Number(a.sameMerchant) ||
        (a.gap === b.gap ? 0 : a.gap - b.gap) ||
        entryOrder(a.entry, b.entry),
    )
    if (candidates.length) {
      exact.set(r.id, candidates)
      for (const edge of candidates) {
        const rs = reverse.get(edge.entry.id) ?? []
        rs.push(r.id)
        reverse.set(edge.entry.id, rs)
      }
    }
  }
  const visited = new Set<Id>()
  for (const first of exact.keys()) {
    if (visited.has(first)) continue
    const members = [first],
      entries = new Map<Id, Entry>()
    visited.add(first)
    for (let i = 0; i < members.length; i++)
      for (const e of exact.get(members[i])!) {
        if (entries.has(e.entry.id)) continue
        entries.set(e.entry.id, e.entry)
        for (const id of reverse.get(e.entry.id) ?? [])
          if (!visited.has(id)) {
            visited.add(id)
            members.push(id)
          }
      }
    members.sort((a, b) => sourceOrder(rowValues.get(a)!, rowValues.get(b)!))
    const distinct = new Set(members.map((id) => normalizeMerchant(rowValues.get(id)!.description))),
      unequal = members.length !== entries.size
    const namedOnly = unequal && distinct.size > 1 && members.length > entries.size
    const pair = assignment(members, [...entries.values()].sort(entryOrder), exact, namedOnly)
    if (!unequal && pair.size < members.length) {
      for (const id of members) ambiguous.add(id)
      continue
    }
    // If there are more equally plausible book entries than source rows,
    // only a forced merchant or exact time can safely select one identity.
    if (entries.size > members.length)
      for (const [id, e] of [...pair]) {
        const hits = exact.get(id)!.filter((x) => x.sameMerchant === e.sameMerchant && x.gap === e.gap)
        if (hits.length > 1) {
          pair.delete(id)
          ambiguous.add(id)
        }
      }
    for (const [id, e] of pair) {
      selected.set(id, e)
      used.add(e.entry.id)
    }
    if (namedOnly)
      for (const id of members)
        if (!selected.has(id) && exact.get(id)!.some((e) => !used.has(e.entry.id))) ambiguous.add(id)
  }
  const latest = new Map<string, Entry>()
  for (const e of (input.categoryHistory ?? ordered)
    .filter((e) => e.kind === 'purchase' && !e.voided && !e.hidden)
    .toSorted(entryOrder)
    .reverse())
    for (const n of names(e)) if (n && !latest.has(n)) latest.set(n, e)
  const matchedEntries = new Set<Id>(),
    unresolvedCandidates = new Set<Id>(),
    items: ValidationItem[] = []
  for (const r of rows) {
    const committed = input.linked.get(r.id),
      pair = selected.get(r.id)
    if (committed || pair) {
      const entry = (committed ?? pair?.entry)!
      matchedEntries.add(entry.id)
      items.push({
        row: r.id,
        entry,
        status: 'matched',
        as: pair?.as ?? movementKind(entry, source.card),
        committed: Boolean(committed),
        amount: cardDelta(entry, source.card),
      })
      continue
    }
    const waiting =
      input.historicalRows?.get(r.id) ??
      input.blocked?.get(r.id) ??
      (input.deferred.has(r.id)
        ? 'This row was set aside.'
        : unsupportedStatementType(r)
          ? 'Check this issuer reversal in Activity.'
          : undefined)
    if (waiting) {
      const choices = [
        ...new Map(
          [
            ...(deferredCandidates.get(r.id) ?? []),
            ...(exact.get(r.id) ?? []).map((x) => x.entry),
            ...(near.get(r.id) ?? []).map((x) => x.entry),
          ].map((e) => [e.id, e]),
        ).values(),
      ].filter((e) => !used.has(e.id) || input.conflict.has(e.id))
      for (const candidate of choices) unresolvedCandidates.add(candidate.id)
      items.push({
        row: r.id,
        status: 'needs-you',
        reason: waiting,
        ...(choices.length ? { entry: choices[0], candidates: choices.slice(0, 30) } : {}),
      })
      continue
    }
    const allNear = (near.get(r.id) ?? []).filter((x) => !used.has(x.entry.id) || input.conflict.has(x.entry.id)),
      choices = (exact.get(r.id) ?? []).filter((x) => !used.has(x.entry.id)).map((x) => x.entry)
    if (ambiguous.has(r.id)) {
      for (const candidate of choices) unresolvedCandidates.add(candidate.id)
      for (const candidate of allNear) unresolvedCandidates.add(candidate.entry.id)
      items.push({
        row: r.id,
        status: 'needs-you',
        reason: 'Several entries could match these rows. Choose which belong together.',
        candidates: choices.slice(0, 30),
      })
      continue
    }
    if (allNear.length) {
      for (const candidate of allNear) unresolvedCandidates.add(candidate.entry.id)
      const conflict = allNear.map((x) => input.conflict.get(x.entry.id)).find(Boolean),
        first = allNear.toSorted(
          (a, b) =>
            Number(merchantFits(r, b.entry)) - Number(merchantFits(r, a.entry)) ||
            dayDistance(r.day, a.entry.day) - dayDistance(r.day, b.entry.day) ||
            entryOrder(a.entry, b.entry),
        )[0]
      items.push({
        row: r.id,
        entry: first.entry,
        status: conflict || allNear.length > 1 || first.reason === 'type' ? 'needs-you' : 'possible',
        reason:
          conflict ??
          (allNear.length > 1
            ? 'More than one entry might be this transaction.'
            : first.reason === 'time'
              ? 'The times differ.'
              : first.reason === 'date'
                ? 'The dates differ.'
                : first.reason === 'amount'
                  ? 'The amounts differ.'
                  : 'Check the transaction type or EMI components.'),
        possibleReason: first.reason,
        candidates: allNear.map((x) => x.entry).slice(0, 30),
        amount: cardDelta(first.entry, source.card),
      })
      continue
    }
    const kind = autoPostingKind(r, source)
    if (!kind || input.guard) {
      items.push({
        row: r.id,
        status: 'needs-you',
        reason: input.guard ?? 'Confirm the transaction details before recording it.',
      })
      continue
    }
    const past =
      input.merchantHistory?.get(normalizeMerchant(r.description)) ?? latest.get(normalizeMerchant(r.description))
    items.push({
      row: r.id,
      status: 'missing',
      autoKind: kind,
      preset: { name: past?.label ?? r.description, category: past?.category },
    })
  }
  for (const e of input.period)
    if (
      !input.reserved.has(e.id) &&
      !matchedEntries.has(e.id) &&
      !unresolvedCandidates.has(e.id) &&
      !e.hidden &&
      !e.voided &&
      e.kind !== 'reversal'
    )
      items.push({ entry: e, status: 'book-only', amount: cardDelta(e, source.card) })
  items.sort((a, b) => {
    const ar = a.row ? rowValues.get(a.row) : undefined,
      br = b.row ? rowValues.get(b.row) : undefined
    return (
      compare(ar?.day ?? a.entry!.day, br?.day ?? b.entry!.day) ||
      compare((ar ? statementTime(ar) : a.entry?.time) ?? '', (br ? statementTime(br) : b.entry?.time) ?? '') ||
      (ar && br ? sourceOrder(ar, br) : Number(!ar) - Number(!br) || compare(a.entry?.id ?? '', b.entry?.id ?? ''))
    )
  })
  const counts: Record<ValidationStatus, number> = {
    matched: 0,
    missing: 0,
    possible: 0,
    'needs-you': 0,
    'book-only': 0,
  }
  for (const i of items) counts[i.status]++
  const a = assessStatementImport(source.data)
  return {
    items,
    counts,
    warning:
      a.completeness === 'review-needed' ||
      a.checks.some((c) => c.difference !== undefined && c.difference !== 0 && a.roundingCandidate !== c.difference),
    preferences,
  }
}
