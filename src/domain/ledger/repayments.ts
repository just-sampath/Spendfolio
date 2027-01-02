import { liquidKinds } from '../core/model'
import type { Claim, Id, Plan, Reserve } from '../core/model'
import { validateTerms } from '../cards/card-emi'
import {
  FIRST_DAY,
  LAST_DAY,
  installmentDue,
  key,
  label,
  money,
  must,
  sum,
  validDay,
  principalFree,
  principalLeft,
} from '../core/math'
import {
  cancelsAfterPayment,
  loanDueDay,
  loanReserveId,
  offersPlanCancel,
  planPaid,
  reviseLoan,
  remainingMonths,
} from '../planning/loans'
import type { CommandOf, Write, Planned } from './write'
import { SPEND, clone, unique, add, pay } from './write'
import { settle } from './debts'
import { oneSide, allocateBill } from './bill-links'

/** What plans will still pay of the balance that their card or loan shows now. Principal that the issuer
 * already converted is no longer in that balance: it has an account of its own. */
const plannedFromBalance = (plans: Plan[]) => sum(plans.filter((plan) => !plan.emiAccount).map(principalLeft))

export async function planRepaymentPlan(write: Write, command: CommandOf<'plan'>): Planned {
  const p = clone(command.plan)
  const debt = await write.account(p.debt, ['card', 'loan'])
  await write.issuerOnly(p.debt)
  must(!p.loanTerms, 'Create the original plan before configuring a loan forecast.')
  must(p.type === 'plan' && !(await write.reading(p.id)), 'This repayment plan already exists.')
  key(p.id)
  label(p.name)
  await write.project(p.project)
  if (p.person) await write.account(p.person, ['person'])
  must(
    p.adopted === undefined && (p.issuerLoan === undefined || (command.issuerImport === true && p.cardTerms)),
    'Issuer loan identity must come from a confirmed source.',
  )
  if (p.issuerLoan) label(p.issuerLoan, 240)
  must(p.certainty === 'exact' || p.certainty === 'estimated', 'Label this schedule as exact or estimated.')
  must(typeof p.noCost === 'boolean', 'Choose whether this is a no-cost EMI.')
  must(p.installments.length > 0 && p.installments.length <= 360, 'Choose between 1 and 360 instalments.')
  unique(
    p.installments.map((x) => key(x.id)),
    'Instalment identifiers must be unique.',
  )
  let previous = ''
  for (const i of p.installments) {
    must(validDay(i.due) >= previous, 'Put the schedule in date order.')
    previous = i.due
    money(i.principal, true)
    money(i.interest, true)
    money(i.fee, true)
    money(sum([i.principal, i.interest, i.fee]))
    must(
      i.paidPrincipal === 0 && i.paidInterest === 0 && i.paidFee === 0,
      'Record actual payments after saving the schedule.',
    )
  }
  const principal = money(sum(p.installments.map((i) => i.principal)))
  const interest = sum(p.installments.map((i) => i.interest))
  money(p.subsidy, true)
  must(p.cardTerms || !p.noCost || p.subsidy >= interest, 'Enter the interest offset for a no-cost EMI.')
  if (p.cardTerms) {
    const t = p.cardTerms
    validateTerms(t)
    must(debt.kind === 'card' && p.purchase, 'Card statement mode must link the original card purchase.')
    must(
      !p.emiAccount && !p.closed && !p.offsetNet && !p.offsetPosted && !p.converted && !p.cancelled,
      'Do not set posting state on a new quote.',
    )
    must(
      t.booked === principal && t.booking <= p.installments[0].due,
      'The statement schedule principal must equal booked principal.',
    )
    if (t.offer === 'upfront')
      must(
        sum([t.booked, t.offset, t.down]) === t.checkout,
        'The checkout amount must match booked principal, down payment and upfront offset.',
      )
    if (t.offer === 'zero') must(interest === 0, 'True 0% rows cannot contain interest.')
    for (const i of p.installments) {
      money(i.interestGst ?? 0, true)
      money(i.feeGst ?? 0, true)
      must(!i.actual, 'Enter posted rows only after converting.')
    }
  }
  const others = await write.related<Plan>('plan', 'debt', debt.id)
  const fits = (plans: Plan[]) => sum([principal, plannedFromBalance(plans)]) <= Math.max(0, -debt.balance)
  if (p.purchase) {
    const q = await write.requireDoc<Claim>(p.purchase, 'claim')
    must(!q.reversed, 'This purchase was corrected or deleted. Link the plan to the active purchase instead.')
    const plans = await Promise.all(q.plans.map((id) => write.requireDoc<Plan>(id, 'plan')))
    must(principal <= principalFree(q, p.debt, plans), 'That debt source did not fund enough of this purchase.')
    if (p.cardTerms) {
      const t = p.cardTerms
      must(
        q.total === t.checkout - (t.offer === 'upfront' ? t.offset : 0),
        'The linked purchase must record the net checkout price for upfront offers, or the full posted checkout for other offers.',
      )
    }
    const standalone = others.filter((plan) => !plan.purchase && !plan.emiAccount && principalLeft(plan) > 0)
    // Ask to cancel only what its screen offers to cancel, and only when that makes room.
    const cancellable = standalone.filter((plan) => offersPlanCancel(plan, debt.kind))
    must(
      fits(others) || !standalone.length,
      cancellable.length === standalone.length || fits(others.filter((plan) => !cancellable.includes(plan)))
        ? `A plan that names no purchase already covers this debt. Cancel ${cancellable.map((plan) => `“${plan.name}”`).join(' and ')} first, so the same money is not planned twice.`
        : 'A plan that names no purchase already covers this debt and cannot be cancelled, so the same money cannot be put on a second plan.',
    )
    q.plans.push(p.id)
    write.put(q)
    if (!p.project) p.project = q.project
  } else must(fits(others), 'Record the debt draw first, or reduce principal already linked to a plan.')
  write.put(p)
}

