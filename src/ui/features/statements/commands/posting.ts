import type { CardComponents, Claim } from '../../../../domain/core/model'
import { must, parseMoney } from '../../../../domain/core/math'
import { emiParts } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewPosting } from '../../../../domain/statements/statement-reconciliation'
import { checkFormFields, fieldText, ticked } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import {
  statementField as field,
  statementFundingAccount,
  statementFundingAmount,
  statementFundingLimit,
  statementRefundShare,
} from '../field-contract'
import type { StatementPostingField } from '../field-contract'

export function reviewPosting(
  f: SubmittedForm,
  choices: {
    kind: ReviewPosting['kind']
    availableDate: string
    timeFilled: boolean
    paidSources: number
    pickedPurchase?: { claim: Pick<Claim, 'id' | 'shares'> }
    hasProjects: boolean
    grouped: boolean
    plan: string
  },
): ReviewPosting | undefined {
  const { kind, availableDate, timeFilled, paidSources, pickedPurchase, hasProjects, grouped, plan } = choices
  if (kind === 'emi-tax') return
  const get = (name: StatementPostingField) => fieldText(f, name)
  const required = (name: StatementPostingField) => {
    const entered = get(name)
    must(entered.trim(), 'Complete all required posting fields before saving.')
    return entered
  }
  const confirm = (fields: readonly StatementPostingField[]) => {
    checkFormFields(f, [field.label, field.time, field.confirmPost, ...fields])
    must(ticked(f, field.confirmPost), 'Confirm the movement before posting it.')
  }
  // The purchase whose figures the form showed is the only one that may be posted against.
  const picked = (purchase: string) => {
    must(purchase === (pickedPurchase?.claim.id ?? ''), 'Review the selected original purchase before saving.')
    return purchase
  }
  const meta = {
    day: availableDate,
    time: required(field.time),
    label: required(field.label),
    ...(timeFilled ? { timeFilled: true as const } : {}),
  }
  if (kind === 'purchase') {
    confirm([field.category, ...(hasProjects ? [field.project] : [])])
    const project = hasProjects ? get(field.project) : ''
    return { ...meta, kind, category: required(field.category), ...(project ? { project } : {}) }
  }
  if (kind === 'fees') {
    confirm([])
    return { ...meta, kind }
  }
  if (kind === 'payment') {
    must(
      Number.isInteger(paidSources) && paidSources > 0 && paidSources <= statementFundingLimit,
      'Confirm the payment funding sources.',
    )
    const sources = Array.from({ length: paidSources }, (_, index) => ({
      account: statementFundingAccount(index),
      amount: statementFundingAmount(index),
    }))
    confirm([field.purchase, ...sources.flatMap(({ account, amount }) => [account, amount])])
    const funding = sources.map(({ account, amount }) => ({
      account: required(account),
      amount: parseMoney(required(amount)),
    }))
    const purchase = picked(get(field.purchase))
    return { ...meta, kind, funding, ...(purchase ? { purchase } : {}) }
  }
  if (kind === 'refund') {
    const shared = pickedPurchase?.claim.shares ?? []
    confirm([
      field.purchase,
      ...(shared.length ? [field.own, ...shared.map((s) => statementRefundShare(s.person))] : []),
    ])
    return {
      ...meta,
      kind,
      purchase: picked(required(field.purchase)),
      ...(shared.length
        ? {
            allocation: {
              own: parseMoney(required(field.own)),
              shares: shared.map(({ person }) => ({
                person,
                amount: parseMoney(required(statementRefundShare(person))),
              })),
            },
          }
        : {}),
    }
  }
  if (kind === 'cashback') {
    confirm([field.purchase])
    const purchase = picked(get(field.purchase))
    return { ...meta, kind, ...(purchase ? { purchase } : {}) }
  }
  if (kind === 'reward-credit') {
    confirm([field.points])
    return { ...meta, kind, points: Number(required(field.points)) }
  }
  confirm([field.installment, field.remaining, ...(!grouped ? emiParts : [])])
  // A blank component is a deliberate zero. A missing control is not.
  const components = grouped
    ? undefined
    : (Object.fromEntries(
        emiParts.map((key) => {
          must(f.data.has(key), 'Complete every installment component field.')
          return [key, parseMoney(get(key) || '0')]
        }),
      ) as unknown as CardComponents)
  const remaining = get(field.remaining).trim() ? parseMoney(get(field.remaining)) : undefined
  must(remaining === undefined || remaining >= 0, "Issuer's remaining principal cannot be negative.")
  return {
    ...meta,
    kind,
    plan,
    installment: required(field.installment),
    ...(components ? { components } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
  }
}
