import { entryField } from '../field-contract'
import { useState } from 'react'
import type { Entry } from '../../../../domain/model'
import { CardFields } from '../card-fields'
import { ownAccounts } from '../../../shared/arrange'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import { Picker, accOpts, Amount, peopleOpts, Rows } from '../form-fields'
import { NameField, LinkedPurchase, ProjectField } from './fields'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { planCommand } from '../commands/repayments'

export function PlanForm({ form, label }: { form: FormProps<Extract<FormRequest, { kind: 'plan' }>>; label: string }) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label)
  const [cardMode, setCardMode] = useState(false)
  const [certainty, setCertainty] = useState<'estimated' | 'exact'>('exact')
  const [linkedPurchase, setLinkedPurchase] = useState<Entry>(),
    [linkedReference, setLinkedReference] = useState('')
  const own = ownAccounts(data)
  const projectOpts = data.projects.map((s) => (
    <option value={s.id} key={s.id}>
      {s.name}
    </option>
  ))
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => planCommand(f, base, cardMode, certainty, req.purchase)}
    >
      {
        <>
          <NameField />
          <Field label="Card or loan">
            <Picker
              name={entryField.debt}
              initial={req.account}
              items={accOpts(own.filter((a) => a.kind === 'card' || a.kind === 'loan'))}
            />
          </Field>
          <Field label="Schedule source">
            <select value={certainty} onChange={(e) => setCertainty(e.target.value as typeof certainty)}>
              <option value="exact">Exact lender schedule</option>
              <option value="estimated">Estimate from totals</option>
            </select>
          </Field>
          <ProjectField projectOpts={projectOpts} initial={req.project} />
          <Field label="Friend attribution (optional)">
            <Picker name={entryField.person} initial={req.person} required={false} items={peopleOpts(data.accounts)} />
          </Field>
          <label className="check wide">
            <input type="checkbox" checked={cardMode} onChange={(e) => setCardMode(e.target.checked)} /> Indian
            credit-card EMI with issuer statement postings
          </label>
          <LinkedPurchase
            purchase={req.purchase}
            linkedPurchase={linkedPurchase}
            setLinkedPurchase={setLinkedPurchase}
            linkedReference={linkedReference}
            setLinkedReference={setLinkedReference}
            recent={data.recent}
            voided={data.voided}
            mandatory={cardMode}
          />
          {cardMode ? (
            <CardFields day={formDate} />
          ) : (
            <>
              <label className="check wide">
                <input type="checkbox" name={entryField.noCost} /> No-cost label for an existing schedule
              </label>
              <Amount label="Interest offset / subsidy (₹)" name={entryField.subsidy} initial={0} required={false} />
            </>
          )}
          {certainty === 'exact' ? (
            <Rows day={formDate} card={cardMode} />
          ) : (
            <>
              <Field label="Installments">
                <input type="number" name={entryField.count} min={1} max={360} defaultValue={6} required />
              </Field>
              <Field label="First due">
                <input type="date" name={entryField.first} defaultValue={formDate} required />
              </Field>
              {!cardMode && (
                <>
                  <Amount label="Principal total (₹)" name={entryField.principal} />
                  <Amount label="Known interest total (₹)" name={entryField.interest} initial={0} />
                  <Amount label="Known fees total (₹)" name={entryField.fee} initial={0} />
                </>
              )}
              <p className="notice wide">
                This is a forecast, not a payment. Actual lender rows take priority when they post.
              </p>
            </>
          )}
        </>
      }
    </FormShell>
  )
}