export async function planPlanCancel(write: Write, command: CommandOf<'plan-cancel'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan')
  must(!p.cancelled, 'This plan was already cancelled.')
  const paid = planPaid(p)
  must(
    !p.emiAccount &&
      !p.closed &&
      !p.offsetNet &&
      !p.offsetPosted &&
      !p.loanTerms &&
      p.installments.every((i) => !i.actual) &&
      (!paid || cancelsAfterPayment(p, (await write.account(p.debt)).kind)),
    'This plan already has real postings, so it cannot be cancelled. Update its remaining schedule instead.',
  )
  if (paid) {
    const payments = (await write.reader.linkedEntries(p.id, FIRST_DAY, LAST_DAY)).filter(
      (e) => e.kind === 'emi-payment' && !e.voided,
    )
    must(
      payments.every((e) => e.day <= command.day),
      'A plan cannot be cancelled before its latest recorded payment.',
    )
  }
  must(
    !(await write.reader.list<Reserve>('reserve')).some((x) => x.loanPlan === p.id && x.amount > 0),
    'Use the contributions set aside for this plan before cancelling it.',
  )
  if (p.purchase) {
    const q = await write.requireDoc<Claim>(p.purchase, 'claim')
    q.plans = q.plans.filter((id) => id !== p.id)
    write.put(q)
  }
  p.cancelled = command.day
  write.put(p)
}

