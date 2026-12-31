import type { ChangeEvent } from 'react'
import { billTotal } from '../../../../domain/cards/card-emi'
import { dateName, fmt, sum } from '../../../../domain/core/math'
import type { CardComponents, Plan } from '../../../../domain/core/model'
import { emptyComponents } from '../../../../domain/statements/statement-emi'
import type { InstallmentEvidence, IssuerLoan } from '../../../../domain/statements/statement-emi'
import type { StatementImport, StatementImportRow } from '../../../../domain/statements/statement-import'
import { emiParts, isReviewLink, sourceRow } from '../../../../domain/statements/statement-reconciliation'
import type { EmiPart, ReviewRowRef } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import type { StatementSessionAction } from '../../../../domain/statements/statement-session'
import { defaultStatementPreferences, statementTime } from '../../../../domain/statements/statement-validation'
import { Field } from '../../../shared/components/panels'
import { displayTime } from '../review/review-labels'
import type { CashText, DraftTerms } from '../commands/issuer-terms'
import { partValue } from '../commands/issuer-terms'
import { Button } from '../../../shared/components/button'
import { DateInput, DecimalInput, NumberInput, TextInput, TimeInput } from '../../../shared/components/inputs'

export const partNames: Record<EmiPart, string> = {
  principal: 'Principal',
  interest: 'Interest',
  interestGst: 'GST on interest',
  fee: 'Fee',
  feeGst: 'GST on fee',
  adjustment: 'Issuer rounding',
}
export const date = (d: string) => dateName(d, true)
export const rowTime = (view: ReviewView, row: StatementImportRow) =>
  statementTime(row, view.source) ??
  view.source.reviewed.defaultTime ??
  view.validation?.preferences.missingTime ??
  defaultStatementPreferences.missingTime
export const fieldTime = (view: ReviewView, row: StatementImportRow) => ({
  time: rowTime(view, row),
  ...(!statementTime(row, view.source) ? { timeFilled: true as const } : {}),
})
export const choiceId = (plan: Plan, installment: string) => plan.id + '|' + installment
export const amountFor = (source: StatementImport, refs: ReviewRowRef[]) =>
  sum(refs.map((r) => sourceRow(source, r.row).amount))
export const partsFor = (source: StatementImport, refs: ReviewRowRef[]) =>
  Object.assign(
    emptyComponents(),
    Object.fromEntries(
      refs.flatMap((ref) => (ref.component ? [[ref.component, sourceRow(source, ref.row).amount]] : [])),
    ),
  )
export const used = (view: ReviewView, refs: ReviewRowRef[]) =>
  view.review?.decisions.some((d) => isReviewLink(d) && d.rows.some((r) => refs.some((w) => w.row === r.row)))

