import { entryField } from '../field-contract'
import { dateName, fmt } from '../../../../domain/math'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { linkCashbackCommand } from '../commands/rewards'

export function LinkCashbackForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'link-cashback' }>>
  label: string
}) {
  const { p, req } = form
  const title = 'Link existing cashback'
  const base = { ...useFormBase(p, title), day: p.day }

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Link credit"
      saved="Saved to your money book"
      command={(f) => linkCashbackCommand(f, base, req.purchase)}
      footer="On-device records only"
    >
      {' '}
      <>
        <p className="notice wide">
          Link a cashback credit already recorded in Activity. No new money movement will be made.
        </p>
        <Field label="Recent unlinked cashback" wide>
          <select name={entryField.credit}>
            <option value="">Choose or paste a reference…</option>
            {p.data.recent
              .filter((e) => e.kind === 'cashback' && !e.linked)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {dateName(e.day, true)} · {e.label} · {fmt(e.amount)}
                </option>
              ))}
          </select>
        </Field>
        <Field
          label="Existing cashback reference"
          hint="Open the older credit in Activity and copy its reference."
          wide
        >
          <input name={entryField.creditReference} placeholder="Paste reference" />
        </Field>
      </>
    </FormShell>
  )
}
