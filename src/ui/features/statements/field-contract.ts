import { must } from '../../../domain/core/math'
import { cycleKeys, emiParts } from '../../../domain/statements/statement-reconciliation'
import type { ReviewCycle } from '../../../domain/statements/statement-reconciliation'
import { checkFormFields, fieldText } from '../../shared/forms/form-data'
import type { SubmittedForm } from '../../shared/forms/form-data'

export const statementField = {
  label: 'label',
  time: 'time',
  category: 'category',
  project: 'project',
  purchase: 'purchase',
  own: 'own',
  points: 'points',
  installment: 'installment',
  remaining: 'remaining',
  confirmPost: 'confirm-post',
  candidate: 'review-candidate',
  password: 'pdf-password',
} as const

export const statementFundingLimit = 30
export const statementFundingAccount = (index: number) => ('fund-account-' + index) as StatementFundingAccount
export const statementFundingAmount = (index: number) => ('fund-amount-' + index) as StatementFundingAmount
export const statementRefundShare = (person: string) => ('refund-share:' + person) as StatementRefundShare

type StatementFundingAccount = `fund-account-${number}`
type StatementFundingAmount = `fund-amount-${number}`
type StatementRefundShare = `refund-share:${string}`

export type StatementPostingField =
  | Exclude<(typeof statementField)[keyof typeof statementField], 'review-candidate' | 'pdf-password'>
  | (typeof emiParts)[number]
  | StatementFundingAccount
  | StatementFundingAmount
  | StatementRefundShare

export const statementRefundDraft = (purchase: string, field: typeof statementField.own | StatementRefundShare) =>
  ('refund:' + purchase + ':' + field) as StatementRefundDraft
export const statementInstallmentDraft = (plan: string) => ('installment:' + plan) as StatementInstallmentDraft

type StatementRefundDraft = `refund:${string}:${typeof statementField.own | StatementRefundShare}`
type StatementInstallmentDraft = `installment:${string}`

const draftable = [
  statementField.label,
  statementField.category,
  statementField.project,
  statementField.points,
  statementField.remaining,
  ...emiParts,
] as const
export type StatementDraftField =
  | (typeof draftable)[number]
  | StatementFundingAccount
  | StatementFundingAmount
  | StatementRefundDraft
  | StatementInstallmentDraft

export function isStatementDraftField(name: string): name is StatementDraftField {
  return (
    (draftable as readonly string[]).includes(name) ||
    /^fund-(?:account|amount)-\d+$/.test(name) ||
    /^(?:refund:.+:(?:own|refund-share:.+)|installment:.*)$/.test(name)
  )
}

export function readStatementCycle(form: SubmittedForm): ReviewCycle {
  checkFormFields(form, cycleKeys)
  const [start, close, due] = cycleKeys.map((field) => fieldText(form, field))
  must(start && close && due, 'Complete all three billing dates before confirming.')
  return { start, close, due }
}
