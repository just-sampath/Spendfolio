import { fmt } from '../../../../domain/core/math'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { emiParts, rowBindings } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewRowRef } from '../../../../domain/statements/statement-reconciliation'
import { DecimalInput, Select } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import type { ScreenProps } from '../../../shared/core/types'
import { statementField, statementInstallmentDraft } from '../field-contract'
import type { StatementDraftField } from '../field-contract'
import { day, names } from '../review/review-labels'

export function EmiFields({
  plans,
  plan,
  setPlan,
  grouped,
  source,
  refs,
  field,
  disabled,
}: {
  plans: ScreenProps['data']['plans']
  plan: string
  setPlan: (plan: string) => void
  grouped: boolean
  source: StatementImport
  refs: ReviewRowRef[]
  field: (name: StatementDraftField, fallback?: string) => string
  disabled: boolean
}) {
  const installments = plans.find((x) => x.id === plan)?.installments.filter((x) => !x.actual) ?? []
  return (
    <>
      <Field label="Converted card EMI">
        <Select value={plan} onChange={(e) => setPlan(e.target.value)} required disabled={disabled}>
          <option value="">Choose the converted plan</option>
          {plans.map((x) => (
            <option value={x.id} key={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Installment to post">
        <Select
          key={plan}
          name={statementField.installment}
          data-statement-draft={statementInstallmentDraft(plan)}
          defaultValue={field(statementInstallmentDraft(plan))}
          required
          disabled={disabled}
        >
          <option value="">Choose an unposted installment</option>
          {installments.map((x) => (
            <option value={x.id} key={x.id}>
              {day(x.due)}
            </option>
          ))}
        </Select>
      </Field>
      {!grouped ? (
        <>
          <p className="caption">
            Enter the actual split from the issuer. Leave a field blank only if that component was not charged.
          </p>
          <div className="review-date-grid two">
            {emiParts.map((k) => (
              <Field key={k} label={names[k] + ' (₹)'}>
                <DecimalInput
                  name={k}
                  data-statement-draft=""
                  defaultValue={field(k)}
                  disabled={disabled}
                  placeholder="0.00"
                />
              </Field>
            ))}
          </div>
        </>
      ) : (
        <div className="review-group-totals">
          {refs.length <= 24
            ? (() => {
                try {
                  const { components } = rowBindings(source, refs, 'emi')
                  return (
                    components &&
                    emiParts
                      .filter((k) => components[k] !== 0)
                      .map((k) => (
                        <span key={k}>
                          {names[k]} <b>{fmt(components[k])}</b>
                        </span>
                      ))
                  )
                } catch {
                  return 'Check the selected components before posting.'
                }
              })()
            : null}
        </div>
      )}
      <Field label="Issuer's remaining principal (₹), if known">
        <DecimalInput
          name={statementField.remaining}
          data-statement-draft=""
          defaultValue={field(statementField.remaining)}
          disabled={disabled}
        />
      </Field>
    </>
  )
}
