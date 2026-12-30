import type { Command, Plan, Statement, Installment } from '../../../../domain/model'
import { estimatedSchedule, must, parseMoney, sum } from '../../../../domain/math'
import { estimateCardEmi, taxOn } from '../../../../domain/card-emi'
import { billChoice } from './entry'
import type { FormBase } from './meta'
import { formMeta } from './meta'
import { value, optional, amount, number, readFunding, readTerms, readActual } from './read'

export function planCommand(
  f: FormData,
  base: FormBase,
  cardMode: boolean,
  certainty: 'estimated' | 'exact',
  purchase?: string,
): Command {
  const meta = formMeta(f, base)
  const count = number(f, 'count')
  const cols = ['inst-principal', 'inst-interest', 'inst-fee', 'inst-gst', 'inst-fee-gst'].map((k) => f.getAll(k))
  let terms = cardMode ? readTerms(f) : undefined
  let installments: Plan['installments']
  if (certainty === 'estimated') {
    if (terms) {
      const result = estimateCardEmi(terms, count, value(f, 'first'))
      terms = result.terms
      installments = result.installments
    } else
      installments = estimatedSchedule(
        count,
        value(f, 'first'),
        amount(f, 'principal'),
        amount(f, 'interest'),
        amount(f, 'fee'),
      )
  } else {
    installments = f.getAll('inst-due').map((due, i) => {
      const principal = parseMoney(String(cols[0][i])),
        interest = parseMoney(String(cols[1][i])),
        fee = parseMoney(String(cols[2][i]))
      const interestGst = terms
        ? cols[3][i]
          ? parseMoney(String(cols[3][i]))
          : taxOn(interest, terms.gstBps)
        : undefined
      const feeGst = terms ? (cols[4][i] ? parseMoney(String(cols[4][i])) : taxOn(fee, terms.gstBps)) : undefined
      return {
        id: 'row',
        due: String(due),
        principal,
        interest,
        fee,
        interestGst,
        feeGst,
        paidPrincipal: 0,
        paidInterest: 0,
        paidFee: 0,
      }
    })
    if (terms && !terms.booked) terms = { ...terms, booked: sum(installments.map((i) => i.principal)) }
  }
  installments.forEach((row, i) => {
    row.id = base.operation + ':' + i
  })
  const record: Plan = {
    type: 'plan',
    id: base.record,
    name: value(f, 'title'),
    debt: value(f, 'debt'),
    purchase: purchase ?? optional(f, 'purchase-id') ?? optional(f, 'purchase'),
    project: optional(f, 'project'),
    person: optional(f, 'person'),
    certainty,
    noCost: terms ? terms.offer === 'upfront' || terms.offer === 'cashback' : f.has('no-cost'),
    subsidy: terms?.offset ?? (optional(f, 'subsidy') ? amount(f, 'subsidy') : 0),
    installments,
    cardTerms: terms,
  }
  return { ...meta, type: 'plan', plan: record }
}
export function emiPostingCommand(
  f: FormData,
  base: FormBase,
  mode: 'convert' | 'bill' | 'offset' | 'close',
  plan?: Plan,
  installment?: Installment,
): Command {
  const meta = formMeta(f, base, true)
  must(plan?.cardTerms, 'Choose an Indian credit card EMI plan.')
  const actual = readActual(f, meta.day)
  if (mode === 'convert') return { ...meta, type: 'emi-convert', plan: plan.id }
  else if (mode === 'offset')
    return {
      ...meta,
      type: 'emi-offset',
      plan: plan.id,
      account: value(f, 'offset-account'),
      amount: amount(f, 'offset-amount'),
      clawback: f.has('clawback'),
    }
  else if (mode === 'close') return { ...meta, type: 'emi-close', plan: plan.id, actual }
  else {
    must(installment, 'Choose an installment.')
    return { ...meta, type: 'emi-bill', plan: plan.id, installment: installment.id, actual }
  }
}
export function loanReviseCommand(f: FormData, base: FormBase, plan?: Plan): Command {
  const meta = formMeta(f, base)
  must(plan, 'Choose a loan plan.')
  const apr = Number(value(f, 'apr')) * 100
  must(
    Number.isFinite(apr) && Math.abs(apr - Math.round(apr)) < 0.000001,
    'Enter an APR with up to two decimal places.',
  )
  return {
    ...meta,
    type: 'loan-revise',
    plan: plan.id,
    terms: {
      aprBps: Math.round(apr),
      emi: amount(f, 'emi'),
      months: number(f, 'months'),
      first: value(f, 'first'),
      mode: value(f, 'loan-mode') as 'tenure' | 'emi',
      effective: meta.day,
    },
  }
}
export function loanContributionCommand(f: FormData, base: FormBase, plan?: Plan): Command {
  const meta = formMeta(f, base, true)
  must(plan, 'Choose a loan plan.')
  return {
    ...meta,
    type: 'loan-contribution',
    plan: plan.id,
    account: value(f, 'account'),
    amount: amount(f, 'amount'),
  }
}
export function loanPaymentCommand(f: FormData, base: FormBase, plan?: Plan): Command {
  const meta = formMeta(f, base, true)
  must(plan, 'Choose a loan plan.')
  const principal = amount(f, 'principal'),
    interest = amount(f, 'interest'),
    fee = amount(f, 'fee'),
    reserve = amount(f, 'reserve')
  return {
    ...meta,
    type: 'emi-payment',
    plan: plan.id,
    installment: base.operation + ':actual',
    funding: [{ account: value(f, 'account'), amount: sum([principal, interest, fee]) }],
    loanActual: { principal, interest, fee, reserve, next: value(f, 'first') },
  }
}
export function installmentCommand(
  f: FormData,
  base: FormBase,
  statements: Statement[],
  plan?: Plan,
  installment?: Installment,
): Command {
  const meta = formMeta(f, base, true)
  must(plan && installment, 'Choose an installment first.')
  return {
    ...meta,
    type: 'emi-payment',
    plan: plan.id,
    installment: installment.id,
    funding: readFunding(f),
    ...billChoice(f, plan.debt, meta.day, statements),
  }
}
export function requoteCommand(f: FormData, base: FormBase, pendingRows: Installment[], plan?: Plan): Command {
  const meta = { id: base.operation, label: base.label, day: value(f, 'day') || base.day, note: optional(f, 'note') }
  must(plan?.cardTerms, 'Choose a card plan.')
  const installments: Installment[] = pendingRows.map((row) => ({
    id: row.id,
    due: value(f, 'due-' + row.id),
    principal: amount(f, 'principal-' + row.id),
    interest: amount(f, 'interest-' + row.id),
    fee: amount(f, 'fee-' + row.id),
    interestGst: amount(f, 'tax-' + row.id),
    feeGst: amount(f, 'fee-tax-' + row.id),
    paidPrincipal: 0,
    paidInterest: 0,
    paidFee: 0,
  }))
  return {
    ...meta,
    type: 'requote',
    plan: plan.id,
    installments,
    certainty: value(f, 'certainty') === 'estimated' ? 'estimated' : 'exact',
  }
}
