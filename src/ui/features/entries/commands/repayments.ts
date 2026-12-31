import { choice, hasFormRowCount, ticked } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import {
  checkEditorSubmission,
  entryField,
  listed,
  loanModeNames,
  scheduleField,
  scheduleRowFields,
} from '../field-contract'
import type { Command, Plan, Statement, Installment } from '../../../../domain/core/model'
import { estimatedSchedule, must, parseMoney, sum } from '../../../../domain/core/math'
import { estimateCardEmi, taxOn } from '../../../../domain/cards/card-emi'
import { billChoice } from './entry'
import type { FormBase } from './meta'
import { formMeta, datedFormMeta, labeledDatedFormMeta } from './meta'
import { value, values, optional, amount, number, readFunding, readTerms, readActual, readLinkedPurchase } from './read'

export function planCommand(
  f: SubmittedForm,
  base: FormBase,
  cardMode: boolean,
  certainty: 'estimated' | 'exact',
  purchase?: string,
): Command {
  const linked = readLinkedPurchase(f, purchase)
  const meta = formMeta(f, base, ['title'])
  let terms = cardMode ? readTerms(f) : undefined
  let installments: Plan['installments']
  if (certainty === 'estimated') {
    const count = number(f, entryField.count)
    if (terms) {
      const result = estimateCardEmi(terms, count, value(f, entryField.first))
      terms = result.terms
      installments = result.installments
    } else
      installments = estimatedSchedule(
        count,
        value(f, entryField.first),
        amount(f, entryField.principal),
        amount(f, entryField.interest),
        amount(f, entryField.fee),
      )
  } else {
    const dates = values(f, entryField.instDue)
    const principalValues = values(f, entryField.instPrincipal)
    const interestValues = values(f, entryField.instInterest)
    const fees = values(f, entryField.instFee)
    const interestTax = values(f, entryField.instGst)
    const feeTax = values(f, entryField.instFeeGst)
    const columns = terms
      ? [principalValues, interestValues, fees, interestTax, feeTax]
      : [principalValues, interestValues, fees]
    must(
      dates.length > 0 &&
        hasFormRowCount(f, entryField.instCount, dates.length) &&
        columns.every((column) => column.length === dates.length),
      'Complete every lender schedule row.',
    )
    installments = dates.map((due, i) => {
      const principal = parseMoney(principalValues[i]),
        interest = parseMoney(interestValues[i]),
        fee = parseMoney(fees[i])
      const interestGst = terms
        ? interestTax[i]
          ? parseMoney(interestTax[i])
          : taxOn(interest, terms.gstBps)
        : undefined
      const feeGst = terms ? (feeTax[i] ? parseMoney(feeTax[i]) : taxOn(fee, terms.gstBps)) : undefined
      return {
        id: 'row',
        due,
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
    name: value(f, entryField.title),
    debt: value(f, entryField.debt),
    purchase: linked,
    project: optional(f, entryField.project),
    person: optional(f, entryField.person),
    certainty,
    noCost: terms ? terms.offer === 'upfront' || terms.offer === 'cashback' : ticked(f, entryField.noCost),
    subsidy: terms?.offset ?? (optional(f, entryField.subsidy) ? amount(f, entryField.subsidy) : 0),
    installments,
    cardTerms: terms,
  }
  return { ...meta, type: 'plan', plan: record }
}
export function emiPostingCommand(
  f: SubmittedForm,
  base: FormBase,
  mode: 'convert' | 'bill' | 'offset' | 'close',
  plan?: Plan,
  installment?: Installment,
): Command {
  must(plan?.cardTerms, 'Choose an Indian credit card EMI plan.')
  const meta = labeledDatedFormMeta(f, base, ['title'])
  must(ticked(f, entryField.confirmed), 'Confirm that the issuer has already posted this movement.')
  if (mode === 'convert') return { ...meta, type: 'emi-convert', plan: plan.id }
  else if (mode === 'offset')
    return {
      ...meta,
      type: 'emi-offset',
      plan: plan.id,
      account: value(f, entryField.offsetAccount),
      amount: amount(f, entryField.offsetAmount),
      clawback: ticked(f, entryField.clawback),
    }
  const actual = readActual(f, meta.day)
  if (mode === 'close') return { ...meta, type: 'emi-close', plan: plan.id, actual }
  must(installment, 'Choose an installment.')
  return { ...meta, type: 'emi-bill', plan: plan.id, installment: installment.id, actual }
}
export function loanReviseCommand(f: SubmittedForm, base: FormBase, plan?: Plan): Command {
  must(plan, 'Choose a loan plan.')
  const meta = datedFormMeta(f, base, [])
  const apr = number(f, entryField.apr) * 100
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
      emi: amount(f, entryField.emi),
      months: number(f, entryField.months),
      first: value(f, entryField.first),
      mode: choice(f, entryField.loanMode, listed(loanModeNames)),
      effective: meta.day,
    },
  }
}
export function loanContributionCommand(f: SubmittedForm, base: FormBase, plan?: Plan): Command {
  must(plan, 'Choose a loan plan.')
  const meta = labeledDatedFormMeta(f, base, ['title', 'note'])
  return {
    ...meta,
    type: 'loan-contribution',
    plan: plan.id,
    account: value(f, entryField.account),
    amount: amount(f, entryField.amount),
  }
}
export function loanPaymentCommand(f: SubmittedForm, base: FormBase, plan?: Plan): Command {
  must(plan, 'Choose a loan plan.')
  const meta = labeledDatedFormMeta(f, base, ['title', 'note'])
  const principal = amount(f, entryField.principal),
    interest = amount(f, entryField.interest),
    fee = amount(f, entryField.fee),
    reserve = amount(f, entryField.reserve)
  return {
    ...meta,
    type: 'emi-payment',
    plan: plan.id,
    installment: base.operation + ':actual',
    funding: [{ account: value(f, entryField.account), amount: sum([principal, interest, fee]) }],
    loanActual: { principal, interest, fee, reserve, next: value(f, entryField.first) },
  }
}
export function installmentCommand(
  f: SubmittedForm,
  base: FormBase,
  statements: Statement[],
  plan?: Plan,
  installment?: Installment,
): Command {
  must(plan && installment, 'Choose an installment first.')
  const meta = labeledDatedFormMeta(f, base, ['title'])
  return {
    ...meta,
    type: 'emi-payment',
    plan: plan.id,
    installment: installment.id,
    funding: readFunding(f),
    ...billChoice(f, plan.debt, meta.day, statements),
  }
}
export function requoteCommand(f: SubmittedForm, base: FormBase, pendingRows: Installment[], plan?: Plan): Command {
  const meta = { id: base.operation, label: base.label, day: base.day, note: undefined }
  must(plan?.cardTerms, 'Choose a card plan.')
  checkEditorSubmission(
    f,
    'requote',
    undefined,
    pendingRows.flatMap((row) => scheduleRowFields(row.id)),
  )
  const installments: Installment[] = pendingRows.map((row) => ({
    id: row.id,
    due: value(f, scheduleField('due', row.id)),
    principal: amount(f, scheduleField('principal', row.id)),
    interest: amount(f, scheduleField('interest', row.id)),
    fee: amount(f, scheduleField('fee', row.id)),
    interestGst: amount(f, scheduleField('tax', row.id)),
    feeGst: amount(f, scheduleField('fee-tax', row.id)),
    paidPrincipal: 0,
    paidInterest: 0,
    paidFee: 0,
  }))
  const certainty = value(f, entryField.certainty)
  must(certainty === 'exact' || certainty === 'estimated', 'Choose the schedule source.')
  return {
    ...meta,
    type: 'requote',
    plan: plan.id,
    installments,
    certainty,
  }
}
