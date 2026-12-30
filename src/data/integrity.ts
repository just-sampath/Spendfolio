import { addDays, isTime } from '../domain/math'
import { ReviewIntegrity, verifyStatementSessions } from './statement-review-integrity'
import {
  reactivateStatementImport,
  validateStatementImport,
  validateStatementImportCommand,
  validateStatementImportDiscardCommand,
} from '../domain/statement-import'
import type {
  Account,
  Claim,
  Document,
  Entry,
  EventKind,
  Obligation,
  Plan,
  Rollup,
  Statement,
  Id,
  Catalog,
  Command,
  ReceiptLink,
  Attachment,
  RewardRate,
  RewardUse,
  RewardProgram,
  Rewards,
  Deletion,
} from '../domain/model'
import { everyKind, defaultCatalog, holdingKinds, liquidKinds } from '../domain/model'
import {
  addRollup,
  canonical,
  integer,
  key,
  label,
  money,
  must,
  principalLeft,
  sum,
  today,
  validDay,
  validMonth,
} from '../domain/math'
import { applyRollup } from '../domain/ledger/rollup'
import { statementEmiUndoKinds, undoable } from '../domain/ledger/kinds'
import {
  baseKind,
  canCreditBill,
  canPostNextCycle,
  cardDelta,
  direction,
  isPayment,
  live,
  oldCorrection,
  paidCard,
  statementPaid,
} from '../domain/statements'
import { issuerClosingLedger } from '../domain/statement-attribution'
import { loanReserveId, loanForecast } from '../domain/loans'
import { billTotal, financeCost, reconcileForecast, taxOn, validateTerms } from '../domain/card-emi'
import { makeShare, shareId } from '../domain/obligations'
import { correctionReason, entryReceipts, restorableUntil } from '../domain/journal-operations'
import { attachmentBytes, digest } from './repository'
import type { Operation, Store } from './repository'

export interface RecordSource {
  scan<T>(store: Store): AsyncIterable<{ hash: string; value: T }>
  entry(id: Id): Promise<Entry | undefined>
  operationHash(id: Id): Promise<string>
}
interface Derived {
  documents: Document[]
  entries: Entry[]
  months: Rollup[]
  maxRevision: number
}
const fail = (message: string) => 'Book integrity: ' + message + ' Nothing was replaced.'
const need = (ok: unknown, message: string): void => must(ok, fail(message))
const hashLike = (x: unknown) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const encoding = new TextEncoder()
const homeAccountKinds = [...liquidKinds, ...holdingKinds, 'card', 'loan', 'person']
const eventKinds = everyKind<EventKind>({
  purchase: true,
  income: true,
  transfer: true,
  opening: true,
  adjustment: true,
  refund: true,
  cashback: true,
  'card-payment': true,
  lend: true,
  borrow: true,
  'settle-in': true,
  'settle-out': true,
  'loan-draw': true,
  'emi-payment': true,
  valuation: true,
  reversal: true,
  'emi-convert': true,
  'emi-bill': true,
  'emi-offset': true,
  'emi-close': true,
  'emi-adopt': true,
  'emi-tax': true,
  'statement-rounding': true,
  'reward-credit': true,
  'loan-contribution': true,
})
/** Commands that record something other than one posting of their own kind. */
const metaKinds = everyKind<Exclude<Command['type'], EventKind>>({
  account: true,
  save: true,
  catalog: true,
  statement: true,
  'statement-import': true,
  'statement-import-discard': true,
  'statement-import-reactivate': true,
  'statement-review': true,
  'statement-session': true,
  'statement-preferences': true,
  'card-closing-preference': true,
  'statement-payment-allocation': true,
  reward: true,
  plan: true,
  requote: true,
  amend: true,
  'receipt-add': true,
  'receipt-remove': true,
  correct: true,
  batch: true,
  reconcile: true,
  'reward-program': true,
  'cashback-expectation': true,
  'link-cashback': true,
  'loan-revise': true,
  'statement-withdraw': true,
  'bill-link': true,
  'plan-cancel': true,
  'remove-budget': true,
  delete: true,
  restore: true,
})
const documentTypes = everyKind<Document['type']>({
  account: true,
  catalog: true,
  project: true,
  budget: true,
  reserve: true,
  statement: true,
  'statement-import': true,
  'statement-reconciliation': true,
  'statement-preferences': true,
  reward: true,
  subscription: true,
  template: true,
  plan: true,
  holding: true,
  claim: true,
  amendment: true,
  reversed: true,
  obligation: true,
  reconciliation: true,
  correction: true,
  'receipt-link': true,
  'schedule-revision': true,
  'reward-program': true,
  'cashback-expectation': true,
  'cashback-link': true,
  'bill-link': true,
  deletion: true,
})
const refMap = (parts: { account: Id; delta: number }[]) => Object.fromEntries(parts.map((p) => [p.account, p.delta]))
const moneyMap = (parts: { account: Id; amount: number }[]) =>
  Object.fromEntries(parts.map((p) => [p.account, p.amount]))
const sharesMap = (parts: { person: Id; amount: number }[]) =>
  Object.fromEntries(parts.map((p) => [p.person, p.amount]))
const eq = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const sortedDay = (s: string) => {
  validDay(s)
  return s <= today()
}
const rateCheck = (r: RewardRate) => {
  need(r && Number.isSafeInteger(r.points) && r.points > 0 && r.points <= 10_000_000, 'Invalid reward conversion rate.')
  money(r.value)
}
const rewardValueCheck = (u: RewardUse) => {
  rateCheck(u.rate)
  need(Number.isSafeInteger(u.points) && u.points > 0 && u.points <= 10_000_000, 'Invalid reward redemption quantity.')
  money(u.value)
  need(
    BigInt(u.points) * BigInt(u.rate.value) === BigInt(u.value) * BigInt(u.rate.points),
    'Reward value differs from its exact conversion rate.',
  )
  if (u.minimumPoints !== undefined)
    need(
      Number.isSafeInteger(u.minimumPoints) && u.minimumPoints > 0 && u.minimumPoints <= u.points,
      'Reward redemption does not satisfy its minimum threshold.',
    )
  key(u.card)
}
const normalizedCredit = (c: Entry['statementCredit']) =>
  c ? { id: c.id, amount: c.amount, ...(c.minimum ? { minimum: c.minimum } : {}) } : undefined
const statementCreditCheck = (c: NonNullable<Entry['statementCredit']>) => {
  key(c.id)
  money(c.amount)
  money(c.minimum ?? 0, true)
  need((c.minimum ?? 0) <= c.amount, 'Minimum-due credit exceeds the statement credit.')
}

export function receiptRecord(bytes: Uint8Array<ArrayBuffer>): Attachment {
  const split = bytes.indexOf(10)
  must(split > 0 && split < 2048, fail('Malformed receipt metadata.'))
  const info = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, split)))
  must(info && typeof info === 'object', fail('Malformed receipt identity.'))
  key(info.id)
  const att = { id: info.id, name: info.name, mime: info.mime, bytes: bytes.slice(split + 1) }
  attachmentBytes(att)
  return att
}

type Stats = {
  q: Claim
  purchase?: { day: string; label: string }
  refund: number
  ownRefund: number
  cashback: number
  shareRefund: Map<Id, number>
  settled: Map<Id, number>
  reversed: boolean
}
const plus = (m: Map<string, number>, key: string, n: number) => m.set(key, sum([m.get(key) ?? 0, n]))
const checkNames = (x: Document) => {
  key(x.id)
  if ('name' in x && x.name !== undefined) label(x.name)
  need(documentTypes.includes(x.type), 'Unsupported document type.')
}
/** Independent projection from authenticated source facts. Keeps only link metadata,
 * current reference records and monthly aggregates, not archive bodies/ciphertext. */