export type Props = {
  view: ReviewView
  row: StatementImportRow
  disabled: boolean
  act: (a: StatementSessionAction, notice: string) => Promise<boolean>
}
function TermField({
  term,
  label,
  type = 'decimal',
  locked = false,
  draft,
  update,
  disabled,
}: {
  term: keyof DraftTerms
  label: string
  type?: 'decimal' | 'numeric' | 'text'
  locked?: boolean
  draft: DraftTerms
  update: (d: Partial<DraftTerms>) => void
  disabled: boolean
}) {
  const box = {
    required: true,
    value: draft[term],
    maxLength: term === 'name' ? 100 : 16,
    readOnly: locked,
    disabled,
    onChange: (e: ChangeEvent<HTMLInputElement>) => update({ [term]: e.target.value }),
  }
  return (
    <Field label={label}>
      {type === 'numeric' ? (
        <NumberInput inputMode="numeric" min={1} max={360} step={1} {...box} />
      ) : (
        <TextInput inputMode={type} {...box} />
      )}
    </Field>
  )
}
export function TermsFields({
  draft,
  update,
  disabled,
  proof,
  conversion = false,
  issuerLoan,
}: {
  draft: DraftTerms
  update: (d: Partial<DraftTerms>) => void
  disabled: boolean
  proof?: InstallmentEvidence
  conversion?: boolean
  issuerLoan?: IssuerLoan
}) {
  const shared = { draft, update, disabled }
  return (
    <div className="review-issuer-terms">
      {issuerLoan && (
        <p className="caption">
          The PDF prints {fmt(issuerLoan.original)} originally financed, {fmt(issuerLoan.remaining)} remaining,{' '}
          {issuerLoan.months} installments and {issuerLoan.rateBps / 100}% APR. Confirm which balance was left before
          this installment.
        </p>
      )}
      <TermField {...shared} term="name" label="EMI name" type="text" />
      <div className="review-date-grid two">
        <TermField
          {...shared}
          term="booked"
          label={conversion ? 'Original principal converted (₹)' : 'Unbilled principal before installment (₹)'}
          locked={conversion}
        />
        {!conversion && (
          <TermField
            {...shared}
            term="first"
            label="This installment number"
            type="numeric"
            locked={Boolean(proof?.index)}
          />
        )}
        <TermField
          {...shared}
          term="months"
          label="Total installments"
          type="numeric"
          locked={Boolean(proof?.count || issuerLoan)}
        />
        <TermField {...shared} term="rate" label="Annual interest (%)" />
        <TermField {...shared} term="fee" label="Fee in this schedule (₹)" />
        <TermField {...shared} term="tax" label="GST rate (%)" />
      </div>
    </div>
  )
}
export function SplitFields({
  estimate,
  amount,
  value,
  edit,
  reset,
  disabled,
}: {
  estimate?: CardComponents
  amount: number
  value: CashText
  edit: (k: EmiPart, v: string) => void
  reset: () => void
  disabled: boolean
}) {
  const actual = partValue(value)
  return (
    <div className="review-issuer-split">
      <p className="caption">
        {estimate ? 'Terms estimate: ' + fmt(billTotal(estimate)) + ' · ' : ''}On statement: {fmt(amount)}. Copy the
        actual split from your issuer; the estimate alone does not post anything.
      </p>
      <div className="review-date-grid two">
        {emiParts.map((k) => (
          <Field label={partNames[k] + ' (₹)'} key={k}>
            <DecimalInput
              name={k}
              value={value[k]}
              disabled={disabled}
              onChange={(e) => edit(k, e.target.value)}
              required
            />
          </Field>
        ))}
      </div>
      <div className="review-data-nav">
        <span className="caption" role="status">
          {actual
            ? 'Confirmed split: ' +
              fmt(billTotal(actual)) +
              (billTotal(actual) === amount ? ' · matches the printed amount' : ' · must equal the printed amount')
            : 'Check the component amounts.'}
        </span>
        {estimate && (
          <Button size="compact" disabled={disabled} onClick={reset}>
            Use the latest estimate
          </Button>
        )}
      </div>
    </div>
  )
}
export function Components({ parts }: { parts: CardComponents }) {
  return (
    <div className="review-group-totals">
      {emiParts
        .filter((k) => parts[k] !== 0)
        .map((k) => (
          <span key={k}>
            {partNames[k]} <b>{fmt(parts[k])}</b>
          </span>
        ))}
    </div>
  )
}
export function DateTime({
  row,
  view,
  time,
  filled,
  change,
  disabled,
}: {
  row: StatementImportRow
  view: ReviewView
  time: string
  filled: boolean
  change: (time: string) => void
  disabled: boolean
}) {
  return (
    <div className="review-date-grid two">
      <Field label="Printed transaction date">
        <DateInput value={row.day} readOnly disabled={disabled} />
      </Field>
      <Field
        label="Local transaction time"
        hint={
          filled
            ? displayTime(rowTime(view, row)) + ', filled in'
            : time === '00:00' && statementTime(row, view.source) === '00:00'
              ? '00:00 printed by the issuer'
              : undefined
        }
      >
        <TimeInput value={time} required disabled={disabled} onChange={(e) => change(e.target.value)} />
      </Field>
    </div>
  )
}
