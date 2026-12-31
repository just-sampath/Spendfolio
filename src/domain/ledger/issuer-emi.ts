import { liquidKinds } from '../model'
import { addDays, dateName, integer, key, label, LAST_DAY, money, monthEnd, must, sum, today, validDay } from '../math'
import type { StatementImport } from '../statement-import'
import type { Account, Claim, Statement, Plan } from '../model'
import { billTotal, financeCost, reconcileForecast, taxOn, validateTerms } from '../card-emi'
import { live } from '../statements'
import { closingRuleOn } from '../statement-attribution'
import type { CommandOf, Write, Planned } from './write'
import { EQUITY, SPEND, CASHBACK, clone, unique, add } from './write'
import { cardBills } from './bill-links'
import { issuerCashbackThroughDates } from './issuer-offsets'

/** The day the issuer moved the purchase into unbilled principal. */
export const convertedOn = async (write: Write, p: Plan) =>
  p.converted ??
  (await write.reader.movements(p.emiAccount!, p.cardTerms!.booking, today()))
    .filter((x) => x.kind === 'emi-convert')
    .map((x) => x.day)
    .sort()[0] ??
  p.cardTerms!.booking

export async function planEmiAdopt(write: Write, command: CommandOf<'emi-adopt'>): Planned {
  const p = clone(command.plan),
    t = p.cardTerms
  key(p.id)
  label(p.name)
  const source = await write.requireDoc<StatementImport>(command.source, 'statement-import')
  must(
    t && p.type === 'plan' && !source.discarded && source.card === p.debt && !(await write.reading(p.id)),
    'Confirm this issuer loan against a new plan on the source card.',
  )
  await write.account(p.debt, ['card'])
  validateTerms(t)
  must(
    (p.certainty === 'estimated' || p.certainty === 'exact') &&
      typeof p.noCost === 'boolean' &&
      !p.purchase &&
      !p.emiAccount &&
      !p.closed &&
      !p.closeBill &&
      !p.converted &&
      !p.cancelled &&
      !p.adopted &&
      !p.loanTerms &&
      !p.offsetNet &&
      !p.offsetPosted &&
      !p.project &&
      !p.person,
    'An opening EMI must be a new schedule without prior postings.',
  )
  money(p.subsidy, true)
  money(t.booked)
  must(
    Number.isSafeInteger(command.first) &&
      Number.isSafeInteger(command.total) &&
      command.first >= 1 &&
      command.first <= command.total &&
      command.total <= 360 &&
      p.installments.length === command.total - command.first + 1,
    'The opening schedule must cover the confirmed remaining installments only.',
  )
  let last = t.booking
  for (const i of p.installments) {
    must(
      validDay(i.due) >= last && !i.actual && !i.prior && !i.paidPrincipal && !i.paidInterest && !i.paidFee,
      'Choose a dated, unposted opening schedule.',
    )
    last = i.due
    for (const x of [i.principal, i.interest, i.fee, i.interestGst ?? 0, i.feeGst ?? 0]) money(x, true)
  }
  unique(
    p.installments.map((i) => key(i.id)),
    'Installment identifiers must be unique.',
  )
  must(
    sum(p.installments.map((i) => i.principal)) === t.booked && command.day >= t.booking,
    'The opening principal must equal the amount still owed before that installment.',
  )
  if (p.issuerLoan) {
    label(p.issuerLoan, 240)
    must(
      !(await write.related<Plan>('plan', 'debt', p.debt)).some((x) => !x.cancelled && x.issuerLoan === p.issuerLoan),
      'That issuer loan already has a plan.',
    )
  }
  const id = 'emi:' + p.id
  must(!(await write.reading(id)), 'That issuer principal account already exists.')
  p.emiAccount = id
  p.converted = command.day
  p.adopted = { source: source.id, first: command.first, total: command.total, opening: command.id }
  write.put(p)
  write.put({
    type: 'account',
    id,
    name: (p.name + ' · unbilled').slice(0, 100),
    kind: 'loan',
    balance: 0,
    institution: 'Card EMI • unbilled principal',
  })
  const e = write.record('emi-adopt', t.booked, 0)
  e.linked = p.id
  add(e, id, -t.booked)
  add(e, EQUITY, t.booked)
}