export async function planEmiPayment(write: Write, command: CommandOf<'emi-payment'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan')
  must(!p.cancelled, 'This plan was cancelled.')
  must(!p.cardTerms, 'Use actual issuer statement postings and a separate card payment for this plan.')
  const a = await write.account(p.debt, ['loan', 'card'])
  oneSide(write, command)
  if (command.loanActual) {
    const t = p.loanTerms,
      x = command.loanActual
    must(
      t &&
        a.kind === 'loan' &&
        !p.cardTerms &&
        !command.statement &&
        !command.beforeClose &&
        !command.expectedClosingBill,
      'Configure the loan forecast before recording a lender payment.',
    )
    must(
      command.day >= (t.asOf ?? t.effective) && command.installment === command.id + ':actual',
      'Record payments chronologically with a unique actual row.',
    )
    must(validDay(x.next) > command.day, 'Choose the next forecast due date after this actual payment.')
    const principal = money(x.principal, true),
      interest = money(x.interest, true),
      fee = money(x.fee, true),
      reserved = money(x.reserve, true)
    const n = await write.funding(command.funding, liquidKinds)
    must(n === sum([principal, interest, fee]), 'Funding must match actual principal, interest and fees.')
    must(
      principal <= principalLeft(p) && principal <= Math.max(0, -a.balance),
      'Principal exceeds remaining loan balance.',
    )
    must(reserved <= principal, 'Contributions can fund only the recorded principal payment.')
    let reserve: Reserve | undefined
    if (reserved) {
      must(command.funding.length === 1, 'Choose the contribution’s bank account as a single funding source.')
      reserve = await write.requireDoc<Reserve>(loanReserveId(p.id, command.funding[0].account), 'reserve')
      must(
        reserve.loanPlan === p.id && reserve.amount >= reserved,
        'Not enough earmarked contributions in this account.',
      )
      must(command.day >= (reserve.lastLoanDay ?? ''), 'The actual payment cannot precede its contribution receipt.')
      reserve.amount -= reserved
      reserve.lastLoanDay = command.day
      write.put(reserve)
    }
    write.put({
      type: 'schedule-revision',
      id: 'loan-revision:' + command.id,
      plan: p.id,
      day: command.day,
      previous: clone(p.installments),
      previousLoanTerms: t,
    })
    const remaining = principalLeft(p) - principal,
      months = remainingMonths(p, x.next)
    const allReserved = await write.reader.list<Reserve>('reserve')
    must(
      sum(allReserved.filter((x) => x.loanPlan === p.id).map((x) => x.amount)) - reserved <= remaining,
      'Apply earmarked loan contributions before reducing the loan below their remaining balance.',
    )
    p.installments.push({
      id: command.installment,
      due: command.day,
      principal,
      interest,
      fee,
      paidPrincipal: principal,
      paidInterest: interest,
      paidFee: fee,
    })
    reviseLoan(
      p,
      { ...t, asOf: command.day, first: x.next, months, anchorDay: loanDueDay(p, x.next) },
      remaining,
      command.id,
    )
    write.put(p)
    const e = write.record('emi-payment', n, n - reserved)
    e.linked = p.id
    e.installment = command.installment
    e.project = p.project
    e.cardPaymentTo = a.id
    if (reserve) e.loanReserve = { id: reserve.id, amount: reserved }
    e.spend = sum([interest, fee])
    e.category = 'fees'
    pay(e, command.funding)
    add(e, p.debt, principal)
    add(e, SPEND, e.spend)
    return
  }
  must(!p.loanTerms, 'Record lender-confirmed amounts through the loan payment form.')
  const row = p.installments.find((x) => x.id === command.installment)
  must(row, 'That instalment is not part of this plan.')
  const n = await write.funding(command.funding, [...liquidKinds, 'person'])
  const friends: { person: Id; amount: number }[] = []
  for (const f of command.funding) {
    const a = await write.account(f.account)
    if (a.kind === 'person') {
      friends.push({ person: a.id, amount: f.amount })
    }
  }
  must(n <= installmentDue(row), 'The payment exceeds this instalment’s remaining amount.')
  const fee = Math.min(row.fee - row.paidFee, n)
  const interest = Math.min(row.interest - row.paidInterest, n - fee)
  const principal = n - fee - interest
  must(
    principal <= Math.max(0, -a.balance),
    'Principal exceeds the current recorded debt. Check for a payment already recorded.',
  )
  if (a.kind === 'loan') {
    const reserved = sum(
      (await write.reader.list<Reserve>('reserve')).filter((x) => x.loanPlan === p.id).map((x) => x.amount),
    )
    must(
      reserved <= principalLeft(p) - principal,
      'Configure the loan forecast and apply the earmarked contributions before reducing the principal below the reserved amount.',
    )
  }
  row.paidFee = sum([row.paidFee, fee])
  row.paidInterest = sum([row.paidInterest, interest])
  row.paidPrincipal = sum([row.paidPrincipal, principal])
  write.put(p)
  const e = write.record('emi-payment', n, n - sum(friends.map((f) => f.amount)))
  e.linked = p.id
  e.installment = row.id
  e.cardPaymentTo = a.id
  e.project = p.project
  e.shares = friends
  e.statement = command.statement
  for (const f of friends) await settle(write, f.person, f.amount, true, undefined, p.purchase, e)
  e.linked = p.id
  e.spend = fee + interest
  e.category = 'fees'
  pay(e, command.funding)
  add(e, p.debt, principal)
  add(e, SPEND, fee + interest)
  if (a.kind === 'card') await allocateBill(write, a.id, command, principal, e)
  else
    must(
      !command.statement && !command.beforeClose && !command.expectedClosingBill,
      'Only card EMIs can link to a card statement.',
    )
}
