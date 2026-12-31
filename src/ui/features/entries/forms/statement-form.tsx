import { entryField } from '../field-contract'
import { useState } from 'react'
import { Field } from '../../../shared/components/panels'
import { ClosingDateEffect, ReleasedFromBill } from '../entry-parts'
import type { FormRequest, ScreenProps } from '../../../shared/types'
import { accOpts, Amount, optionBlank } from '../form-fields'
import { NameField } from './fields'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { WithdrawStatement } from './withdraw-statement'
import { statementCommand } from '../commands/records'

export function StatementForm({
  inspect,
  form,
  label,
}: {
  inspect: ScreenProps['inspect']
  form: FormProps<Extract<FormRequest, { kind: 'statement' }>>
  label: string
}) {
  const { p, req, after, beginSave } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const statement = data.statements.find((x) => x.id === req.id)
  const [selectedCard, setCard] = useState(req.account ?? '')
  const [closing, setClosing] = useState<string>()
  const cards = data.accounts.filter((a) => a.kind === 'card')
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => statementCommand(f, base, selectedCard)}
    >
      {
        <>
          <NameField initial={statement?.name ?? 'Monthly statement'} />
          <Field
            label="Card"
            hint={statement ? 'To move it to another card, withdraw it and add it there.' : undefined}
          >
            <select
              value={selectedCard}
              required
              disabled={Boolean(statement)}
              onChange={(e) => setCard(e.target.value)}
            >
              {optionBlank}
              {accOpts(cards)}
            </select>
          </Field>
          <Field label="Period start">
            <input type="date" name={entryField.start} required defaultValue={statement?.start ?? p.month + '-01'} />
          </Field>
          <Field label="Closing date">
            <input
              type="date"
              name={entryField.close}
              required
              defaultValue={statement?.close ?? formDate}
              onChange={(e) => setClosing(e.target.value)}
            />
          </Field>
          <Field label="Due date">
            <input type="date" name={entryField.due} required defaultValue={statement?.due} />
          </Field>
          <Amount label="Total due (₹)" name={entryField.amount} initial={statement?.total} />
          <Amount label="Minimum due (₹)" name={entryField.minimum} initial={statement?.minimum ?? 0} />
          <label className="check wide">
            <input type="checkbox" name={entryField.rounding} defaultChecked={statement?.rounding} /> Post
            issuer-confirmed rounding
          </label>
          <p className="notice wide">
            Explicit confirmation posts a separate signed paise adjustment up to ₹1 at the closing date. Larger
            differences remain unreconciled.
          </p>
          {statement && (
            <>
              <p className="caption wide">
                You can correct the dates too. Payments and credits are counted again from the corrected closing date.
              </p>
              {closing && (
                <ClosingDateEffect
                  ledger={p.ledger}
                  rev={p.rev}
                  voided={p.data.voided}
                  bill={statement}
                  closing={closing}
                />
              )}
              <ReleasedFromBill inspect={inspect} p={p} bill={statement} />
              <WithdrawStatement
                ledger={p.ledger}
                day={p.day}
                statement={statement}
                after={after}
                beginSave={beginSave}
              />
            </>
          )}
        </>
      }
    </FormShell>
  )
}