export async function planEmiTax(write: Write, command: CommandOf<'emi-tax'>): Planned {
  const { card } = command
  await write.account(card, ['card'])
  const amount = money(command.amount)
  must(
    command.issuerImport === true && Boolean(command.plan) === Boolean(command.installment),
    'Choose an exact earlier billed installment or record the issuer tax by itself.',
  )
  if (command.reference !== undefined) label(command.reference, 160)
  let plan: Plan | undefined
  if (command.plan) {
    plan = await write.requireDoc<Plan>(command.plan, 'plan')
    const row = plan.installments.find((i) => i.id === command.installment),
      actual = row?.actual
    must(
      plan.debt === card &&
        !plan.cancelled &&
        actual &&
        !actual.laterTax &&
        !actual.interestGst &&
        actual.interest > 0 &&
        command.day >= (actual.issuerDay ?? actual.day) &&
        amount === taxOn(actual.interest, 1800),
      'This tax must match unique, previously billed installment interest that has not already been taxed.',
    )
    actual.laterTax = { entry: command.id, day: command.day, amount }
    write.put(plan)
  }
  const e = write.record('emi-tax', amount)
  e.linked = plan?.id
  e.installment = command.installment
  e.project = plan?.project
  e.spend = amount
  e.category = 'fees'
  add(e, card, -amount)
  add(e, SPEND, amount)
}

export async function planEmiConvert(write: Write, command: CommandOf<'emi-convert'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan'),
    t = p.cardTerms
  must(
    t && p.purchase && !p.emiAccount && !p.closed && !p.cancelled,
    'This card plan is not eligible for another conversion.',
  )
  await write.account(p.debt, ['card'])
  const source = await write.reader.entry(p.purchase)
  must(
    source && command.day >= source.day && command.day >= t.booking,
    'The posted conversion cannot precede the purchase or booking.',
  )
  const id = 'emi:' + p.id,
    preexisting = await write.reading<Account>(id)
  must(
    !preexisting ||
      (preexisting.type === 'account' &&
        preexisting.kind === 'loan' &&
        preexisting.balance === 0 &&
        preexisting.institution === 'Card EMI • unbilled principal'),
    'The issuer liability account is already in use.',
  )
  p.emiAccount = id
  p.converted = command.day
  write.put(p)
  write.put({
    type: 'account',
    id,
    name: (p.name + ' · unbilled').slice(0, 100),
    kind: 'loan',
    balance: 0,
    institution: 'Card EMI • unbilled principal',
  })
  const e = write.record('emi-convert', t.booked)
  e.linked = p.id
  e.project = p.project
  add(e, p.debt, t.booked)
  add(e, id, -t.booked)
}

export async function planIssuerCharge(write: Write, command: CommandOf<'emi-bill' | 'emi-close'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan')
  must(p.cardTerms && p.emiAccount && !p.closed, 'Confirm the issuer conversion before recording billed principal.')
  const actual = clone(command.actual),
    unbilled = await write.account(p.emiAccount, ['loan'])
  const card = await write.account(p.debt, ['card'])
  must(
    validDay(actual.day) === command.day && command.day >= p.cardTerms.booking && !actual.laterTax && !actual.issuerDay,
    'Choose the actual issuer posting date and only the amounts billed on this line.',
  )
  const converted = await convertedOn(write, p)
  must(
    command.day >= converted,
    'Your bank converted this purchase on ' +
      dateName(converted, true) +
      ', so an instalment cannot be posted before that date.',
  )
  const bills = await cardBills(write, card.id)
  const onClose = bills.some((s) => s.close === command.day)
  const nominal =
    card.cycleDay !== undefined &&
    !bills.some((s) => s.start <= command.day && command.day <= s.close) &&
    Number(command.day.slice(-2)) === Math.min(card.cycleDay, Number(monthEnd(command.day.slice(0, 7)).slice(-2)))
  if (
    command.type === 'emi-bill' &&
    !command.issuerImport &&
    command.day > converted &&
    (onClose || nominal) &&
    closingRuleOn(card, bills, command.day)
  ) {
    actual.issuerDay = command.day
    actual.day = addDays(command.day, -1)
  }
  for (const n of [actual.principal, actual.interest, actual.interestGst, actual.fee, actual.feeGst]) money(n, true)
  integer(actual.adjustment, 100)
  money(billTotal(actual), true)
  const remaining = Math.max(0, -unbilled.balance)
  must(actual.principal <= remaining, 'Billed principal exceeds the remaining unbilled principal.')
  if (actual.remaining !== undefined)
    must(
      money(actual.remaining, true) === remaining - actual.principal,
      'The reported remaining principal does not match this posting.',
    )
  if (actual.statement) {
    const s = await write.requireDoc<Statement>(actual.statement, 'statement')
    must(
      live(s) && s.card === p.debt && command.day >= s.start && command.day <= s.close,
      'Choose the issuer statement covering the actual closing date.',
    )
  }
  if (command.type === 'emi-close') {
    must(actual.principal === remaining, 'An issuer closure must account for all remaining principal.')
    p.closed = command.day
    p.closeBill = actual
  } else {
    const row = p.installments.find((i) => i.id === command.installment)
    must(row && !row.actual, 'That installment is already posted or does not exist.')
    const previous = clone(p.installments),
      previousStaleQuote = p.staleQuote ? true : undefined,
      previousIssuerLoan = p.issuerLoan
    if (command.issuerLoan !== undefined) {
      must(
        command.issuerImport === true && (!p.issuerLoan || p.issuerLoan === command.issuerLoan),
        'That installment belongs to a different issuer loan.',
      )
      label(command.issuerLoan, 240)
      must(
        !(await write.related<Plan>('plan', 'debt', p.debt)).some(
          (x) => x.id !== p.id && !x.cancelled && x.issuerLoan === command.issuerLoan,
        ),
        'That issuer loan already has a plan.',
      )
      p.issuerLoan = command.issuerLoan
    }
    row.actual = actual
    reconcileForecast(p, actual.day, command.id)
    if (command.issuerImport)
      write.put({
        type: 'schedule-revision',
        id: 'issuer-schedule:' + command.id,
        plan: p.id,
        day: actual.day,
        previous,
        previousStaleQuote,
        after: clone(p.installments),
        afterStaleQuote: p.staleQuote ? true : undefined,
        previousIssuerLoan,
        afterIssuerLoan: p.issuerLoan,
      })
  }
  const cost = financeCost(actual)
  must(billTotal(actual) > 0, 'Enter an actual non-zero billing or closure.')
  write.put(p)
  const e = write.record(command.type, billTotal(actual))
  e.linked = p.id
  e.installment = command.type === 'emi-bill' ? command.installment : undefined
  e.project = p.project
  e.statement = actual.statement
  e.spend = cost
  e.category = 'fees'
  e.day = actual.day
  if (actual.issuerDay) e.issuerDay = actual.issuerDay
  add(e, p.emiAccount, actual.principal)
  add(e, p.debt, -billTotal(actual))
  add(e, SPEND, cost)
}

