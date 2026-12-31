import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import { today } from '../../../../domain/core/math'
import { cycleKeys } from '../../../../domain/statements/statement-reconciliation'
import { Field } from '../../../shared/components/panels'
import { useStatementDraft } from './statement-drafts'
import { day } from './review-labels'
import { readStatementCycle } from '../field-contract'
import { errorText } from '../../../shared/core/errors'
import { submittedForm } from '../../../shared/forms/form-data'
import type { Save } from './review-labels'
import { Button } from '../../../shared/components/button'
import { DateInput, Tick } from '../../../shared/components/inputs'

export function CycleForm({
  view,
  disabled,
  confirm,
  cancel,
}: {
  view: ReviewView
  disabled: boolean
  confirm: Save
  cancel?: () => void
}) {
  const [checked, setChecked] = useState(false)
  const [problem, setProblem] = useState('')
  const m = view.source.data.period
  const [draft, setDraft] = useStatementDraft<Partial<Record<(typeof cycleKeys)[number], string>>>('cycle', 'dates', {})
  const action = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (disabled || !checked) return
    try {
      const cycle = readStatementCycle(submittedForm(e.currentTarget))
      setProblem('')
      await confirm({ type: 'cycle', cycle }, 'Billing cycle confirmed. No money moved.')
    } catch (err) {
      setProblem(errorText(err))
    }
  }
  return (
    <section className="review-section">
      <header className="review-section-head">
        <span className="review-step">01</span>
        <div>
          <h3>Confirm billing dates</h3>
          <p>Confirm the dates from the original. A generation date is not a closing date.</p>
        </div>
      </header>
      {!!view.review?.origins.length && (
        <p className="caption">
          If the dates were wrong, take back any still-active posting created from this source before changing the
          cycle.
        </p>
      )}
      {m.statementDate && (
        <p className="caption">Source generation date: {day(m.statementDate)}. This is kept separately.</p>
      )}
      <form autoComplete="off" onSubmit={action} className="review-cycle-form">
        <div className="review-date-grid">
          {cycleKeys.map((k, i) => (
            <Field
              key={k}
              label={['Cycle starts', 'Cycle closes', 'Payment due date'][i]}
              hint={
                m[k]
                  ? m.yearDerived?.includes(k)
                    ? 'Read from source; year derived'
                    : 'Read from source'
                  : 'Not read. Enter the issuer’s date.'
              }
            >
              <DateInput
                name={k}
                value={m[k] ?? draft[k] ?? view.review?.cycle[k] ?? ''}
                readOnly={Boolean(m[k])}
                min="1900-01-01"
                max={k === 'due' ? '2199-12-31' : today()}
                required
                disabled={disabled}
                onChange={(event) => {
                  setDraft({ ...draft, [k]: event.target.value })
                  setChecked(false)
                }}
              />
            </Field>
          ))}
        </div>
        <Tick checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={disabled}>
          I checked the card and these billing dates against the issuer’s statement.
        </Tick>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <div className="form-actions">
          {cancel && <Button onClick={cancel}>Cancel</Button>}
          <Button type="submit" tone="primary" disabled={!checked || disabled}>
            Confirm cycle
          </Button>
        </div>
      </form>
    </section>
  )
}
