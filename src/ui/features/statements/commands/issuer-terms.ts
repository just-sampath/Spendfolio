import { parseMoney, rupees } from '../../../../domain/core/math'
import type { CardComponents } from '../../../../domain/core/model'
import type { InstallmentEvidence, IssuerPlanInput } from '../../../../domain/statements/statement-emi'
import { emiParts } from '../../../../domain/statements/statement-reconciliation'
import type { EmiPart } from '../../../../domain/statements/statement-reconciliation'
import { confirmedIssuerPlan, validIssuerTerms } from '../../../../domain/statements/statement-emi'
import { expectedRow } from '../../../../domain/cards/card-emi'

export type CashText = Record<EmiPart, string>
export type DraftTerms = {
  name: string
  booked: string
  first: string
  months: string
  rate: string
  fee: string
  tax: string
}
export const textOf = (money: CardComponents): CashText =>
  Object.fromEntries(emiParts.map((k) => [k, rupees(money[k])])) as CashText
export const partValue = (raw: CashText) => {
  try {
    const x = Object.fromEntries(emiParts.map((k) => [k, parseMoney(raw[k] || '0')])) as unknown as CardComponents
    return emiParts.every((k) => (k === 'adjustment' ? Math.abs(x[k]) <= 100 : x[k] >= 0)) ? x : undefined
  } catch {
    return undefined
  }
}
export const percentage = (text: string) =>
  /^\d{1,3}(?:\.\d{1,2})?$/.test(text.trim()) ? Number(parseMoney(text)) : NaN
export function termsOf(draft: DraftTerms, proof?: InstallmentEvidence) {
  try {
    const reference = proof?.identity ?? proof?.reference
    const t: IssuerPlanInput = {
      name: draft.name.trim(),
      booked: parseMoney(draft.booked),
      first: Number(draft.first),
      months: Number(draft.months),
      rateBps: percentage(draft.rate),
      fee: parseMoney(draft.fee),
      taxBps: percentage(draft.tax),
      ...(reference ? { reference } : {}),
    }
    if (validIssuerTerms(t)) return t
  } catch {
    /* Incomplete drafts never submit */
  }
}
/** What these terms expect for the installment on this statement. Unfinished terms have none. */
export function firstPayment(terms: IssuerPlanInput, card: string, day: string): CardComponents | undefined {
  try {
    return expectedRow(confirmedIssuerPlan(terms, card, day, 'estimate-issuer-plan').installments[0])
  } catch {
    return undefined
  }
}