export async function planEmiOffset(write: Write, command: CommandOf<'emi-offset'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan')
  must(
    p.cardTerms?.offer === 'cashback' && p.purchase && !p.cancelled,
    'Only a separately posted cashback offer can record this adjustment.',
  )
  await write.account(command.account, [...liquidKinds, 'card'])
  const amount = money(command.amount)
  const delta = command.clawback ? -amount : amount
  const q = await write.requireDoc<Claim>(p.purchase, 'claim')
  const purchase = await write.reader.entry(q.id)
  must(purchase?.kind === 'purchase' && !q.reversed, 'Choose an active purchase for this issuer cashback.')
  must(command.day >= purchase.day, 'Issuer cashback cannot precede the original purchase.')
  const history = (await write.reader.linkedEntries(p.id, purchase.day, LAST_DAY)).filter(
    (entry) => entry.kind === 'emi-offset',
  )
  const net = issuerCashbackThroughDates(purchase.day, [...history, { day: command.day, cashback: delta }])
  must(
    net !== undefined,
    'A clawback cannot exceed the cashback actually received by that date or leave a later clawback unfunded.',
  )
  must(net === sum([p.offsetNet ?? 0, delta]), 'The plan’s posted issuer cashback does not match its journal.')
  q.cashback = sum([q.cashback, delta])
  must(q.cashback >= 0 && q.cashback <= q.total, 'This linked cashback exceeds the purchase or posted credit.')
  p.offsetNet = net
  p.offsetPosted = command.day
  write.put(p)
  write.put(q)
  const e = write.record('emi-offset', amount)
  e.linked = p.id
  e.cashback = delta
  add(e, command.account, delta)
  add(e, CASHBACK, -delta)
}

export async function planRequote(write: Write, command: CommandOf<'requote'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan')
  must(p.cardTerms && !p.closed && !p.cancelled, 'Choose an active card EMI schedule.')
  must(command.installments.length > 0 && command.installments.length <= 360, 'Enter updated lender rows.')
  const actual = p.installments.filter((i) => i.actual)
  let previous =
    actual
      .map((i) => i.actual!.day)
      .sort()
      .at(-1) ?? p.cardTerms.booking
  unique(
    [...actual, ...command.installments].map((i) => key(i.id)),
    'Schedule row IDs must be unique.',
  )
  for (const i of command.installments) {
    must(validDay(i.due) >= previous, 'Updated rows must follow previous actual postings.')
    previous = i.due
    for (const n of [i.principal, i.interest, i.fee, i.interestGst ?? 0, i.feeGst ?? 0]) money(n, true)
    must(!i.actual && !i.paidPrincipal && !i.paidFee && !i.paidInterest, 'Do not edit posted amounts from a forecast.')
  }
  const remaining = p.cardTerms.booked - sum(actual.map((i) => i.actual!.principal))
  must(
    sum(command.installments.map((i) => i.principal)) === remaining,
    'Updated unposted principal must equal the full remaining principal.',
  )
  write.put({
    type: 'schedule-revision',
    id: command.id,
    plan: p.id,
    day: command.day,
    previous: clone(p.installments),
  })
  p.installments = [...actual, ...clone(command.installments)]
  p.certainty = command.certainty
  p.staleQuote = false
  write.put(p)
}
