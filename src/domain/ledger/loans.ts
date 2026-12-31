import { liquidKinds } from '../core/model'
import type { Plan, Reserve } from '../core/model'
import { money, must, sum, principalLeft } from '../core/math'
import { loanDueDay, loanReserveId, reviseLoan } from '../planning/loans'
import type { CommandOf, Write, Planned } from './write'
import { EQUITY, clone, add } from './write'

export async function planLoanDraw(write: Write, command: CommandOf<'loan-draw'>): Planned {
  await write.account(command.loan, ['loan'])
  await write.account(command.account, liquidKinds)
  const n = money(command.amount)
  const e = write.record('loan-draw', n)
  add(e, command.loan, -n)
  add(e, command.account, n)
}

export async function planLoanContribution(write: Write, command: CommandOf<'loan-contribution'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan'),
    debt = await write.account(p.debt, ['loan'])
  must(!p.cardTerms && !p.cancelled && principalLeft(p) > 0, 'Choose a running non-card loan.')
  const a = await write.account(command.account, liquidKinds),
    n = money(command.amount),
    id = loanReserveId(p.id, a.id)
  const old = await write.reading<Reserve>(id)
  const earmarked = sum(
    (await write.related<Reserve>('reserve', 'account', a.id)).filter((x) => x.loanPlan).map((x) => x.amount),
  )
  must(a.balance >= earmarked, 'Reconcile the receiving account; incoming contributions must remain fully reserved.')
  must(
    !old || (old.type === 'reserve' && old.loanPlan === p.id && old.account === a.id),
    'Invalid loan contribution reserve.',
  )
  const outstanding = await write.reader.list<Reserve>('reserve')
  const assigned = sum(outstanding.filter((x) => x.loanPlan === p.id).map((x) => x.amount))
  must(
    command.day >= (old?.lastLoanDay ?? '') && command.day >= (p.loanTerms?.asOf ?? p.loanTerms?.effective ?? ''),
    'Record contributions in actual chronological order, after the last loan update.',
  )
  must(sum([n, assigned]) <= principalLeft(p), 'Contributions cannot exceed the principal still available to repay.')
  const debtPlans = new Set((await write.related<Plan>('plan', 'debt', debt.id)).map((x) => x.id))
  must(
    sum([n, ...outstanding.filter((x) => x.loanPlan && debtPlans.has(x.loanPlan)).map((x) => x.amount)]) <=
      Math.max(0, -debt.balance),
    'Contributions cannot exceed the recorded outstanding loan.',
  )
  write.put({
    type: 'reserve',
    id,
    loanPlan: p.id,
    name: ('Loan contributions · ' + p.name).slice(0, 100),
    account: a.id,
    amount: sum([old?.amount ?? 0, n]),
    lastLoanDay: command.day,
  })
  const e = write.record('loan-contribution', n, 0)
  e.linked = p.id
  e.loanReserve = { id, amount: n }
  add(e, a.id, n)
  add(e, EQUITY, -n)
}

export async function planLoanRevise(write: Write, command: CommandOf<'loan-revise'>): Planned {
  const p = await write.requireDoc<Plan>(command.plan, 'plan'),
    debt = await write.account(p.debt, ['loan'])
  must(!p.cardTerms && !p.noCost && principalLeft(p) > 0, 'Choose an active regular loan.')
  must(
    command.terms.effective === command.day &&
      (!command.terms.asOf || command.terms.asOf === command.day) &&
      (!p.loanTerms || command.day >= (p.loanTerms.asOf ?? p.loanTerms.effective)),
    'Rate changes must be recorded chronologically.',
  )
  must(principalLeft(p) <= Math.max(0, -debt.balance), 'Reconcile the loan balance before revising the forecast.')
  write.put({
    type: 'schedule-revision',
    id: command.id,
    plan: p.id,
    day: command.day,
    previous: clone(p.installments),
    previousLoanTerms: p.loanTerms,
  })
  reviseLoan(
    p,
    { ...command.terms, asOf: command.day, anchorDay: loanDueDay(p, command.terms.first) },
    principalLeft(p),
    command.id,
  )
  write.put(p)
}
