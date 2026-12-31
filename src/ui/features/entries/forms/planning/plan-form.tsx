import { entryField } from '../../field-contract'
import { useState } from 'react'
import type { EntryLink } from '../../fields/entry-link'
import { requirePurchaseSelection, useCurrentLink } from '../../fields/entry-link'
import { CardFields } from '../../fields/card-fields'
import { ownAccounts } from '../../../../shared/core/arrange'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts, Amount, peopleOpts, Rows } from '../../fields/form-fields'
import { NameField, LinkedPurchase, ProjectField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { planCommand } from '../../commands/repayments'
import { DateInput, NumberInput, Select, Tick } from '../../../../shared/components/inputs'

export function PlanForm({ form, label }: { form: FormProps<Extract<FormRequest, { kind: 'plan' }>>; label: string }) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label)
  const [cardMode, setCardMode] = useState(false)
  const [certainty, setCertainty] = useState<'estimated' | 'exact'>('exact')
  const [pickedLink, setEntryLink] = useState<EntryLink>({ kind: 'none' })
  const purchaseLink = useCurrentLink(pickedLink, p)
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
      title="New repayment plan"
      ready={true}
      action="Save plan"
      saved="Repayment plan saved"
      command={(f) => {
        requirePurchaseSelection(f, purchaseLink, req.purchase)
        return planCommand(f, base, cardMode, certainty, req.purchase)
      }}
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
            <Select value={certainty} onChange={(e) => setCertainty(e.target.value as typeof certainty)}>
              <option value="exact">Exact lender schedule</option>
              <option value="estimated">Estimate from totals</option>
            </Select>
          </Field>
          <ProjectField projectOpts={projectOpts} initial={req.project} />
          <Field label="Friend attribution (optional)">
            <Picker name={entryField.person} initial={req.person} required={false} items={peopleOpts(data.accounts)} />
          </Field>
          <Tick wide checked={cardMode} onChange={(e) => setCardMode(e.target.checked)}>
            Indian credit-card EMI with issuer statement postings
          </Tick>
          <LinkedPurchase
            purchase={req.purchase}
            selection={purchaseLink}
            selectPurchase={setEntryLink}
            recent={data.recent}
            mandatory={cardMode}
          />
          {cardMode ? (
            <CardFields day={formDate} />
          ) : (
            <>
              <Tick wide name={entryField.noCost}>
                No-cost label for an existing schedule
              </Tick>
              <Amount label="Interest offset / subsidy (₹)" name={entryField.subsidy} initial={0} required={false} />
            </>
          )}
          {certainty === 'exact' ? (
            <Rows day={formDate} card={cardMode} />
          ) : (
            <>
              <Field label="Instalments">
                <NumberInput name={entryField.count} min={1} max={360} defaultValue={6} required />
              </Field>
              <Field label="First due">
                <DateInput name={entryField.first} defaultValue={formDate} required />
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
