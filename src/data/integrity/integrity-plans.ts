import { money, must, principalFree, principalLeft, sum } from '../../domain/core/math'
import { liquidKinds } from '../../domain/core/model'
import { issuerCashbackThroughDates } from '../../domain/ledger/issuer-offsets'
import { loanReserveId } from '../../domain/planning/loans'
import { billTotal, financeCost } from '../../domain/cards/card-emi'
import { need, fail, plus, singleEquity } from './integrity-book'
import type { Document, Entry, Plan, Command } from '../../domain/core/model'
import type { Book, Legs, SourceMeta } from './integrity-book'

function loanReserveMove(book: Book, id: string, amount: number, day: string) {
  const { loanReserves, loanReserveDates } = book
  plus(loanReserves, id, amount)
  if (day > (loanReserveDates.get(id) ?? '')) loanReserveDates.set(id, day)
}

export function checkLoanContribution(book: Book, e: Entry, legs: Legs) {
  const { plans, acct, kindOf } = book
  const { real, virtual, pos, pseudo } = legs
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
  loanReserveMove(book, id, e.amount, e.day)
}

export function checkEmiOffset(book: Book, e: Entry) {
  const { plans, issuerCashback, claim } = book
  const p = e.linked ? plans.get(e.linked) : undefined
  must(p?.cardTerms?.offer === 'cashback' && p.purchase, fail('Cashback adjustment has no matching offer.'))
  const s = claim(p.purchase)
  s.cashback = sum([s.cashback, e.cashback])
  const offsets = issuerCashback.get(p.id) ?? []
  offsets.push({ day: e.day, cashback: e.cashback })
  issuerCashback.set(p.id, offsets)
}

export function checkEmiTax(book: Book, e: Entry, { pos, neg }: Legs) {
  const { plans, planEvents, kindOf } = book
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
    must(p && p.debt === neg[0].account && e.installment, fail('Issuer interest tax has no plan or instalment.'))
    const list = planEvents.get(p.id) ?? []
    list.push(e)
    planEvents.set(p.id, list)
  } else need(!e.installment, 'An unlinked tax cannot identify an instalment.')
}

export function checkEmiPosting(book: Book, e: Entry, legs: Legs) {
  const { plans, planEvents } = book
  const p = e.linked ? plans.get(e.linked) : undefined
  must(p, fail('Repayment posting has no plan.'))
  const list = planEvents.get(p.id) ?? []
  list.push(e)
  planEvents.set(p.id, list)
  if (e.kind === 'emi-payment') checkDirectRepayment(book, e, legs, p)
  else checkIssuerPosting(book, e, legs, p)
}

function checkDirectRepayment(book: Book, e: Entry, legs: Legs, p: Plan) {
  const { kindOf } = book
  const { virtual, pos, neg } = legs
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
    loanReserveMove(book, id, -e.loanReserve.amount, e.day)
  }
}

function checkIssuerPosting(book: Book, e: Entry, legs: Legs, p: Plan) {
  const { acct } = book
  const { real, virtual, pos, neg } = legs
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
    singleEquity(e, legs)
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
        'Issuer instalment differs from its actual row.',
      )
    else need(e.voided, 'An issuer charge has no actual instalment identity.')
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

export async function checkLoanCommand(book: Book, c: Command, actual: SourceMeta | undefined) {
  const { source, docs, plans } = book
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
}

/** Schedules against their postings, then the cash earmarked for loans. */
export function checkPlans(book: Book) {
  for (const p of book.plans.values()) checkPlanPostings(book, p)
  for (const { q } of book.claims.values()) {
    const plans = q.plans.map((id) => {
      const plan = book.plans.get(id)
      must(plan?.purchase === q.id, fail('Plan purchase link is not reciprocal.'))
      return plan
    })
    for (const plan of plans)
      need(principalFree(q, plan.debt, plans) >= 0, 'More of a purchase is on plans than its card or loan paid.')
  }
  checkLoanReserves(book)
}

function checkPlanPostings(book: Book, p: Plan) {
  const { accounts, claims, planEvents, issuerCashback, reversedOriginal } = book
  const postings = (planEvents.get(p.id) ?? []).filter((e) => !e.voided && !reversedOriginal.has(e.id))
  if (p.cardTerms) {
    const offsets = issuerCashback.get(p.id) ?? []
    const purchaseDay = p.purchase ? claims.get(p.purchase)?.purchase?.day : undefined
    const cashback = !offsets.length ? 0 : purchaseDay && issuerCashbackThroughDates(purchaseDay, offsets)
    need(cashback !== undefined, 'Issuer cashback precedes its purchase or a dated clawback exceeds received credit.')
    need(
      cashback === (p.offsetNet ?? 0) &&
        (offsets.length ? offsets.some(({ day }) => day === p.offsetPosted) : !p.offsetPosted),
      'The plan’s posted issuer cashback does not match its journal.',
    )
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
      'A separate instalment tax disagrees with its actual card posting.',
    )
    need(
      actual.length === billsPosted.length &&
        sum(actual.map(billTotal)) === sum(billsPosted.map((e) => e.amount)) &&
        sum(actual.map(financeCost)) === sum(billsPosted.map((e) => e.spend)),
      'Actual issuer charges differ from the schedule.',
    )
    need(
      p.closed ||
        p.cancelled ||
        sum(p.installments.filter((i) => !i.actual).map((i) => i.principal)) === principalLeft(p),
      'Remaining schedule lost unbilled principal.',
    )
  } else {
    const repayments = postings.filter((e) => e.kind === 'emi-payment')
    need(
      sum(p.installments.map((i) => i.paidPrincipal + i.paidInterest + i.paidFee)) ===
        sum(repayments.map((e) => e.amount)),
      'Actual repayments differ from the schedule.',
    )
    if (p.cancelled)
      need(
        repayments.every((e) => e.day <= p.cancelled!),
        'A cancelled plan has a payment recorded after its cancellation date.',
      )
  }
}

function checkLoanReserves(book: Book) {
  const { docs, plans, loanReserves, loanReserveDates, acct } = book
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
}

export function checkReserveSource(book: Book, d: Document) {
  const { loanReserves } = book
  if (d.type === 'reserve' && d.loanPlan) need(loanReserves.has(d.id), 'Loan contribution reserve has no source.')
}