export async function validateIntegrity(
  source: RecordSource,
  legacy: boolean,
  check: () => void = () => {},
): Promise<Derived> {
  const accounts = new Map<Id, Account>(),
    docs = new Map<Id, Document>(),
    claims = new Map<Id, Stats>(),
    plans = new Map<Id, Plan>(),
    bills = new Map<Id, Statement>()
  const obligations = new Map<Id, Obligation>(),
    expectedObligations = new Map<Id, Obligation>(),
    allocated = new Map<Id, number>(),
    loanReversals = new Set<Id>()
  const receipts = new Map<Id, Id>(),
    receiptLinks: ReceiptLink[] = [],
    docKeys = new Map<Id, string>(),
    entryHashes = new Map<Id, string>(),
    operations = new Set<string>()
  const obligationsByPerson = new Map<Id, Obligation[]>(),
    rolls = new Map<string, Rollup>(),
    totals = new Map<Id, number>()
  const loanReserves = new Map<string, number>(),
    loanReserveDates = new Map<string, string>()
  const loanReserveMove = (id: string, amount: number, day: string) => {
    plus(loanReserves, id, amount)
    if (day > (loanReserveDates.get(id) ?? '')) loanReserveDates.set(id, day)
  }
  // Previous editions credited the whole direct-EMI debit to its debt. Keep
  // only the exact, independently derived difference for restoring old books.
  const grossExtras = new Map<string, NonNullable<Rollup['cardPayments']>>(),
    sameDayGrossExtra = new Map<Id, number>()
  const grossExtra = (e: Entry, card: Id) => direction(e) * e.amount - cardDelta(e, card)
  const planEvents = new Map<Id, Entry[]>(),
    sameDayPayments = new Map<Id, number>(),
    reversals: Entry[] = [],
    reversedOriginal = new Set<Id>(),
    migration: Document[] = [],
    upgraded: Entry[] = []
  const rewardRows = new Map<Id, Rewards>(),
    checkedRewards = new Set<Id>(),
    creditAmounts = new Map<Id, number>(),
    creditMinimums = new Map<Id, number>(),
    sameDayCredits = new Map<Id, number>()
  const linkAudits = new Map<Id, { purchase: Id; id: Id; day: string }>(),
    linkedCreditOps = new Set<Id>(),
    timeHistory = new Map<Id, { revision: number; time?: string; previous?: string }[]>(),
    originalTimes = new Map<Id, string | undefined>()
  const programHistory = new Map<Id, { revision: number; record: RewardProgram }[]>(),
    redemptionHistory: { id: Id; revision: number; use: RewardUse; kind: 'checkout' | 'statement-credit' }[] = []
  const latestPrograms = new Map<Id, { revision: number; record: RewardProgram }>(),
    latestExpectations = new Map<Id, { revision: number; record: Document }>()
  const commandHistory = new Set<Id>(),
    parentCommands = new Map<
      Id,
      Extract<Command, { type: 'batch' | 'correct' | 'delete' | 'restore' | 'statement-review' }>
    >(),
    commandParents: { child: Id; parent: Id; command: Command; revision: number }[] = [],
    receiptHashes = new Map<Id, string>()
  const deferred = new Map<Id, number>(),
    deletions = new Map<Id, Deletion>(),
    hidden = new Set<Id>(),
    voided = new Map<Id, NonNullable<Entry['voided']>>()
  const billEdits = new Map<Id, number>(),
    closes = new Map<Id, Set<string>>(),
    linkedLater = new Set<Id>(),
    nextCycles = new Map<Id, Id[] | undefined>()
  const billLinked: { revision: number; command: Extract<Command, { type: 'bill-link' }> }[] = [],
    laterChecks: (() => void)[] = []
  const roundings = new Map<
      Id,
      { id: Id; statement: Id; day: string; delta: number; revision?: number; adjusted?: true; undo?: true }
    >(),
    oldCash = new Map<string, number>(),
    originalCycles = new Map<Id, Id[] | undefined>(),
    commandTypes = new Map<Id, Command['type']>()
  const replayOperations: Operation[] = []
  let catalog: Catalog | undefined,
    sessionArchive = false
  const seenMonths = new Set<string>(),
    sourceMeta = new Map<
      Id,
      {
        kind: EventKind
        day: string
        issuerDay?: string
        amount: number
        revision?: number
        category?: Id
        linked?: Id
        person?: Id
        allocations?: Id[]
        card?: Id
        installment?: Id
        statement?: Id
        time?: string
        rewardUse?: RewardUse
        statementCredit?: Entry['statementCredit']
        creditAccount?: Id
      }
    >()
  for await (const { value: d } of source.scan<Document>('documents')) {
    check()
    need(d && typeof d === 'object', 'Malformed encrypted document.')
    checkNames(d)
    need(!docKeys.has(d.id), 'Duplicate document identity.')
    docKeys.set(d.id, d.type)
    // Claims are the growing collection: keep compact link/ownership metadata here, never the original encrypted record.
    if (d.type === 'claim') {
      money(d.total, Boolean(d.rewardUse))
      if (d.rewardUse) {
        rewardValueCheck(d.rewardUse)
        need(d.rewardUse.minimumPoints === undefined, 'Checkout redemption must not use a statement threshold.')
      }
      money(d.own, true)
      money(d.refunded, true)
      money(d.ownRefunded, true)
      money(d.cashback, true)
      need(
        d.shares.length <= 30 &&
          (d.funding.length > 0 || (Boolean(d.rewardUse) && d.total === 0 && d.shares.length === 0)) &&
          d.funding.length <= 30 &&
          new Set(d.shares.map((s) => s.person)).size === d.shares.length &&
          new Set(d.funding.map((f) => f.account)).size === d.funding.length,
        'Invalid purchase allocations.',
      )
      for (const f of d.funding) {
        key(f.account)
        money(f.amount)
      }
      for (const s of d.shares) {
        key(s.person)
        money(s.amount)
        money(s.refunded, true)
        money(s.settled, true)
        need(s.refunded <= s.amount && s.settled <= s.amount, 'An ownership allocation exceeds the purchase.')
      }
      need(
        sum(d.funding.map((f) => f.amount)) === d.total &&
          sum([d.own, ...d.shares.map((s) => s.amount)]) === d.total &&
          d.ownRefunded <= d.own &&
          d.refunded <= d.total &&
          sum([d.ownRefunded, ...d.shares.map((s) => s.refunded)]) === d.refunded &&
          d.cashback <= d.total,
        'Purchase totals disagree with their allocations.',
      )
      claims.set(d.id, {
        q: d,
        refund: 0,
        ownRefund: 0,
        cashback: 0,
        shareRefund: new Map(),
        settled: new Map(),
        reversed: false,
      })
      continue
    }
    docs.set(d.id, d)
    if (d.type === 'account') {
      need(homeAccountKinds.includes(d.kind), 'Unknown account kind.')
      integer(d.balance)
      if (d.kind === 'card') money(d.limit ?? 0)
      need(
        d.closingDayNextBill === undefined || (d.kind === 'card' && typeof d.closingDayNextBill === 'boolean'),
        'Invalid card closing-day setting.',
      )
      if (d.kind === 'person' && !legacy) {
        money(d.receivable ?? 0, true)
        money(d.payable ?? 0, true)
        need(
          (d.receivable ?? 0) - (d.payable ?? 0) === d.balance,
          'Person gross obligations do not equal the net balance.',
        )
      }
      accounts.set(d.id, d)
    }
    if (d.type === 'catalog') {
      need(d.id === 'catalog' && !catalog, 'Invalid catalog identity.')
      catalog = d
      need(
        d.categories.length > 0 &&
          d.categories.length <= 150 &&
          new Set(d.categories.map((c) => c.id)).size === d.categories.length,
        'Invalid category catalog.',
      )
      for (const c of d.categories) {
        key(c.id)
        label(c.name)
        need(/^#[a-f0-9]{6}$/i.test(c.tint), 'Invalid category color.')
      }
      for (const m of d.months) validMonth(m)
    }
    if (d.type === 'plan') plans.set(d.id, d)
    if (d.type === 'statement') bills.set(d.id, d)
    if (d.type === 'reward') rewardRows.set(d.id, d)
    if (d.type === 'cashback-link') {
      need(!linkAudits.has(d.entry) && sortedDay(d.day), 'Duplicate or future cashback association.')
      linkAudits.set(d.entry, { purchase: d.purchase, id: d.id, day: d.day })
    }
    if (d.type === 'deletion') {
      need(d.id === 'deletion:' + d.entry && sortedDay(d.day), 'Invalid deletion record.')
      deletions.set(d.entry, d)
    }
    if (d.type === 'obligation') {
      integer(d.original)
      integer(d.remaining)
      need(sortedDay(d.day), 'Future obligation source.')
      obligations.set(d.id, d)
    }
    if (d.type === 'receipt-link') {
      key(d.entry)
      key(d.receipt)
      need(sortedDay(d.added), 'Future attachment history.')
      if (d.removed)
        need(sortedDay(d.removed) && d.removed >= d.added, 'Receipt action predates attachment or is future-dated.')
      receiptLinks.push(d)
    }
  }
  const reviewAudit = new ReviewIntegrity(
    docs,
    { document: async <T extends Document>(id: Id) => docs.get(id) as T | undefined, entry: (id) => source.entry(id) },
    legacy,
  )
  const cat = catalog ?? defaultCatalog()
  const categoryKeys = new Set(cat.categories.map((c) => c.id))
  const acct = (id: Id, kinds?: string[]) => {
    const a = accounts.get(id)
    must(a && (!kinds || kinds.includes(a.kind)), fail('Missing or incompatible account.'))
    return a
  }
  const doc = (id: Id, type: string) => {
    need(docKeys.get(id) === type, 'Broken ' + type + ' reference.')
  }
  const monthDay = (day: number | undefined) =>
    need(day === undefined || (Number.isInteger(day) && day >= 1 && day <= 31), 'Invalid due day.')
  const claim = (id: Id | undefined) => {
    const s = id ? claims.get(id) : undefined
    must(s, fail('Missing original purchase link.'))
    return s
  }
  const importCycles = new Set<string>(),
    auditedImports = new Set<Id>()
  for (const d of docs.values()) {
    switch (d.type) {
      case 'statement-import': {
        validateStatementImport(d)
        acct(d.card, ['card'])
        need(sortedDay(d.stagedOn), 'Future statement import.')
        if (!d.discarded && d.data.period.close) {
          const cycle = d.card + '|' + d.data.period.close
          need(!importCycles.has(cycle), 'Duplicate card statement import cycle.')
          importCycles.add(cycle)
        }
        break
      }
      case 'statement':
        acct(d.card, ['card'])
        validDay(d.start)
        need(sortedDay(d.close) && d.start <= d.close && d.close <= validDay(d.due), 'Invalid statement dates.')
        need(
          d.closingDayNextBill === undefined || typeof d.closingDayNextBill === 'boolean',
          'Invalid recorded closing-day rule.',
        )
        money(d.total, true)
        money(d.minimum, true)
        money(d.paid, true)
        money(d.creditApplied ?? 0, true)
        money(d.minimumCreditApplied ?? 0, true)
        money(d.sameDayCredit ?? 0, true)
        integer(d.ledger)
        need(
          Array.isArray(d.closingPayments) &&
            d.closingPayments.every(
              (p, i) =>
                p &&
                typeof p.entry === 'string' &&
                typeof p.counted === 'boolean' &&
                (i === 0 || d.closingPayments[i - 1].entry < p.entry),
            ),
          'Invalid saved closing-payment membership.',
        )
        integer(d.deferred ?? 0)
        if (d.withdrawn)
          need(
            sortedDay(d.withdrawn) &&
              !d.paid &&
              !d.creditApplied &&
              !d.sameDayPayment &&
              !d.sameDayCredit &&
              !d.deferred &&
              !d.roundingDelta,
            'A withdrawn statement still holds money.',
          )
        need(
          d.minimum <= d.total &&
            sum([d.paid, d.creditApplied ?? 0]) <= d.total &&
            (d.minimumCreditApplied ?? 0) <= Math.min(d.minimum, d.creditApplied ?? 0),
          'Invalid statement amounts.',
        )
        break
      case 'plan':
        acct(d.debt, ['card', 'loan'])
        if (d.cancelled)
          need(
            sortedDay(d.cancelled) &&
              !d.emiAccount &&
              !d.closed &&
              d.installments.every((i) => !i.actual && !i.paidPrincipal && !i.paidInterest && !i.paidFee),
            'A cancelled plan still has postings.',
          )
        if (d.converted) need(Boolean(d.emiAccount) && sortedDay(d.converted), 'Invalid conversion date.')
        if (d.issuerLoan !== undefined) label(d.issuerLoan, 240)
        if (d.adopted) {
          doc(d.adopted.source, 'statement-import')
          key(d.adopted.opening)
          need(
            !d.purchase &&
              d.cardTerms &&
              d.converted &&
              d.emiAccount &&
              Number.isSafeInteger(d.adopted.first) &&
              Number.isSafeInteger(d.adopted.total) &&
              d.adopted.first >= 1 &&
              d.adopted.first <= d.adopted.total &&
              d.adopted.total <= 360,
            'Invalid statement opening EMI.',
          )
        }
        if (d.purchase) {
          const q = claim(d.purchase).q
          need(
            q.plans.includes(d.id) !== Boolean(d.cancelled) && q.funding.some((f) => f.account === d.debt),
            'Plan purchase link is not reciprocal.',
          )
        }
        if (d.project) doc(d.project, 'project')
        if (d.person) acct(d.person, ['person'])
        need(
          d.installments.length > 0 &&
            d.installments.length <= (d.loanTerms ? 1000 : 361) &&
            new Set(d.installments.map((i) => i.id)).size === d.installments.length,
          'Invalid repayment schedule.',
        )
        for (const i of d.installments) {
          validDay(i.due)
          key(i.id)
          for (const n of [
            i.principal,
            i.interest,
            i.fee,
            i.paidPrincipal,
            i.paidInterest,
            i.paidFee,
            i.interestGst ?? 0,
            i.feeGst ?? 0,
          ])
            money(n, true)
          need(
            i.paidPrincipal <= i.principal && i.paidInterest <= i.interest && i.paidFee <= i.fee,
            'An installment is overpaid.',
          )
          if (i.actual) {
            const a = i.actual
            need(
              sortedDay(a.day) && Boolean(d.cardTerms) && !i.paidPrincipal && !i.paidInterest && !i.paidFee,
              'Invalid actual statement row.',
            )
            for (const n of [a.principal, a.interest, a.interestGst, a.fee, a.feeGst]) money(n, true)
            integer(a.adjustment, 100)
            if (a.issuerDay)
              need(
                sortedDay(a.issuerDay) && addDays(a.issuerDay, -1) === a.day,
                'Invalid original issuer installment date.',
              )
            if (a.laterTax) {
              key(a.laterTax.entry)
              money(a.laterTax.amount)
              need(
                sortedDay(a.laterTax.day) &&
                  a.laterTax.day >= (a.issuerDay ?? a.day) &&
                  !a.interestGst &&
                  a.interest > 0 &&
                  taxOn(a.interest, 1800) === a.laterTax.amount,
                'Invalid separate installment interest tax.',
              )
            }
          }
        }
        if (d.loanTerms) {
          need(
            !d.cardTerms &&
              acct(d.debt).kind === 'loan' &&
              sortedDay(d.loanTerms.effective) &&
              sortedDay(d.loanTerms.asOf ?? d.loanTerms.effective),
            'Invalid loan forecast account or date.',
          )
          monthDay(d.loanTerms.anchorDay)
          loanForecast(principalLeft(d), d.loanTerms, 'check')
        }
        if (d.cardTerms) {
          validateTerms(d.cardTerms)
          if (d.emiAccount) acct(d.emiAccount, ['loan'])
          if (d.closed) need(Boolean(d.closeBill) && sortedDay(d.closed), 'Invalid issuer closure.')
        }
        break
      case 'project':
        validDay(d.start)
        if (d.end) need(validDay(d.end) >= d.start, 'Invalid project dates.')
        for (const p of d.people) acct(p, ['person'])
        if (d.goal !== undefined) money(d.goal, true)
        break
      case 'reserve':
        acct(d.account, liquidKinds)
        money(d.amount, true)
        if (d.loanPlan) {
          doc(d.loanPlan, 'plan')
          need(
            d.id === loanReserveId(d.loanPlan, d.account) && d.lastLoanDay && sortedDay(d.lastLoanDay),
            'Invalid loan contribution reserve identity.',
          )
        }
        if (d.goal !== undefined) money(d.goal, true)
        break
      case 'budget':
        validMonth(d.month)
        money(d.amount)
        need(d.category === 'all' || categoryKeys.has(d.category), 'Budget category missing.')
        break
      case 'subscription':
        acct(d.account, [...liquidKinds, 'card'])
        validDay(d.next)
        monthDay(d.anchorDay)
        money(d.amount)
        need(
          categoryKeys.has(d.category) && ['active', 'paused', 'cancelled'].includes(d.status),
          'Subscription reference missing.',
        )
        break
      case 'template':
        acct(d.account, [...liquidKinds, 'card'])
        money(d.amount)
        need(categoryKeys.has(d.category), 'Template category missing.')
        break
      case 'holding':
        acct(d.account, holdingKinds)
        money(d.invested, true)
        if (d.next) validDay(d.next)
        monthDay(d.anchorDay)
        if (d.expected !== undefined) money(d.expected, true)
        break
      case 'reward':
        acct(d.card, ['card'])
        integer(d.points)
        need(sortedDay(d.date) && d.points !== 0, 'Invalid rewards posting.')
        label(d.note)
        if (d.kind !== undefined) {
          need(
            ['earn', 'adjust', 'expire', 'checkout', 'statement-credit', 'return'].includes(d.kind),
            'Unknown rewards posting type.',
          )
          if (d.kind === 'earn' || d.kind === 'return')
            need(d.points > 0, 'Earned or returned rewards must be positive.')
          if (['expire', 'checkout', 'statement-credit'].includes(d.kind))
            need(d.points < 0, 'Spent or expired points must be negative.')
          if (['checkout', 'statement-credit', 'return'].includes(d.kind)) {
            need(d.entry && d.rate && d.value && d.id === 'reward:' + d.entry, 'Missing redemption audit link.')
            rewardValueCheck({
              card: d.card,
              points: Math.abs(d.points),
              rate: d.rate!,
              value: d.value!,
              minimumPoints: d.minimumPoints,
            })
            need(
              d.kind === 'statement-credit' ? d.minimumPoints !== undefined : d.minimumPoints === undefined,
              'Invalid historic redemption threshold.',
            )
          } else
            need(
              d.entry === undefined && d.rate === undefined && d.value === undefined && d.minimumPoints === undefined,
              'Manual points cannot contain an issuer redemption.',
            )
        } else
          need(
            d.entry === undefined && d.rate === undefined && d.value === undefined && d.minimumPoints === undefined,
            'Legacy points cannot contain a redemption link.',
          )
        break
      case 'reward-program':
        acct(d.card, ['card'])
        need(d.id === 'reward-program:' + d.card, 'Invalid reward program identity.')
        label(d.name)
        if (d.checkout) rateCheck(d.checkout)
        if (d.statement) {
          rateCheck(d.statement)
          need(
            Number.isSafeInteger(d.statement.minimumPoints) &&
              d.statement.minimumPoints > 0 &&
              d.statement.minimumPoints <= 10_000_000,
            'Invalid minimum points threshold.',
          )
        }
        break
      case 'cashback-expectation':
        claim(d.purchase)
        need(
          d.id === 'cashback-expectation:' + d.purchase && sortedDay(d.day),
          'Invalid anticipated cashback identity or date.',
        )
        if (d.rateBps !== undefined)
          need(
            Number.isSafeInteger(d.rateBps) && d.rateBps >= 0 && d.rateBps <= 10000,
            'Invalid anticipated cashback rate.',
          )
        if (d.amount !== undefined) {
          money(d.amount, true)
          need(d.amount <= claim(d.purchase).q.total, 'Anticipated cashback exceeds the net funded purchase.')
        }
        break
      case 'cashback-link':
        claim(d.purchase)
        key(d.entry)
        break
      case 'obligation':
        acct(d.person, ['person'])
        if (d.purchase) claim(d.purchase)
        break
      case 'reconciliation':
        acct(d.account)
        integer(d.reported)
        integer(d.before)
        need(d.reported - d.before === d.change && sortedDay(d.day), 'Invalid reconciliation.')
        break
      // Checked where they are read, or by the review checks.
      case 'account':
      case 'catalog':
      case 'claim':
      case 'statement-reconciliation':
      case 'statement-preferences':
      case 'amendment':
      case 'reversed':
      case 'correction':
      case 'receipt-link':
      case 'schedule-revision':
      case 'bill-link':
      case 'deletion':
        break
      default:
        d satisfies never
    }
  }
  const histories = new Map<Id, Statement[]>()
  for (const s of bills.values())
    if (live(s)) (histories.get(s.card) ?? (histories.set(s.card, []), histories.get(s.card)!)).push(s)
  for (const rows of histories.values()) {
    rows.sort((a, b) => a.start.localeCompare(b.start) || a.close.localeCompare(b.close))
    for (let i = 1; i < rows.length; i++)
      need(rows[i - 1].close < rows[i].start, 'Duplicate or overlapping statement cycles.')
  }
  for await (const { hash, value: e } of source.scan<Entry>('entries')) {
    check()
    need(e && typeof e === 'object' && eventKinds.includes(e.kind), 'Unknown journal entry.')
    key(e.id)
    label(e.label)
    need(sortedDay(e.day), 'A future-dated actual posting must be corrected in the original version.')
    const zeroCheckout =
      e.amount === 0 &&
      Boolean(e.rewardUse) &&
      (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase'))
    money(e.amount, zeroCheckout)
    money(e.own, true)
    need(e.own <= e.amount, 'Personal share exceeds the movement.')
    need(e.time === undefined || isTime(e.time), 'Invalid local transaction time.')
    need(e.timeFilled === undefined || (e.timeFilled === true && isTime(e.time)), 'Invalid filled transaction time.')
    if (e.issuerDay !== undefined)
      need(
        baseKind(e) === 'emi-bill' && sortedDay(e.issuerDay) && addDays(e.issuerDay, -1) === e.day,
        'Invalid issuer date on an installment.',
      )
    if (e.rewardUse) {
      rewardValueCheck(e.rewardUse)
      acct(e.rewardUse.card, ['card'])
      const u = e.rewardUse
      need(['purchase', 'reward-credit'].includes(baseKind(e)), 'Unexpected linked reward redemption.')
      const row = rewardRows.get('reward:' + e.id)
      const kind = e.kind === 'purchase' ? 'checkout' : e.kind === 'reward-credit' ? 'statement-credit' : 'return'
      need(
        row &&
          row.entry === e.id &&
          row.kind === kind &&
          row.card === u.card &&
          row.date === e.day &&
          row.points === (kind === 'return' ? u.points : -u.points) &&
          eq(row.rate, u.rate) &&
          row.value === u.value &&
          row.minimumPoints === u.minimumPoints,
        'Reward transaction does not agree with its points movement.',
      )
      checkedRewards.add('reward:' + e.id)
    }
    for (const n of [e.income, e.spend, e.refund, e.cashback, e.cashIn, e.cashOut]) integer(n)
    const takenBack = e.kind === 'reversal' && (e.cashIn < 0 || e.cashOut < 0)
    need(
      (takenBack || (e.cashIn >= 0 && e.cashOut >= 0)) &&
        (e.legs.length >= 2 || (zeroCheckout && e.legs.length === 0)) &&
        e.legs.length <= 63 &&
        new Set(e.legs.map((l) => l.account)).size === e.legs.length &&
        sum(e.legs.map((l) => l.delta)) === 0,
      'Unbalanced or invalid posting legs.',
    )
    if (e.category) need(categoryKeys.has(e.category), 'Missing journal category.')
    if (e.project) doc(e.project, 'project')
    const real = e.legs.filter((l) => !l.account.startsWith('@')),
      virtual = e.legs.filter((l) => l.account.startsWith('@'))
    for (const l of virtual)
      need(
        ['@equity', '@spend', '@income', '@cashback', '@reward-credit'].includes(l.account),
        'Unknown balancing account.',
      )
    const pos = real.filter((l) => l.delta > 0),
      neg = real.filter((l) => l.delta < 0)
    for (const l of real) {
      acct(l.account)
      integer(l.delta)
      need(l.delta !== 0, 'Zero posting leg.')
      plus(totals, l.account, l.delta)
    }
    const pseudo = (id: string) => virtual.find((l) => l.account === id)?.delta ?? 0
    need(
      pseudo('@spend') === e.spend &&
        pseudo('@income') === -e.income &&
        pseudo('@cashback') === -e.cashback &&
        pseudo('@reward-credit') === (baseKind(e) === 'reward-credit' ? -direction(e) * e.amount : 0),
      'Summary classifications do not agree with posting legs.',
    )
    const cash = sum(real.filter((l) => liquidKinds.includes(acct(l.account).kind)).map((l) => l.delta))
    const noncash =
      ['opening', 'adjustment', 'valuation', 'statement-rounding'].includes(e.kind) ||
      (e.kind === 'reversal' && ['adjustment', 'valuation', 'opening'].includes(e.reversalKind ?? ''))
    if (takenBack)
      need(
        !noncash && -e.cashIn === Math.max(-cash, 0) && -e.cashOut === Math.max(cash, 0),
        'Cash taken back does not agree with the journal.',
      )
    else
      need(
        e.cashIn === (noncash ? 0 : Math.max(cash, 0)) && e.cashOut === (noncash ? 0 : Math.max(-cash, 0)),
        'Cash movement does not agree with the journal.',
      )
    if (e.hidden) hidden.add(e.id)
    if (e.voided) {
      need(
        ['reversed', 'corrected', 'deleted'].includes(e.voided.how) && e.kind !== 'reversal',
        'Invalid cancelled entry.',
      )
      voided.set(e.id, e.voided)
    }
    if (e.nextCycle) {
      need(
        e.nextCycle.length > 0 && new Set(e.nextCycle).size === e.nextCycle.length && canPostNextCycle(baseKind(e)),
        'Invalid next-bill confirmation.',
      )
      for (const card of e.nextCycle) {
        acct(card, ['card'])
        need(
          real.some((l) => l.account === card),
          'A next-bill confirmation names another card.',
        )
        const s = histories.get(card)?.find((s) => s.start <= e.day && e.day <= s.close)
        if (s) plus(deferred, s.id, cardDelta(e, card))
      }
    }
    if (e.kind !== 'reversal') nextCycles.set(e.id, e.nextCycle)
    if (baseKind(e) !== 'refund') need(e.refund === 0, 'A non-refund entry contains a refund.')
    const kindOf = (l: { account: Id }) => acct(l.account).kind
    const singleEquity = () =>
      need(
        real.length === 1 &&
          virtual.length === 1 &&
          virtual[0].account === '@equity' &&
          Math.abs(real[0].delta) === e.amount,
        'Invalid balance adjustment.',
      )
    if (e.kind === 'purchase') {
      const s = claim(e.id),
        q = s.q
      need(
        eq(e.rewardUse, q.rewardUse) &&
          !s.purchase &&
          e.amount === q.total &&
          e.own === q.own &&
          e.spend === q.own &&
          e.project === q.project &&
          e.category === q.category,
        'Purchase source differs from its claim.',
      )
      need(
        eq(moneyMap(q.funding), Object.fromEntries(neg.map((l) => [l.account, -l.delta]))) &&
          eq(sharesMap(q.shares), Object.fromEntries(pos.map((l) => [l.account, l.delta]))),
        'Purchase funding or ownership differs from posting legs.',
      )
      for (const l of pos) acct(l.account, ['person'])
      for (const l of neg) acct(l.account, [...liquidKinds, 'card', 'loan'])
      need(
        virtual.every((l) => l.account === '@spend'),
        'Invalid purchase classification.',
      )
      if (e.linked)
        need(['subscription', 'holding'].includes(docKeys.get(e.linked) ?? ''), 'Purchase recurrence link is missing.')
      s.purchase = { day: e.day, label: e.label }
    } else if (e.kind === 'refund') {
      const s = claim(e.linked)
      need(
        pos.length === 1 &&
          pos[0].delta === e.amount &&
          [...liquidKinds, 'card'].includes(kindOf(pos[0])) &&
          e.refund === e.amount &&
          e.spend === -e.own &&
          virtual.every((l) => l.account === '@spend'),
        'Refund does not agree with the credit or personal allocation.',
      )
      s.refund = sum([s.refund, e.amount])
      s.ownRefund = sum([s.ownRefund, e.own])
      for (const l of neg) {
        acct(l.account, ['person'])
        need(
          s.q.shares.some((x) => x.person === l.account),
          'Refund owner did not fund the original purchase.',
        )
        plus(s.shareRefund, l.account, -l.delta)
      }
    } else if (e.kind === 'cashback' || e.kind === 'emi-offset') {
      need(
        real.length === 1 &&
          [...liquidKinds, 'card'].includes(kindOf(real[0])) &&
          e.cashback === real[0].delta &&
          Math.abs(e.cashback) === e.amount &&
          virtual.every((l) => l.account === '@cashback'),
        'Invalid separately posted cashback.',
      )
      if (e.kind === 'cashback') need(e.cashback === e.amount, 'Direct cashback must be a positive actual credit.')
      if (e.kind === 'emi-offset') {
        const p = e.linked ? plans.get(e.linked) : undefined
        must(p?.cardTerms?.offer === 'cashback' && p.purchase, fail('Cashback adjustment has no matching offer.'))
        const s = claim(p.purchase)
        s.cashback = sum([s.cashback, e.cashback])
      } else if (e.linked) {
        const s = claim(e.linked)
        s.cashback = sum([s.cashback, e.cashback])
      }
    } else if (e.kind === 'reward-credit') {
      const u = e.rewardUse
      need(
        u &&
          u.minimumPoints !== undefined &&
          u.value === e.amount &&
          e.own === e.amount &&
          pos.length === 1 &&
          real.length === 1 &&
          pos[0].account === u.card &&
          pos[0].delta === e.amount &&
          kindOf(pos[0]) === 'card' &&
          virtual.length === 1 &&
          virtual[0].account === '@reward-credit' &&
          !e.spend &&
          !e.income &&
          !e.cashback,
        'Invalid issuer points credit posting.',
      )
    } else if (e.kind === 'income') {
      need(
        real.length === 1 &&
          pos.length === 1 &&
          liquidKinds.includes(kindOf(pos[0])) &&
          e.income === e.amount &&
          pos[0].delta === e.amount &&
          virtual.every((l) => l.account === '@income'),
        'Invalid income posting.',
      )
    } else if (e.kind === 'transfer' || e.kind === 'loan-draw') {
      need(
        !virtual.length &&
          real.length === 2 &&
          pos.length === 1 &&
          neg.length === 1 &&
          pos[0].delta === e.amount &&
          neg[0].delta === -e.amount,
        'Invalid transfer.',
      )
      if (e.kind === 'loan-draw') {
        acct(neg[0].account, ['loan'])
        acct(pos[0].account, liquidKinds)
      } else for (const l of real) acct(l.account, [...liquidKinds, ...holdingKinds])
    } else if (
      e.kind === 'opening' ||
      e.kind === 'adjustment' ||
      e.kind === 'valuation' ||
      e.kind === 'statement-rounding'
    ) {
      singleEquity()
      if (e.kind === 'valuation') acct(real[0].account, holdingKinds)
      if (e.kind === 'statement-rounding') {
        const s = e.linked ? bills.get(e.linked) : undefined
        need(
          Boolean(s) &&
            s!.card === real[0].account &&
            (e.amount <= 100 || e.roundingUndo || e.roundingRevision) &&
            !(e.roundingUndo && e.roundingRevision),
          'Invalid issuer rounding posting.',
        )
        roundings.set(e.id, {
          id: e.id,
          statement: e.linked!,
          day: e.day,
          delta: -cardDelta(e, s!.card),
          adjusted: e.roundingRevision,
          undo: e.roundingUndo,
        })
      }
      if (kindOf(real[0]) === 'person') {
        const id = (e.kind === 'opening' ? 'opening:' : 'adjustment:') + e.id
        expectedObligations.set(id, {
          type: 'obligation',
          id,
          person: real[0].account,
          source: e.id,
          day: e.day,
          label: e.label,
          kind: e.kind === 'opening' ? 'opening' : 'adjustment',
          original: real[0].delta,
          remaining: real[0].delta,
        })
      }
    } else if (['lend', 'borrow', 'settle-in', 'settle-out'].includes(e.kind)) {
      need(
        !virtual.length &&
          real.length === 2 &&
          pos.length === 1 &&
          neg.length === 1 &&
          pos[0].delta === e.amount &&
          neg[0].delta === -e.amount,
        'Invalid person settlement.',
      )
      const person = real.find((l) => kindOf(l) === 'person')
      need(
        person && person.account === e.person && real.some((l) => liquidKinds.includes(kindOf(l))),
        'Invalid person account link.',
      )
      const incoming = e.kind === 'borrow' || e.kind === 'settle-in'
      need(person!.delta === (incoming ? -e.amount : e.amount), 'Person movement has the wrong direction.')
      if (e.kind === 'borrow' || e.kind === 'lend') {
        const id = 'obligation:' + e.id
        expectedObligations.set(id, {
          type: 'obligation',
          id,
          person: person!.account,
          source: e.id,
          day: e.day,
          label: e.label,
          kind: e.kind,
          original: person!.delta,
          remaining: person!.delta,
        })
      }
    } else if (e.kind === 'loan-contribution') {
      const p = plans.get(e.linked ?? '')
      need(
        p &&
          !p.cardTerms &&
          acct(p.debt).kind === 'loan' &&
          real.length === 1 &&
          pos.length === 1 &&
          liquidKinds.includes(kindOf(pos[0])) &&
          pos[0].delta === e.amount &&
          e.own === 0 &&
          !e.income &&
          !e.spend &&
          !e.cashback &&
          virtual.length === 1 &&
          pseudo('@equity') === -e.amount,
        'Invalid loan contribution.',
      )
      const id = loanReserveId(e.linked!, pos[0].account)
      need(e.loanReserve?.id === id && e.loanReserve.amount === e.amount, 'Loan contribution is missing its reserve.')
      loanReserveMove(id, e.amount, e.day)
    } else if (e.kind === 'card-payment') {
      need(
        !virtual.length &&
          pos.length === 1 &&
          kindOf(pos[0]) === 'card' &&
          pos[0].delta === e.amount &&
          neg.every((l) => [...liquidKinds, 'person'].includes(kindOf(l))),
        'Invalid card repayment.',
      )
    } else if (e.kind === 'reversal') {
      need(e.linked && !reversedOriginal.has(e.linked), 'A movement was reversed twice.')
      reversedOriginal.add(e.linked!)
      reversals.push(e)
      need(
        e.reversalKind === undefined || undoable.has(e.reversalKind) || statementEmiUndoKinds.includes(e.reversalKind),
        'This posting cannot be taken back.',
      )
      if (e.reversalKind === 'purchase') {
        const s = claim(e.linked)
        s.reversed = true
      }
    } else if (e.kind === 'emi-tax') {
      need(
        neg.length === 1 &&
          kindOf(neg[0]) === 'card' &&
          neg[0].delta === -e.amount &&
          !pos.length &&
          e.category === 'fees' &&
          e.spend === e.amount &&
          e.own === e.amount,
        'Issuer interest tax does not agree with the card debit and expense.',
      )
      if (e.linked) {
        const p = plans.get(e.linked)
        must(p && p.debt === neg[0].account && e.installment, fail('Issuer interest tax has no plan or installment.'))
        const list = planEvents.get(p.id) ?? []
        list.push(e)
        planEvents.set(p.id, list)
      } else need(!e.installment, 'An unlinked tax cannot identify an installment.')
    } else if (['emi-convert', 'emi-bill', 'emi-close', 'emi-payment', 'emi-adopt'].includes(e.kind)) {
      const p = e.linked ? plans.get(e.linked) : undefined
      must(p, fail('Repayment posting has no plan.'))
      const list = planEvents.get(p.id) ?? []
      list.push(e)
      planEvents.set(p.id, list)
      if (e.kind === 'emi-payment') {
        need(
          !p.cardTerms && e.spend >= 0 && e.spend <= e.amount && virtual.every((l) => l.account === '@spend'),
          'A statement-mode plan contains an invalid direct repayment.',
        )
        need(
          (pos.find((l) => l.account === p.debt)?.delta ?? 0) === e.amount - e.spend &&
            pos.every((l) => l.account === p.debt) &&
            neg.every((l) => [...liquidKinds, 'person'].includes(kindOf(l))) &&
            sum(neg.map((l) => -l.delta)) === e.amount,
          'Direct EMI posting does not agree with actual funding.',
        )
        if (e.loanReserve) {
          const id = loanReserveId(p.id, neg[0].account)
          money(e.loanReserve.amount)
          need(
            neg.length === 1 &&
              e.loanReserve.id === id &&
              e.loanReserve.amount <= e.amount - e.spend &&
              e.own === e.amount - e.loanReserve.amount,
            'Loan payment contribution does not match the actual principal.',
          )
          loanReserveMove(id, -e.loanReserve.amount, e.day)
        }
      } else {
        const debt = p.emiAccount ?? 'emi:' + p.id
        need(
          Boolean(p.cardTerms && (p.emiAccount || e.voided)) && acct(debt).kind === 'loan',
          'Missing issuer conversion liability.',
        )
        if (e.kind === 'emi-convert')
          need(
            !virtual.length &&
              real.length === 2 &&
              pos[0]?.account === p.debt &&
              pos[0]?.delta === p.cardTerms!.booked &&
              neg[0]?.account === debt &&
              neg[0]?.delta === -p.cardTerms!.booked &&
              e.amount === p.cardTerms!.booked,
            'Issuer conversion movements are malformed.',
          )
        else if (e.kind === 'emi-adopt') {
          singleEquity()
          need(
            !pos.length &&
              neg[0]?.account === debt &&
              e.amount === p.cardTerms!.booked &&
              !e.own &&
              !e.spend &&
              (e.voided || p.adopted?.opening === e.id),
            'Issuer opening EMI does not match a single opening liability.',
          )
        } else {
          const row = e.voided
            ? undefined
            : e.kind === 'emi-close'
              ? p.closeBill
              : p.installments.find((i) => i.id === e.installment)?.actual
          if (row)
            need(
              row.day === e.day &&
                row.issuerDay === e.issuerDay &&
                e.amount === billTotal(row) &&
                e.spend === financeCost(row) &&
                (pos.find((l) => l.account === debt)?.delta ?? 0) === row.principal &&
                e.statement === row.statement,
              'Issuer installment differs from its actual row.',
            )
          else need(legacy || Boolean(e.voided), 'An issuer charge has no actual installment identity.')
          need(
            neg.length === 1 &&
              neg[0].account === p.debt &&
              neg[0].delta === -e.amount &&
              pos.every((l) => l.account === debt) &&
              virtual.every((l) => l.account === '@spend'),
            'Issuer charge does not move the correct liability.',
          )
        }
      }
    }
    const personDeltas = new Map(real.filter((l) => kindOf(l) === 'person').map((l) => [l.account, l.delta]))
    if (e.allocations?.length) {
      const allocatedPeople = new Map<Id, number>(),
        projects = new Map<Id, number>()
      for (const a of e.allocations) {
        integer(a.amount)
        need(a.amount !== 0, 'Zero obligation settlement.')
        const o = obligations.get(a.obligation)
        must(o && o.day <= e.day, fail('Invalid obligation settlement link.'))
        need(
          o.kind === 'share' || Math.sign(a.amount) * direction(e) === Math.sign(o.original),
          'A standalone obligation was settled in the wrong direction.',
        )
        plus(allocated, a.obligation, a.amount)
        plus(allocatedPeople, o.person, -a.amount)
        if (o.purchase) {
          const s = claim(o.purchase)
          plus(s.settled, o.person, a.amount)
          if (s.q.project) plus(projects, s.q.project, a.amount)
        }
      }
      need(
        eq(Object.fromEntries(allocatedPeople), Object.fromEntries(personDeltas)),
        'Obligation allocations do not equal the actual money movement.',
      )
      if (e.projectSettlements || (!legacy && projects.size))
        need(
          eq(
            Object.fromEntries(projects),
            Object.fromEntries((e.projectSettlements ?? []).map((x) => [x.project, x.amount])),
          ),
          'Project recovery does not agree with its separate claims.',
        )
    } else if (['settle-in', 'settle-out', 'emi-payment', 'card-payment'].includes(e.kind) && personDeltas.size) {
      need(legacy, 'A person settlement is missing its ownership allocation.')
      const purchase = e.kind === 'emi-payment' ? plans.get(e.linked ?? '')?.purchase : e.linked
      if (purchase && claims.has(purchase))
        for (const [p, delta] of personDeltas) plus(claim(purchase).settled, p, -delta)
    }
    for (const id of entryReceipts(e)) {
      key(id)
      need(!receipts.has(id), 'A receipt has multiple current owners.')
      receipts.set(id, e.id)
    }
    if (e.statementCredit) {
      const credit = e.statementCredit,
        sign = direction(e)
      statementCreditCheck(credit)
      const s = bills.get(credit.id)
      need(
        canCreditBill(baseKind(e)) &&
          s &&
          live(s) &&
          real.some((l) => l.account === s.card && l.delta === sign * e.amount) &&
          s.close <= e.day &&
          credit.amount <= e.amount,
        'Invalid issuer-confirmed statement credit.',
      )
      plus(creditAmounts, credit.id, sign * credit.amount)
      plus(creditMinimums, credit.id, sign * (credit.minimum ?? 0))
      if (s!.close === e.day) plus(sameDayCredits, credit.id, sign * e.amount)
    }
    for (const a of e.statementAllocations ?? []) {
      const s = bills.get(a.id)
      need(
        isPayment(e) &&
          Boolean(s) &&
          live(s!) &&
          s!.card === paidCard(e) &&
          s!.close <= e.day &&
          a.amount >= 0 &&
          a.amount <= e.amount,
        'Invalid linked bill payment.',
      )
      if (s!.close === e.day) {
        plus(sameDayPayments, a.id, cardDelta(e, s!.card))
        plus(sameDayGrossExtra, a.id, grossExtra(e, s!.card))
      }
    }
    if (e.statementAllocations && baseKind(e) === 'emi-payment' && paidCard(e)) {
      const amount = Math.abs(cardDelta(e, paidCard(e)!))
      if (e.statementAllocations.some((a) => a.amount > amount))
        upgraded.push({
          ...e,
          statementAllocations: e.statementAllocations.map((a) => ({ ...a, amount: Math.min(a.amount, amount) })),
        })
    }
    if (
      legacy &&
      !e.statementAllocations &&
      e.statement &&
      bills.get(e.statement)?.close === e.day &&
      ['card-payment', 'emi-payment'].includes(e.kind)
    ) {
      // The first archives kept a closing-day payment's bill in one field. Write down
      // that it counts, so that deleting it takes it off the bill again.
      const card = bills.get(e.statement)!.card,
        amount = cardDelta(e, card)
      plus(sameDayPayments, e.statement, amount)
      plus(sameDayGrossExtra, e.statement, grossExtra(e, card))
      if (!e.voided)
        upgraded.push({
          ...e,
          statementAllocations: [{ id: e.statement, amount: Math.min(amount, bills.get(e.statement)!.total) }],
        })
    }
    const month = e.day.slice(0, 7)
    if (isPayment(e)) {
      const card = paidCard(e),
        extra = card ? grossExtra(e, card) : 0
      if (card && extra) {
        const byCard = grossExtras.get(month) ?? {},
          days = (byCard[card] ??= {})
        days[e.day] = sum([days[e.day] ?? 0, extra])
        grossExtras.set(month, byCard)
      }
    }
    const roll = rolls.get(month) ?? addRollup(month)
    applyRollup(roll, e)
    rolls.set(month, roll)
    if (oldCorrection(e)) plus(oldCash, month, e.cashIn + e.cashOut)
    need(!entryHashes.has(e.id), 'Duplicate journal identity.')
    entryHashes.set(e.id, hash)
    sourceMeta.set(e.id, {
      kind: e.kind,
      day: e.day,
      issuerDay: e.issuerDay,
      amount: e.amount,
      category: e.category,
      linked: e.linked,
      person: e.person,
      allocations: e.allocations?.map((a) => a.obligation),
      card: e.cardPaymentTo,
      installment: e.installment,
      statement: e.statement,
      time: e.time,
      rewardUse: e.rewardUse,
      statementCredit: e.statementCredit,
      creditAccount: pos.length === 1 ? pos[0].account : undefined,
    })
  }
  for (const e of reversals) {
    const original = await source.entry(e.linked!)
    must(original && original.kind !== 'reversal' && original.day <= e.day, fail('Invalid compensating entry link.'))
    need(
      eq(refMap(e.legs), Object.fromEntries(original.legs.map((l) => [l.account, -l.delta]))) &&
        eq(e.rewardUse, original.rewardUse) &&
        e.spend === -original.spend &&
        e.income === -original.income &&
        e.refund === 0 - original.refund &&
        e.cashback === 0 - original.cashback &&
        e.amount === original.amount &&
        (!e.reversalKind || e.reversalKind === original.kind),
      'Compensating movement differs from its original.',
    )
    if (e.cashIn < 0 || e.cashOut < 0)
      need(e.day === original.day, 'Only an entry taken back on its own date removes its cash movement.')
    if (!['purchase', 'transfer', 'income', 'adjustment', 'valuation'].includes(original.kind))
      need(e.day === original.day, 'A linked entry was taken back on another date.')
    need(
      eq(e.nextCycle, e.day === original.day ? original.nextCycle : undefined) &&
        eq(normalizedCredit(e.statementCredit), normalizedCredit(original.statementCredit)) &&
        eq(
          e.statementAllocations?.map((a) => a.id),
          original.statementAllocations?.map((a) => a.id),
        ),
      'A cancelling posting and its original count towards different bills.',
    )
    need(
      eq(
        e.allocations,
        original.allocations?.map((a) => ({ obligation: a.obligation, amount: -a.amount })),
      ) &&
        eq(e.shares, original.shares) &&
        e.own === original.own,
      'A cancelling posting differs from the ownership of its original.',
    )
    need(!original.voided || original.voided.by === e.id, 'A cancelled entry points to another posting.')
    if (original.kind === 'refund') {
      const s = claim(original.linked)
      s.refund = sum([s.refund, -original.amount])
      s.ownRefund = sum([s.ownRefund, -original.own])
      for (const x of original.shares ?? []) plus(s.shareRefund, x.person, -x.amount)
    }
    if (original.kind === 'cashback' && original.linked) {
      const s = claim(original.linked)
      s.cashback = sum([s.cashback, -original.amount])
    }
    if (original.kind === 'lend' || original.kind === 'borrow') loanReversals.add('obligation:' + original.id)
    if (original.kind === 'adjustment' && original.legs.some((l) => accounts.get(l.account)?.kind === 'person'))
      loanReversals.add('adjustment:' + original.id)
    const marker = docs.get('reversed:' + original.id)
    need(marker?.type === 'reversed' && marker.by === e.id, 'Missing reversal audit marker.')
  }
  for (const [id, v] of voided) {
    const marker = docs.get('reversed:' + id)
    need(
      marker?.type === 'reversed' && marker.by === v.by && entryHashes.has(v.by),
      'A cancelled entry has no cancelling posting.',
    )
  }
  for (const [id, d] of deletions) {
    need(
      hidden.has(id) &&
        hidden.has(d.reversal) &&
        voided.get(id)?.how === 'deleted' &&
        voided.get(id)?.by === d.reversal,
      'A deleted entry has no matching postings.',
    )
    if (d.restored) need(entryHashes.has(d.restored), 'A restored entry is missing.')
  }
  need(hidden.size === deletions.size * 2, 'A hidden entry has no deletion record.')
  for (const s of claims.values()) {
    const q = s.q // An earlier version accepted a plan on a corrected purchase. The postings balance,
    // so that book still opens; new ones are refused.
    need(
      !q.reversed || (!q.refunded && !q.cashback && q.shares.every((s) => !s.settled)),
      'A reversal cannot erase a dependent purchase or settled share.',
    )
    need(
      Boolean(s.purchase) &&
        s.refund === q.refunded &&
        s.ownRefund === q.ownRefunded &&
        s.cashback === q.cashback &&
        Boolean(q.reversed) === s.reversed,
      'Claim totals differ from the source journal.',
    )
    for (const share of q.shares) {
      need(
        (s.shareRefund.get(share.person) ?? 0) === share.refunded &&
          (s.settled.get(share.person) ?? 0) === share.settled,
        'Claim refund or settlement history differs from ownership.',
      )
      const o = makeShare(q, share, s.purchase!.day, s.purchase!.label)
      expectedObligations.set(o.id, o)
    }
  }
  for (const o of expectedObligations.values()) {
    if (o.kind !== 'share') {
      const applied = allocated.get(o.id) ?? 0
      need(
        !applied || (Math.sign(applied) === Math.sign(o.original) && Math.abs(applied) <= Math.abs(o.original)),
        'A standalone obligation was overpaid or crossed into the opposite direction.',
      )
      o.remaining = loanReversals.has(o.id) ? 0 : sum([o.original, -applied])
    }
    const stored = obligations.get(o.id)
    if (legacy && !stored) migration.push(o)
    else
      need(
        Boolean(stored) &&
          stored!.person === o.person &&
          stored!.source === o.source &&
          stored!.kind === o.kind &&
          stored!.original === o.original &&
          stored!.remaining === o.remaining,
        'Separate obligation does not agree with its movements.',
      )
    ;(
      obligationsByPerson.get(o.person) ?? (obligationsByPerson.set(o.person, []), obligationsByPerson.get(o.person)!)
    ).push(o)
  }
  for (const a of accounts.values()) {
    need(a.balance === (totals.get(a.id) ?? 0), 'Account balance differs from the source journal.')
    if (a.kind !== 'person') continue
    const rows = obligationsByPerson.get(a.id) ?? []
    const gap = a.balance - sum(rows.map((o) => o.remaining)),
      legacyId = 'legacy:' + a.id
    const old = obligations.get(legacyId)
    if (gap || old) {
      need(legacy || old?.kind === 'legacy', 'Unallocated person balance in a current archive.')
      const o: Obligation = {
        type: 'obligation',
        id: legacyId,
        person: a.id,
        source: legacyId,
        day: '1900-01-01',
        label: 'Unallocated legacy balance; confirm the original obligation',
        kind: 'legacy',
        original: gap,
        remaining: gap,
      }
      if (old) {
        const applied = allocated.get(old.id) ?? 0
        need(
          (!applied ||
            (Math.sign(applied) === Math.sign(old.original) && Math.abs(applied) <= Math.abs(old.original))) &&
            old.remaining === gap &&
            old.person === a.id &&
            old.kind === 'legacy' &&
            old.source === legacyId &&
            old.remaining === old.original - applied,
          'Legacy opening allocation differs from the ledger.',
        )
      } else migration.push(o)
      rows.push(old ?? o)
      expectedObligations.set(o.id, old ?? o)
    }
    const recv = sum(rows.map((o) => Math.max(0, o.remaining))),
      pay = sum(rows.map((o) => Math.max(0, -o.remaining)))
    if (legacy && a.receivable === undefined) migration.push({ ...a, receivable: recv, payable: pay })
    else need(a.receivable === recv && a.payable === pay, 'Person gross totals differ from obligations.')
  }
  for (const o of obligations.values()) need(expectedObligations.has(o.id), 'An obligation has no source movement.')
  for (const p of plans.values()) {
    const postings = (planEvents.get(p.id) ?? []).filter((e) => !e.voided && !reversedOriginal.has(e.id))
    if (p.cardTerms) {
      const converts = postings.filter((e) => e.kind === 'emi-convert' || e.kind === 'emi-adopt')
      need(converts.length === (p.emiAccount ? 1 : 0), 'Duplicate or missing issuer conversion.')
      if (p.converted)
        need(
          converts[0]?.day === p.converted && Boolean(p.adopted) === (converts[0]?.kind === 'emi-adopt'),
          'The issuer opening date differs from its posting.',
        )
      if (p.emiAccount)
        need(accounts.get(p.emiAccount)!.balance === -principalLeft(p), 'Unbilled principal differs from its ledger.')
      const actual = p.installments.flatMap((i) => (i.actual ? [i.actual] : []))
      if (p.closeBill) actual.push(p.closeBill)
      const billsPosted = postings.filter((e) => e.kind === 'emi-bill' || e.kind === 'emi-close')
      const tax = postings.filter((e) => e.kind === 'emi-tax')
      const linked = p.installments.flatMap((i) =>
        i.actual?.laterTax ? [{ installment: i.id, t: i.actual.laterTax }] : [],
      )
      need(
        tax.length === linked.length &&
          linked.every(({ installment, t }) =>
            tax.some(
              (e) => e.id === t.entry && e.installment === installment && e.day === t.day && e.amount === t.amount,
            ),
          ),
        'A separate installment tax disagrees with its actual card posting.',
      )
      need(
        actual.length === billsPosted.length &&
          sum(actual.map(billTotal)) === sum(billsPosted.map((e) => e.amount)) &&
          sum(actual.map(financeCost)) === sum(billsPosted.map((e) => e.spend)),
        'Actual issuer charges differ from the schedule.',
      )
      if (
        !p.closed &&
        !p.cancelled &&
        sum(p.installments.filter((i) => !i.actual).map((i) => i.principal)) !== principalLeft(p)
      ) {
        need(legacy, 'Remaining schedule lost unbilled principal.')
        reconcileForecast(
          p,
          p.installments.find((i) => i.actual)?.actual?.day ?? p.cardTerms.booking,
          'migration:' + p.id,
        )
        migration.push(p)
      }
    } else
      need(
        sum(p.installments.map((i) => i.paidPrincipal + i.paidInterest + i.paidFee)) ===
          sum(postings.filter((e) => e.kind === 'emi-payment').map((e) => e.amount)),
        'Actual repayments differ from the schedule.',
      )
  }
  for (const [id, amount] of loanReserves) {
    const d = docs.get(id)
    need(
      d?.type === 'reserve' &&
        d.loanPlan &&
        d.amount === amount &&
        amount >= 0 &&
        d.lastLoanDay === loanReserveDates.get(id),
      'Loan contribution reserve differs from the ledger.',
    )
  }
  const restrictedCash = new Map<string, number>(),
    restrictedPrincipal = new Map<string, number>(),
    restrictedDebt = new Map<string, number>()
  for (const d of docs.values())
    if (d.type === 'reserve' && d.loanPlan) {
      const plan = plans.get(d.loanPlan)
      need(plan && !plan.cardTerms && acct(plan.debt).kind === 'loan', 'Loan reserve points to an incompatible plan.')
      plus(restrictedCash, d.account, d.amount)
      plus(restrictedPrincipal, d.loanPlan, d.amount)
      plus(restrictedDebt, plan!.debt, d.amount)
    }
  for (const [id, n] of restrictedCash)
    need(!n || n <= acct(id).balance, 'Earmarked loan cash exceeds the receiving account balance.')
  for (const [id, n] of restrictedPrincipal)
    need(n <= principalLeft(plans.get(id)!), 'Earmarked contributions exceed remaining plan principal.')
  for (const [id, n] of restrictedDebt)
    need(n <= Math.max(0, -acct(id).balance), 'Earmarked contributions exceed the recorded outstanding loan.')
  for (const d of docs.values()) {
    if (d.type === 'reserve' && d.loanPlan) need(loanReserves.has(d.id), 'Loan contribution reserve has no source.')
    if (d.type === 'receipt-link')
      need(
        entryHashes.has(d.entry) &&
          ((d.removed && receipts.get(d.receipt) === undefined) || (!d.removed && receipts.get(d.receipt) === d.entry)),
        'Receipt link history differs from the current posting.',
      )
    if (d.type === 'correction')
      need(
        entryHashes.has(d.original) &&
          entryHashes.has(d.reversal) &&
          (!d.replacement || entryHashes.has(d.replacement)),
        'Incomplete correction history.',
      )
    if (d.type === 'amendment' || d.type === 'reconciliation')
      if (d.entry) need(entryHashes.has(d.entry), 'Audit history references a missing posting.')
    if (d.type === 'statement' && d.roundingEntry) {
      const rounding = await source.entry(d.roundingEntry)
      need(
        rounding?.kind === 'statement-rounding' &&
          rounding.linked === d.id &&
          !rounding.roundingUndo &&
          rounding.day === d.close &&
          rounding.legs.some((l) => l.account === d.card),
        'Issuer rounding ledger entry is missing or points to another charge.',
      )
    }
    if (d.type === 'reconciliation') {
      if (d.entry) {
        const e = await source.entry(d.entry)
        need(
          e?.kind === (d.mode === 'valuation' ? 'valuation' : 'adjustment') &&
            e.day === d.day &&
            e.legs.find((l) => l.account === d.account)?.delta === d.change,
          'Reconciliation or valuation does not agree with its actual movement.',
        )
      } else need(d.change === 0, 'A balance check with a difference is missing its movement.')
    }
    if (d.type === 'statement')
      for (const x of d.released ?? []) {
        need(
          live(d) && entryHashes.has(x.entry) && (x.allocation === undefined || Number.isSafeInteger(x.allocation)),
          'A bill refers to a payment or credit that is not in the journal.',
        )
        if (x.statementCredit) statementCreditCheck(x.statementCredit)
      }
    if (d.type === 'bill-link') need(entryHashes.has(d.entry) && sortedDay(d.day), 'A bill link has no entry.')
    if (d.type === 'statement' && live(d)) {
      const after = sum(
        [...rolls.values()].flatMap((r) =>
          Object.entries(r.cardPayments?.[d.card] ?? {})
            .filter(([day]) => day > d.close)
            .map(([, v]) => v),
        ),
      )
      const credit = d.creditApplied ?? 0,
        sameDay = sameDayPayments.get(d.id) ?? 0,
        expected = statementPaid(d.total, credit, after, sameDay)
      need(
        credit === (creditAmounts.get(d.id) ?? 0) &&
          (d.minimumCreditApplied ?? 0) === (creditMinimums.get(d.id) ?? 0) &&
          (d.sameDayCredit ?? 0) === (sameDayCredits.get(d.id) ?? 0),
        'Statement credits disagree with their actual issuer postings.',
      )
      const oldSameDay = sum([sameDay, sameDayGrossExtra.get(d.id) ?? 0])
      const oldAfter = sum([
        after,
        ...[...grossExtras.values()].flatMap((r) =>
          Object.entries(r[d.card] ?? {})
            .filter(([day]) => day > d.close)
            .map(([, v]) => v),
        ),
      ])
      const oldExpected = statementPaid(d.total, credit, oldAfter, oldSameDay)
      const sameDayChanged = (d.sameDayPayment ?? 0) !== sameDay
      // Do not accept arbitrary changed figures: an overstated repayment must
      // agree with the old gross-funding calculation, not merely be plausible.
      need(
        !sameDayChanged || legacy || (d.sameDayPayment ?? 0) === oldSameDay,
        'Statement repayments disagree with the source journal.',
      )
      need(
        (legacy && sameDayChanged) || (d.deferred ?? 0) === (deferred.get(d.id) ?? 0),
        'Statement repayments disagree with the source journal.',
      )
      if (d.paid !== expected)
        need(
          legacy || d.paid === oldExpected || (d.paid < expected && d.paid >= statementPaid(d.total, credit, after, 0)),
          'Statement repayments disagree with the source journal.',
        )
      if (sameDayChanged || d.paid !== expected) {
        const balance = sum(
          [...rolls.values()].flatMap((r) =>
            Object.entries(r.accounts[d.card] ?? {})
              .filter(([day]) => day <= d.close)
              .map(([, v]) => v),
          ),
        )
        const related = sameDayChanged
          ? [...plans.values()].filter((p) => p.debt === d.card).flatMap((p) => planEvents.get(p.id) ?? [])
          : []
        migration.push({
          ...d,
          paid: expected,
          sameDayPayment: sameDay || undefined,
          ...(sameDayChanged
            ? {
                ledger: issuerClosingLedger(balance, { ...d, sameDayPayment: sameDay }, d, related, bills),
              }
            : {}),
        })
      }
    }
  }
  // Source monthly summaries are checked, then replaced by independent projection.
  for await (const { value: old } of source.scan<Rollup>('months')) {
    const got = rolls.get(old.month)
    seenMonths.add(old.month)
    need(Boolean(got), 'Monthly rollup has no source journal.')
    const comparable = legacy ? { ...got, cardPayments: old.cardPayments } : got
    const inflated = oldCash.get(old.month)
    const matches = (candidate: Rollup | undefined) =>
      eq(old, candidate) ||
      (inflated &&
        eq(old, { ...candidate, cashIn: sum([got!.cashIn, inflated]), cashOut: sum([got!.cashOut, inflated]) }))
    let valid = matches(comparable as Rollup | undefined)
    const extra = grossExtras.get(old.month)
    if (!valid && !legacy && extra) {
      const oldPayments = structuredClone(got!.cardPayments ?? {})
      for (const [card, days] of Object.entries(extra))
        for (const [day, n] of Object.entries(days)) {
          const target = (oldPayments[card] ??= {})
          target[day] = sum([target[day] ?? 0, n])
        }
      valid = matches({ ...got!, cardPayments: oldPayments })
    }
    need(valid, 'Monthly summary differs from the independently rebuilt journal.')
  }
  need(seenMonths.size === rolls.size, 'A journal month has no stored summary.')
  need(eq([...rolls.keys()].sort(), [...cat.months].sort()), 'Catalog months do not agree with the journal.')
  const seenReceipts = new Set<Id>(),
    activeReceiptLinks = new Map(receiptLinks.filter((l) => !l.removed).map((l) => [l.receipt, l]))
  for await (const { value } of source.scan<Uint8Array<ArrayBuffer>>('receipts')) {
    check()
    const att = receiptRecord(value)
    need(receipts.has(att.id) && !seenReceipts.has(att.id), 'Unlinked or duplicated receipt.')
    seenReceipts.add(att.id)
    receiptHashes.set(att.id, await digest(value))
    const link = activeReceiptLinks.get(att.id)
    need(
      (legacy && !link) || (link && link.name === att.name && link.mime === att.mime && link.size === att.bytes.length),
      'Receipt metadata differs from the authenticated attachment.',
    )
  }
  need(seenReceipts.size === receipts.size, 'A linked receipt is missing.')
  let maxRevision = 0
  const statementRecordings = new Map<
    Id,
    {
      operation: Id
      revision: number
      statement: Extract<Command, { type: 'statement' }>['statement']
    }
  >()
  const billCloseKeys = new Set([...bills.values()].map((bill) => bill.card + '|' + bill.close))
  const firstClosingPayment = new Map<string, number>()
  // A receipt follows an entry that was deleted and then restored.
  const owns = (now: Id, then: Id) => {
    for (let id: Id | undefined = then, i = 0; id && i <= deletions.size; id = deletions.get(id)?.restored, i++)
      if (id === now) return true
    return false
  }
  // A credit keeps the bill it was recorded with, unless it was linked again later
  // or that bill was corrected.
  const sameCredit = (id: Id, first: Entry['statementCredit'], now: Entry['statementCredit']) => {
    if (!eq(normalizedCredit(first), normalizedCredit(now)))
      laterChecks.push(() =>
        need(
          linkedLater.has(id) || (Boolean(first) && !now && (billEdits.get(first!.id) ?? 0) > 1),
          'An issuer credit counts towards a bill without a confirmation.',
        ),
      )
  }
  const fingerprintChecks: Promise<boolean>[] = []
  const flushFingerprints = async () => {
    need(
      (await Promise.all(fingerprintChecks.splice(0))).every(Boolean),
      'Operation fingerprint differs from the canonical command.',
    )
  }
  for await (const { hash, value: op } of source.scan<Operation>('operations')) {
    check()
    need(hashLike(op.fingerprint) && !operations.has(hash), 'Invalid retry history.')
    operations.add(hash)
    if (op.command) {
      const c: Command = op.command
      key(c.id)
      validDay(c.day)
      label(c.label)
      need(
        op.id === c.id &&
          typeof op.revision === 'number' &&
          Number.isSafeInteger(op.revision) &&
          op.revision > 0 &&
          c.day <= today() &&
          [...eventKinds, ...metaKinds].includes(c.type as EventKind),
        'Invalid operation identity or kind.',
      )
      maxRevision = Math.max(maxRevision, op.revision!)
      if (c.type === 'statement' && (statementRecordings.get(c.statement.id)?.revision ?? 0) < op.revision!)
        statementRecordings.set(c.statement.id, { operation: c.id, revision: op.revision!, statement: c.statement })
      replayOperations.push(op)
      if (
        c.type === 'statement-session' ||
        c.type === 'statement-payment-allocation' ||
        c.type === 'emi-adopt' ||
        c.type === 'emi-tax' ||
        c.type === 'statement-preferences' ||
        c.type === 'card-closing-preference'
      )
        sessionArchive = true
      fingerprintChecks.push(
        digest(encoding.encode(canonical({ cmd: c, attachment: op.attachmentHash }))).then((h) => h === op.fingerprint),
      )
      if (fingerprintChecks.length >= 256) await flushFingerprints()
      const actual = sourceMeta.get(c.id)
      if (c.type === 'reversal' && actual?.kind === 'reversal') {
        const original = sourceMeta.get(c.entry)
        if (original && statementEmiUndoKinds.includes(original.kind))
          need(op.parent && c.statementUndo, 'A dependent issuer reversal has no owning statement confirmation.')
      }
      if (actual && reviewAudit.hasReviews) actual.revision = op.revision
      if (actual && (actual.kind === 'card-payment' || actual.kind === 'emi-payment')) {
        const closeKey = (actual.card ?? actual.creditAccount) + '|' + actual.day
        if (billCloseKeys.has(closeKey)) {
          actual.revision = op.revision
          firstClosingPayment.set(closeKey, Math.min(firstClosingPayment.get(closeKey) ?? Infinity, op.revision!))
        }
      }
      if (actual?.kind === 'statement-rounding') {
        const rounding = roundings.get(c.id)
        need(
          rounding &&
            ((c.type === 'statement' && c.statement.id === rounding.statement) ||
              (c.type === 'statement-withdraw' && c.statement === rounding.statement)),
          'Issuer rounding differs from its statement operation.',
        )
        rounding!.revision = op.revision
      }
      reviewAudit.see(c, op.revision!, op.parent, op.attachmentHash)
      if (c.type === 'statement-import') {
        validateStatementImportCommand(c)
        const d = docs.get(c.staged.id)
        need(
          !actual &&
            !op.parent &&
            !c.receipt &&
            !op.attachmentHash &&
            c.day === c.staged.stagedOn &&
            !auditedImports.has(c.staged.id) &&
            d?.type === 'statement-import' &&
            eq({ ...d, discarded: undefined }, c.staged),
          'Statement evidence differs from its review operation.',
        )
        auditedImports.add(c.staged.id)
      }
      if (c.type === 'statement-import-reactivate') {
        const old = docs.get(c.previous)
        must(old?.type === 'statement-import', fail('A reactivated statement has no prior placement.'))
        const expected = reactivateStatementImport(old, c),
          d = docs.get(expected.id)
        need(
          !actual &&
            !op.parent &&
            !op.attachmentHash &&
            old.discarded?.reusedBy === expected.id &&
            !auditedImports.has(expected.id) &&
            d?.type === 'statement-import' &&
            eq({ ...d, discarded: undefined }, expected),
          'Reactivated statement evidence differs from the discarded placement or its audit operation.',
        )
        auditedImports.add(expected.id)
      }
      if (c.type === 'statement-import-discard') {
        validateStatementImportDiscardCommand(c)
        need(!actual && !op.parent && !op.attachmentHash, 'A discard operation cannot contain a posting or attachment.')
      }
      need(c.time === undefined || isTime(c.time), 'Invalid command local time.')
      need(c.timeFilled === undefined || (c.timeFilled === true && isTime(c.time)), 'Invalid filled command time.')
      if (c.manual && actual) need(isTime(c.time), 'Manual actual posting has no valid local time.')
      if (actual) {
        originalTimes.set(c.id, c.time)
        if (actual.rewardUse)
          need(
            rewardRows.get('reward:' + c.id)?.note === c.label.trim(),
            'Reward posting label differs from its original command.',
          )
      }
      if (c.type === 'amend') {
        const audit = docs.get(c.id)
        must(
          audit?.type === 'amendment' && audit.entry === c.entry && audit.day === c.day,
          fail('Time amendment does not match its audit record.'),
        )
        need(
          audit.previous.time === undefined || isTime(audit.previous.time),
          'Invalid prior local time in amendment audit.',
        )
        const history = timeHistory.get(c.entry) ?? []
        history.push({ revision: op.revision!, time: c.time, previous: audit.previous.time })
        timeHistory.set(c.entry, history)
      }
      if (c.type === 'link-cashback') {
        const a = linkAudits.get(c.credit),
          event = sourceMeta.get(c.credit)
        need(
          a &&
            a.id === c.id &&
            a.purchase === c.purchase &&
            a.day === c.day &&
            event?.kind === 'cashback' &&
            event.linked === c.purchase &&
            event.day <= c.day &&
            claims.get(c.purchase)?.purchase &&
            claims.get(c.purchase)!.purchase!.day <= event.day,
          'Cashback association differs from its audit command.',
        )
        linkedCreditOps.add(c.credit)
      }
      if (c.type === 'loan-revise') {
        const audit = docs.get(c.id)
        need(
          audit?.type === 'schedule-revision' &&
            audit.plan === c.plan &&
            audit.day === c.day &&
            c.terms.effective === c.day,
          'Loan forecast revision lacks its audit trail.',
        )
      }
      if (c.type === 'loan-contribution')
        need(
          actual?.linked === c.plan && actual.creditAccount === c.account && actual.amount === c.amount,
          'Loan contribution differs from its command.',
        )
      if (c.type === 'emi-payment' && c.loanActual) {
        const event = await source.entry(c.id),
          row = plans.get(c.plan)?.installments.find((i) => i.id === c.installment),
          x = c.loanActual,
          audit = docs.get('loan-revision:' + c.id)
        need(
          event &&
            row &&
            row.paidPrincipal === x.principal &&
            row.paidInterest === x.interest &&
            row.paidFee === x.fee &&
            event.spend === x.interest + x.fee &&
            event.amount === x.principal + x.interest + x.fee &&
            (event.loanReserve?.amount ?? 0) === x.reserve &&
            audit?.type === 'schedule-revision' &&
            audit.plan === c.plan &&
            audit.day === c.day,
          'Actual loan payment differs from the ledger or revision history.',
        )
      }
      if (c.type === 'reward-program') {
        const program = c.program,
          prev = latestPrograms.get(program.id),
          history = programHistory.get(program.card) ?? []
        history.push({ revision: op.revision!, record: program })
        programHistory.set(program.card, history)
        if (!prev || prev.revision < op.revision!)
          latestPrograms.set(program.id, { revision: op.revision!, record: program })
      }
      if (c.type === 'cashback-expectation') {
        const id = 'cashback-expectation:' + c.purchase,
          prev = latestExpectations.get(id)
        if (!prev || prev.revision < op.revision!)
          latestExpectations.set(id, {
            revision: op.revision!,
            record: {
              type: 'cashback-expectation',
              id,
              purchase: c.purchase,
              day: c.day,
              rateBps: c.rateBps,
              amount: c.amount,
            },
          })
      }
      if (c.type === 'reward') {
        const row = rewardRows.get(c.id)
        need(
          row &&
            row.card === c.card &&
            row.date === c.day &&
            row.points === c.points &&
            row.note === c.label.trim() &&
            row.kind === c.kind,
          'Manual rewards differ from the command history.',
        )
        checkedRewards.add(c.id)
      }
      if (
        [
          'purchase',
          'income',
          'transfer',
          'refund',
          'cashback',
          'lend',
          'borrow',
          'settle-in',
          'settle-out',
          'card-payment',
          'loan-draw',
          'loan-contribution',
          'emi-payment',
          'emi-convert',
          'emi-bill',
          'emi-offset',
          'emi-close',
          'emi-adopt',
          'emi-tax',
          'reversal',
          'reward-credit',
        ].includes(c.type)
      )
        need(actual, 'An actual posting command has no source journal entry.')
      if (c.type === 'account' && c.opening !== 0)
        need(actual, 'An opening balance command has no source journal entry.')
      const expectedKind =
        c.type === 'account'
          ? 'opening'
          : c.type === 'reconcile'
            ? 'adjustment'
            : c.type === 'statement' || c.type === 'statement-withdraw'
              ? 'statement-rounding'
              : c.type
      if (actual) {
        need(
          actual.kind === expectedKind &&
            (c.type === 'statement' ||
              c.type === 'statement-withdraw' ||
              actual.day === c.day ||
              (c.type === 'emi-bill' &&
                !c.issuerImport &&
                actual.issuerDay === c.day &&
                actual.day === addDays(c.day, -1))),
          'Operation kind or effective date differs from the journal.',
        )
        if (c.type === 'purchase') {
          need(
            actual.amount === sum(c.funding.map((f) => f.amount)) && actual.category === c.category,
            'Purchase operation differs from the journal.',
          )
          const u = actual.rewardUse
          need(
            c.redemption
              ? u &&
                  u.card === c.redemption.card &&
                  u.points === c.redemption.points &&
                  c.checkout === actual.amount + u.value &&
                  u.minimumPoints === undefined
              : !u,
            'Purchase points redemption differs from the operation.',
          )
          if (u) redemptionHistory.push({ id: c.id, revision: op.revision!, use: u, kind: 'checkout' })
        }
        if (c.type === 'reward-credit') {
          need(
            actual.creditAccount === c.card &&
              actual.amount === c.amount &&
              actual.rewardUse?.card === c.card &&
              actual.rewardUse?.points === c.points,
            'Issuer points credit differs from the command.',
          )
          sameCredit(c.id, c.statementCredit, actual.statementCredit)
          redemptionHistory.push({ id: c.id, revision: op.revision!, use: actual.rewardUse!, kind: 'statement-credit' })
        }
        if (c.type === 'cashback') {
          need(actual.creditAccount === c.account, 'Issuer cashback differs from its confirmed credit.')
          sameCredit(c.id, c.statementCredit, actual.statementCredit)
          if (c.purchase)
            need(
              c.purchase === actual.linked && !linkAudits.has(c.id),
              'Original cashback association differs from the command.',
            )
          else if (actual.linked)
            need(linkAudits.get(c.id)?.purchase === actual.linked, 'Later cashback association has no audit command.')
        }
        if (
          c.type === 'income' ||
          c.type === 'transfer' ||
          c.type === 'refund' ||
          c.type === 'cashback' ||
          c.type === 'lend' ||
          c.type === 'borrow' ||
          c.type === 'settle-in' ||
          c.type === 'settle-out'
        )
          need(c.amount === actual.amount, 'Operation amount differs from the journal.')
        if (c.type === 'refund') sameCredit(c.id, c.statementCredit, actual.statementCredit)
        if (c.type === 'settle-in' || c.type === 'settle-out') {
          const ref = c.purchase ? shareId(c.purchase, c.person) : c.obligation
          need(
            c.person === actual.person &&
              (!ref || (actual.allocations?.length === 1 && actual.allocations[0] === ref)) &&
              (!c.purchase || !c.obligation || c.obligation === ref),
            'Settlement command differs from the actual claim allocation.',
          )
        }
        if (c.type === 'card-payment')
          need(
            c.card === actual.card && sum(c.funding.map((f) => f.amount)) === actual.amount,
            'Card payment command differs from its posting.',
          )
        if (c.type === 'card-payment' && c.statement && actual.statement !== c.statement)
          laterChecks.push(() =>
            need(
              linkedLater.has(c.id) || (billEdits.get(c.statement!) ?? 0) > 1,
              'Card payment command differs from its posting.',
            ),
          )
        if (c.type === 'emi-payment')
          need(
            c.plan === actual.linked &&
              c.installment === actual.installment &&
              sum(c.funding.map((f) => f.amount)) === actual.amount,
            'Repayment command differs from its actual schedule row.',
          )
        if (c.type === 'emi-bill')
          need(
            c.plan === actual.linked && c.installment === actual.installment && billTotal(c.actual) === actual.amount,
            'Issuer billing command differs from its actual plan row.',
          )
        if (c.type === 'emi-adopt')
          need(
            op.parent && actual.linked === c.plan.id && actual.amount === c.plan.cardTerms?.booked,
            'Opening EMI command differs from its audited liability.',
          )
        if (c.type === 'emi-tax')
          need(
            op.parent &&
              c.issuerImport &&
              c.plan === actual.linked &&
              c.installment === actual.installment &&
              c.amount === actual.amount,
            'Issuer interest tax differs from its audited debit.',
          )
      }
      if (c.type === 'receipt-remove') {
        const d = docs.get('receipt-link:' + c.attachment)
        need(
          d?.type === 'receipt-link' && owns(d.entry, c.entry) && d.removed === c.day,
          'Receipt removal audit differs from operation history.',
        )
      }
      if (c.type === 'receipt-add') {
        const d = docs.get('receipt-link:' + c.attachment)
        need(
          d?.type === 'receipt-link' && owns(d.entry, c.entry) && d.added === c.day,
          'Receipt attachment audit differs from operation history.',
        )
      }
      commandTypes.set(c.id, c.type)
      if (c.type === 'purchase') originalCycles.set(c.id, c.nextCycle?.length ? c.nextCycle : undefined)
      if (c.type === 'statement' || c.type === 'statement-withdraw') {
        const id = c.type === 'statement' ? c.statement.id : c.statement
        billEdits.set(id, (billEdits.get(id) ?? 0) + 1)
        if (c.type === 'statement')
          (closes.get(id) ?? (closes.set(id, new Set()), closes.get(id)!)).add(c.statement.close)
      }
      if (c.type === 'statement-payment-allocation') {
        const audit = docs.get(c.id)
        need(
          op.parent &&
            audit?.type === 'bill-link' &&
            audit.after &&
            audit.entry === c.entry &&
            audit.day === c.day &&
            !actual,
          'A settlement allocation has no exact prior-state audit.',
        )
        linkedLater.add(c.entry)
      }
      if (c.type === 'bill-link') {
        const audit = docs.get(c.id)
        need(
          audit?.type === 'bill-link' && audit.entry === c.entry && audit.day === c.day,
          'A bill link has no audit record.',
        )
        billLinked.push({ revision: op.revision!, command: c })
      }
      commandHistory.add(c.id)
      if (
        c.type === 'batch' ||
        c.type === 'correct' ||
        c.type === 'delete' ||
        c.type === 'restore' ||
        c.type === 'statement-review'
      )
        parentCommands.set(c.id, c)
      if (op.parent) commandParents.push({ child: c.id, parent: op.parent, command: c, revision: op.revision! })
      if (c.receipt && receiptHashes.has(c.receipt))
        need(receiptHashes.get(c.receipt) === op.attachmentHash, 'Attached bytes differ from operation history.')
    } else need(legacy, 'A current operation is missing its canonical command.')
  }
  await flushFingerprints()
  let replayClosingPayments = false
  for (const b of bills.values()) {
    const recording = statementRecordings.get(b.id)
    must(
      recording && b.recordedBy === recording.operation,
      fail('A bill recording identity differs from its canonical statement operation.'),
    )
    need(
      b.card === recording.statement.card &&
        b.close === recording.statement.close &&
        b.total === recording.statement.total,
      'A bill’s printed total or recorded cycle differs from its canonical statement operation.',
    )
    for (const payment of b.closingPayments) {
      const e = sourceMeta.get(payment.entry)
      need(
        e &&
          (e.kind === 'card-payment' || e.kind === 'emi-payment') &&
          (e.card ?? e.creditAccount) === b.card &&
          e.day === b.close &&
          e.revision !== undefined &&
          e.revision <= recording.revision,
        'Saved closing-payment membership must refer to a payment present at recording.',
      )
    }
    // An empty or changed saved list cannot opt out of verification. Most
    // manual-only books have no payment on any recorded bill's closing day.
    if ((firstClosingPayment.get(b.card + '|' + b.close) ?? Infinity) <= recording.revision)
      replayClosingPayments = true
  }
  billLinked.sort((a, b) => a.revision - b.revision)
  for (const { command: c } of billLinked) {
    linkedLater.add(c.entry)
    if (c.nextCycle !== undefined) originalCycles.set(c.entry, c.nextCycle.length ? c.nextCycle : undefined)
  }
  for (const check of laterChecks) check()
  for (const [id, cycle] of nextCycles)
    if (cycle || originalCycles.get(id))
      need(
        eq([...(cycle ?? [])].sort(), [...(originalCycles.get(id) ?? [])].sort()),
        'A charge moved to the next bill without a confirmation.',
      )
  const roundingNet = new Map<string, number>()
  for (const x of [...roundings.values()].sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0))) {
    need(
      bills.get(x.statement)?.close === x.day || closes.get(x.statement)?.has(x.day),
      'Issuer rounding is dated away from its statement.',
    )
    const key = canonical([x.statement, x.day]),
      previous = roundingNet.get(key) ?? 0,
      next = sum([previous, x.delta])
    if (x.adjusted)
      need(
        x.revision && previous !== 0 && next !== 0 && Math.abs(next) <= 100,
        'Issuer rounding revision did not replace an earlier adjustment with a valid net amount.',
      )
    if (x.undo && (!legacy || x.revision))
      need(next === 0, 'Issuer rounding cancellation did not remove the previous net amount.')
    roundingNet.set(key, next)
  }
  // Old, over-rounded books remain restorable so the user can correct them;
  // never let a declared adjustment differ from the actual source postings.
  for (const d of bills.values()) {
    const expected = roundingNet.get(canonical([d.id, d.close])) ?? 0
    if (!legacy) need(expected === (d.roundingDelta ?? 0), 'Issuer rounding does not agree with its audit postings.')
  }
  for (const [id, a] of linkAudits) {
    need(
      linkedCreditOps.has(id) && sourceMeta.get(id)?.linked === a.purchase,
      'Cashback association is missing its operation.',
    )
  }
  for (const d of docs.values()) {
    if (d.type === 'statement-import')
      need(auditedImports.has(d.id), 'Statement evidence is missing its review operation.')
    if (d.type === 'reward-program')
      need(eq(latestPrograms.get(d.id)?.record, d), 'Reward program differs from its latest settings command.')
    if (d.type === 'cashback-expectation')
      need(
        eq(latestExpectations.get(d.id)?.record, d) &&
          claims.get(d.purchase)?.purchase &&
          d.day >= claims.get(d.purchase)!.purchase!.day &&
          (!claims.get(d.purchase)!.q.reversed || (d.rateBps === undefined && d.amount === undefined)),
        'Anticipated cashback differs from its latest command or active purchase.',
      )
  }
  for (const id of latestPrograms.keys())
    need(docs.get(id)?.type === 'reward-program', 'Missing reward program settings record.')
  for (const id of latestExpectations.keys())
    need(docs.get(id)?.type === 'cashback-expectation', 'Missing anticipated cashback record.')
  for (const history of programHistory.values()) history.sort((a, b) => a.revision - b.revision)
  // A restored purchase keeps the rate its points were first spent at.
  const cameBack = new Map(
    commandParents.flatMap((x) => {
      const p = parentCommands.get(x.parent)
      return p?.type === 'restore' && x.child === p.id + ':restored' ? [[x.child, p.entry] as [Id, Id]] : []
    }),
  )
  for (const redemption of redemptionHistory) {
    const first = cameBack.get(redemption.id)
    if (first) {
      need(
        eq(redemption.use, sourceMeta.get(first)?.rewardUse),
        'A restored purchase spent its points at another rate.',
      )
      continue
    }
    const history = programHistory.get(redemption.use.card) ?? []
    let lo = 0,
      hi = history.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (history[mid].revision < redemption.revision) lo = mid + 1
      else hi = mid
    }
    const p = history[lo - 1]?.record,
      r = redemption.kind === 'checkout' ? p?.checkout : p?.statement
    need(
      r &&
        r.points === redemption.use.rate.points &&
        r.value === redemption.use.rate.value &&
        (redemption.kind === 'checkout' || p?.statement?.minimumPoints === redemption.use.minimumPoints),
      'Historic redemption rate or threshold differs from the active reward program.',
    )
  }
  const rewardHistory = new Map<Id, Map<string, { points: number; debit: boolean }>>()
  for (const d of rewardRows.values()) {
    need(
      checkedRewards.has(d.id) || (legacy && d.kind === undefined),
      'Points movement is missing its source operation.',
    )
    const byDay = rewardHistory.get(d.card) ?? new Map<string, { points: number; debit: boolean }>(),
      row = byDay.get(d.date) ?? { points: 0, debit: false }
    row.points = sum([row.points, d.points])
    row.debit ||= d.kind !== undefined && d.points < 0
    byDay.set(d.date, row)
    rewardHistory.set(d.card, byDay)
  }
  for (const days of rewardHistory.values()) {
    let balance = 0,
      checked = false
    for (const [, row] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
      balance = sum([balance, row.points])
      checked ||= row.debit
      need(!checked || balance >= 0, 'Points history overdraws its reward balance.')
    }
  }
  for (const [id, e] of sourceMeta) {
    if (legacy && !originalTimes.has(id) && !timeHistory.has(id)) continue
    let time = originalTimes.get(id)
    const history = timeHistory.get(id) ?? []
    for (const amendment of history.sort((a, b) => a.revision - b.revision)) {
      need(amendment.previous === time, 'Prior transaction time differs from its amendment history.')
      if (amendment.time !== undefined) time = amendment.time
    }
    need(e.time === time, 'Transaction time differs from the command and amendment history.')
  }
  const ids = [...entryHashes.keys()]
  for (let i = 0; i < ids.length; i += 512) {
    check()
    const hashes = await Promise.all(ids.slice(i, i + 512).map((id) => source.operationHash(id)))
    for (const h of hashes) need(operations.has(h), 'A journal posting is missing its operation history.')
  }
  const childrenByParent = new Map<Id, Set<Id>>()
  for (const p of commandParents) {
    if (sessionArchive) continue // exact ancestry is checked by the production planner below
    const parent = parentCommands.get(p.parent)
    must(parent && commandHistory.has(p.parent), fail('A batch or correction child is missing its parent operation.'))
    if (parent.type === 'statement-review') {
      reviewAudit.addChild(p.parent, p.command, p.revision)
      continue
    }
    const children = childrenByParent.get(p.parent) ?? new Set<Id>()
    need(!children.has(p.child), 'Duplicated child operation.')
    children.add(p.child)
    childrenByParent.set(p.parent, children)
    if (parent.type === 'batch')
      need(
        (parent.expectedRevision === undefined || parent.expectedRevision + 1 === p.revision) &&
          parent.postings.some((c) => c.id === p.child && eq(c, p.command)),
        'Batch child differs from its canonical parent.',
      )
    else if (p.child === parent.id + ':reversal') {
      const c = p.command,
        original = sourceMeta.get(parent.entry)
      need(
        parent.type !== 'restore' &&
          c.type === 'reversal' &&
          c.entry === parent.entry &&
          c.day === original?.day &&
          (parent.type === 'correct'
            ? c.note === correctionReason(parent) && c.how !== 'deleted'
            : c.how === 'deleted'),
        'Compensating child differs from the correction command.',
      )
    } else if (parent.type === 'restore') {
      const before = sourceMeta.get(parent.entry),
        after = sourceMeta.get(p.child)
      need(
        p.child === parent.id + ':restored' &&
          before &&
          after &&
          before.kind === after.kind &&
          before.day === after.day &&
          before.amount === after.amount,
        'A restored entry differs from the one that was deleted.',
      )
    } else
      need(
        parent.type === 'correct' &&
          p.child === parent.id + ':corrected' &&
          parent.replacement &&
          eq(parent.replacement, p.command),
        'Corrected child differs from its parent command.',
      )
  }
  for (const p of parentCommands.values()) {
    if (p.type === 'statement-review' || sessionArchive) continue
    const expected =
      p.type === 'batch'
        ? p.postings.map((c) => c.id)
        : p.type === 'delete'
          ? [p.id + ':reversal']
          : p.type === 'restore'
            ? [p.id + ':restored']
            : [p.id + ':reversal', ...(p.type === 'correct' && p.replacement ? [p.id + ':corrected'] : [])]
    const actual = childrenByParent.get(p.id)
    need(
      actual?.size === expected.length && expected.every((id) => actual.has(id)),
      'A batch or correction is missing one or more atomic children.',
    )
    if (p.type === 'delete') {
      const d = deletions.get(p.entry)
      need(d && d.reversal === expected[0] && d.day === p.day, 'Deletion record differs from its command.')
    }
    if (p.type === 'restore') {
      const d = deletions.get(p.entry)
      need(
        d && d.restored === expected[0] && p.day <= restorableUntil(d.day),
        'Restored entry differs from its command.',
      )
    }
    if (p.type === 'correct') {
      const d = docs.get(p.id)
      need(
        d?.type === 'correction' &&
          d.original === p.entry &&
          d.reason === correctionReason(p) &&
          d.reversal === expected[0] &&
          d.replacement === expected[1],
        'Correction audit record differs from its parent command.',
      )
    }
  }
  if (!sessionArchive) await reviewAudit.validate((id) => sourceMeta.get(id)?.revision, check)
  if (sessionArchive || replayClosingPayments)
    await verifyStatementSessions(
      replayOperations,
      (id) => docs.get(id) ?? claims.get(id)?.q,
      (id) => source.entry(id),
      check,
    )
  // Earlier editions could withdraw a bill without clearing explicitly moved
  // issuer charges dated before its start. The matching plan and journal
  // pointers have already been validated above. Repair only this known stale
  // projection after validating the complete original operation/source audit.
  for (const p of plans.values()) {
    check()
    let changed = false
    for (const e of planEvents.get(p.id) ?? []) {
      if ((e.kind !== 'emi-bill' && e.kind !== 'emi-close') || !e.statement) continue
      const bill = bills.get(e.statement)
      if (!bill?.withdrawn || bill.card !== p.debt || e.day >= bill.start || !e.nextCycle?.includes(p.debt)) continue
      const actual = e.kind === 'emi-close' ? p.closeBill : p.installments.find((i) => i.id === e.installment)?.actual
      if (actual?.statement !== bill.id) continue
      delete actual.statement
      const current = { ...e }
      delete current.statement
      upgraded.push(current)
      changed = true
    }
    if (changed && !migration.some((d) => d.id === p.id)) migration.push(p)
  }
  return { documents: migration, entries: upgraded, months: [...rolls.values()], maxRevision }
}
