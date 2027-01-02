import { addDays, integer, key, label, money, principalLeft, sum, validDay, validMonth } from '../../domain/core/math'
import { everyKind, holdingKinds, liquidKinds } from '../../domain/core/model'
import { validateStatementImport } from '../../domain/statements/statement-import'
import { live } from '../../domain/statements/statements'
import { cancelsAfterPayment, loanReserveId, loanForecast, planPaid } from '../../domain/planning/loans'
import { taxOn, validateTerms } from '../../domain/cards/card-emi'
import { need, sortedDay } from './integrity-book'
import { rateCheck, rewardValueCheck } from './integrity-rewards'
import type { Claim, Document, Plan, Statement, Id, Rewards } from '../../domain/core/model'
import type { Book } from './integrity-book'

const homeAccountKinds = [...liquidKinds, ...holdingKinds, 'card', 'loan', 'person']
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
const closingMembershipValid = (members: Statement['closingPayments']) =>
  Array.isArray(members) &&
  members.every(
    (p, i) =>
      p && typeof p.entry === 'string' && typeof p.counted === 'boolean' && (i === 0 || members[i - 1].entry < p.entry),
  )
const checkNames = (x: Document) => {
  key(x.id)
  if ('name' in x && x.name !== undefined) label(x.name)
  need(documentTypes.includes(x.type), 'Unsupported document type.')
}

export async function readDocuments(book: Book) {
  const { source, check, docs, docKeys } = book
  for await (const { value: d } of source.scan<Document>('documents')) {
    check()
    need(d && typeof d === 'object', 'Malformed encrypted document.')
    checkNames(d)
    need(!docKeys.has(d.id), 'Duplicate document identity.')
    docKeys.set(d.id, d.type)
    // Claims are the growing collection: keep compact link/ownership metadata here, never the original encrypted record.
    if (d.type === 'claim') {
      readClaim(book, d)
      continue
    }
    docs.set(d.id, d)
    indexDocument(book, d)
  }
}

function readClaim(book: Book, d: Claim) {
  const { claims } = book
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
  need(Array.isArray(d.plans) && new Set(d.plans).size === d.plans.length, 'Invalid purchase plans.')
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
}

function indexDocument(book: Book, d: Document) {
  const { accounts, plans, bills, obligations, receiptLinks, rewardRows, linkAudits, deletions } = book
  if (d.type === 'account') {
    need(homeAccountKinds.includes(d.kind), 'Unknown account kind.')
    integer(d.balance)
    if (d.kind === 'card') money(d.limit ?? 0)
    need(
      d.closingDayNextBill === undefined || (d.kind === 'card' && typeof d.closingDayNextBill === 'boolean'),
      'Invalid card closing-day setting.',
    )
    if (d.kind === 'person') {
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
    need(d.id === 'catalog' && !book.catalog, 'Invalid catalog identity.')
    book.catalog = d
    need(
      d.categories.length > 0 &&
        d.categories.length <= 150 &&
        new Set(d.categories.map((c) => c.id)).size === d.categories.length,
      'Invalid category catalog.',
    )
    for (const c of d.categories) {
      key(c.id)
      label(c.name)
      need(/^#[a-f0-9]{6}$/i.test(c.tint), 'Invalid category colour.')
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

export function checkDocumentShapes(book: Book, categoryKeys: Set<Id>) {
  const { docs, acct, doc, claim } = book
  const importCycles = new Set<string>()
  for (const d of docs.values()) {
    switch (d.type) {
      case 'statement-import':
        checkStatementImport(book, d, importCycles)
        break
      case 'statement':
        checkStatement(book, d)
        break
      case 'plan':
        checkPlan(book, d)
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
        checkRewardPosting(book, d)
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
}

const monthDay = (day: number | undefined) =>
  need(day === undefined || (Number.isInteger(day) && day >= 1 && day <= 31), 'Invalid due day.')

function checkStatementImport(
  book: Book,
  d: Extract<Document, { type: 'statement-import' }>,
  importCycles: Set<string>,
) {
  const { acct } = book
  validateStatementImport(d)
  acct(d.card, ['card'])
  need(sortedDay(d.stagedOn), 'Future statement import.')
  if (!d.discarded && d.data.period.close) {
    const cycle = d.card + '|' + d.data.period.close
    need(!importCycles.has(cycle), 'Duplicate card statement import cycle.')
    importCycles.add(cycle)
  }
}

function checkStatement(book: Book, d: Statement) {
  const { acct } = book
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
  need(closingMembershipValid(d.closingPayments), 'Invalid saved closing-payment membership.')
  need(closingMembershipValid(d.closingCharges), 'Invalid saved closing-charge membership.')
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
}

function checkPlan(book: Book, d: Plan) {
  const { acct, doc, claim } = book
  acct(d.debt, ['card', 'loan'])
  if (d.cancelled)
    need(
      sortedDay(d.cancelled) &&
        !d.emiAccount &&
        !d.closed &&
        d.installments.every((i) => !i.actual) &&
        (!planPaid(d) || cancelsAfterPayment(d, acct(d.debt).kind)),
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
      'An instalment is overpaid.',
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
        need(sortedDay(a.issuerDay) && addDays(a.issuerDay, -1) === a.day, 'Invalid original issuer instalment date.')
      if (a.laterTax) {
        key(a.laterTax.entry)
        money(a.laterTax.amount)
        need(
          sortedDay(a.laterTax.day) &&
            a.laterTax.day >= (a.issuerDay ?? a.day) &&
            !a.interestGst &&
            a.interest > 0 &&
            taxOn(a.interest, 1800) === a.laterTax.amount,
          'Invalid separate instalment interest tax.',
        )
      }
    }
  }
  checkPlanTerms(book, d)
}

function checkPlanTerms(book: Book, d: Plan) {
  const { acct } = book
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
}

function checkRewardPosting(book: Book, d: Rewards) {
  const { acct } = book
  acct(d.card, ['card'])
  integer(d.points)
  need(sortedDay(d.date) && d.points !== 0, 'Invalid rewards posting.')
  label(d.note)
  need(
    ['earn', 'adjust', 'expire', 'checkout', 'statement-credit', 'return'].includes(d.kind),
    'Unknown rewards posting type.',
  )
  if (d.kind === 'earn' || d.kind === 'return') need(d.points > 0, 'Earned or returned rewards must be positive.')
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
}

/** No two statements of a card may cover the same day. */
export function checkStatementCycles(book: Book) {
  const { bills } = book
  const histories = new Map<Id, Statement[]>()
  for (const s of bills.values())
    if (live(s)) (histories.get(s.card) ?? (histories.set(s.card, []), histories.get(s.card)!)).push(s)
  for (const rows of histories.values()) {
    rows.sort((a, b) => a.start.localeCompare(b.start) || a.close.localeCompare(b.close))
    for (let i = 1; i < rows.length; i++)
      need(rows[i - 1].close < rows[i].start, 'Duplicate or overlapping statement cycles.')
  }
  return histories
}
