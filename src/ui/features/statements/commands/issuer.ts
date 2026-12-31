import type { CardComponents, Installment, Plan } from '../../../../domain/core/model'
import { statementInstallmentLabel } from '../../../../domain/statements/statement-emi'
import type { IssuerPlanInput } from '../../../../domain/statements/statement-emi'
import type { ReviewRowRef } from '../../../../domain/statements/statement-reconciliation'
import type { InstallmentAction, StatementSessionAction } from '../../../../domain/statements/statement-session'

type PlanInstallment = { plan: Plan; installment: Installment }

/** What an actual installment records, on a plan already in the book or one brought in. */
export function installmentPosting({
  refs,
  actual,
  time,
  filled,
  remaining,
}: {
  refs: ReviewRowRef[]
  actual: CardComponents
  time: string
  filled: boolean
  remaining?: number
}): InstallmentAction {
  // Lines that are printed separately carry their own amounts.
  const group = refs.some((ref) => ref.component !== undefined)
  return {
    rows: refs,
    time,
    ...(filled ? { timeFilled: true as const } : {}),
    ...(!group ? { components: actual } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
  }
}
export function installmentAction(
  { plan, installment, index }: PlanInstallment & { index: number },
  day: string,
  { rows, ...billed }: InstallmentAction,
): StatementSessionAction {
  return {
    type: 'review',
    action: {
      type: 'post',
      rows,
      posting: {
        kind: 'emi',
        day,
        label: statementInstallmentLabel(plan.name, index),
        plan: plan.id,
        installment: installment.id,
        ...billed,
      },
    },
  }
}
export const adoptAction = (terms: IssuerPlanInput, posting: InstallmentAction): StatementSessionAction => ({
  type: 'adopt',
  terms,
  posting,
  openingChecked: true,
})
export function convertAction({
  row,
  purchase,
  terms,
  time,
  filled,
  first,
}: {
  row: string
  purchase: string
  terms: IssuerPlanInput
  time: string
  filled: boolean
  /** The first installment, when this statement bills it. */
  first?: { refs: ReviewRowRef[]; printed: { time: string; timeFilled?: true }; components?: CardComponents }
}): StatementSessionAction {
  return {
    type: 'convert',
    row,
    purchase,
    terms,
    time,
    ...(filled ? { timeFilled: true as const } : {}),
    ...(first
      ? {
          posting: {
            rows: first.refs,
            ...first.printed,
            ...(first.components ? { components: first.components } : {}),
          },
        }
      : {}),
  }
}
export function taxAction({
  row,
  day,
  time,
  filled,
  earlier,
}: {
  row: string
  day: string
  time: string
  filled: boolean
  /** The earlier installment whose interest was taxed, when it is in the book. */
  earlier?: PlanInstallment
}): StatementSessionAction {
  return {
    type: 'review',
    action: {
      type: 'post',
      rows: [{ row }],
      posting: {
        kind: 'emi-tax',
        day,
        time,
        ...(filled ? { timeFilled: true as const } : {}),
        label: 'Issuer GST on EMI interest',
        ...(earlier ? { plan: earlier.plan.id, installment: earlier.installment.id } : {}),
      },
    },
  }
}
