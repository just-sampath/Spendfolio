import { typedMoney } from '../../fields/entry-amount'
import { entryField, listed } from '../../field-contract'
import { useRef, useState } from 'react'
import type { Kind } from '../../../../../domain/core/model'
import { holdingKinds } from '../../../../../domain/core/model'
import { fmt, localTime } from '../../../../../domain/core/math'
import { OwedCheck, owes, signHint } from '../../fields/owed-check'
import { accountLabels } from '../../../../shared/core/labels'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Amount } from '../../fields/form-fields'
import { NameField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { accountCommand } from '../../commands/records'
import { DateInput, NumberInput, Select, TextInput, Tick, TimeInput } from '../../../../shared/components/inputs'

export function AccountForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'account' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const a = data.accounts.find((a) => a.id === req.id)
  const [accountKind, setAccountKind] = useState<Kind>(a?.kind ?? req.entryKind ?? 'bank')
  const [openingText, setOpeningText] = useState('')
  const amountInput = useRef<HTMLInputElement>(null)
  const formDate = base.day
  const noun =
    accountKind === 'card'
      ? 'card'
      : accountKind === 'person'
        ? 'person'
        : holdingKinds.includes(accountKind)
          ? 'holding account'
          : 'account'

  return (
    <FormShell
      form={form}
      title={(req.id ? 'Edit ' : 'New ') + noun}
      ready={true}
      action={'Save ' + noun}
      saved={noun[0].toUpperCase() + noun.slice(1) + ' saved'}
      command={(f) => accountCommand(f, base, accountKind, a)}
    >
      {
        <>
          <NameField initial={a?.name} />
          <Field label="Account type">
            {a ? (
              <TextInput value={accountLabels[a.kind]} disabled />
            ) : (
              <Select
                className="account-kind-select"
                value={accountKind}
                onChange={(e) =>
                  setAccountKind(listed(accountLabels).find((kind) => kind === e.target.value) ?? accountKind)
                }
              >
                {(
                  [
                    ['Day-to-day', ['bank', 'wallet', 'cash']],
                    ['Credit & people', ['card', 'loan', 'person']],
                    ['Holdings', ['investment', 'fd', 'insurance']],
                  ] as [string, Kind[]][]
                ).map(([label, kinds]) => (
                  <optgroup key={label} label={label}>
                    {kinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {accountLabels[kind]}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          {!a ? (
            <>
              <Amount
                label="Opening balance (₹)"
                name={entryField.opening}
                initial={0}
                suffix={
                  owes(accountKind)
                    ? signHint
                    : accountKind === 'person'
                      ? 'What they owe you. Use a minus sign for what you owe them.'
                      : 'Use a minus sign if it is overdrawn.'
                }
                onValue={setOpeningText}
                inputRef={amountInput}
              />
              <OwedCheck
                kind={accountKind}
                value={typedMoney(openingText)}
                flip={(text) => {
                  if (amountInput.current) amountInput.current.value = text
                  setOpeningText(text)
                }}
              />
            </>
          ) : (
            <Field label="Current balance">
              <TextInput value={fmt(a.balance)} disabled />
            </Field>
          )}
          <Field label="Institution (optional)">
            <TextInput name={entryField.institution} defaultValue={a?.institution} maxLength={100} />
          </Field>
          <Field label="Last four digits (optional)">
            <TextInput
              name={entryField.lastfour}
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              defaultValue={a?.lastFour}
            />
          </Field>
          {accountKind === 'card' && (
            <>
              <Amount label="Credit limit (₹)" name={entryField.limit} initial={a?.limit} />
              <Field label="Typical cycle day">
                <NumberInput name={entryField.cycle} min={1} max={31} defaultValue={a?.cycleDay} />
              </Field>
              <Field label="Typical due day">
                <NumberInput name={entryField.due} min={1} max={31} defaultValue={a?.dueDay} />
              </Field>
            </>
          )}
          {a && (
            <Tick wide name={entryField.archived} defaultChecked={a.archived}>
              Archive account (only when all balances and obligations are resolved)
            </Tick>
          )}
          {!a && (
            <>
              <Field
                label="Opening balance date"
                hint={
                  accountKind === 'card'
                    ? 'To import statements for this card, use the day before the first one starts, with the balance on that day.'
                    : undefined
                }
              >
                <DateInput name={entryField.day} max={p.day} required defaultValue={formDate} />
              </Field>
              <Field label="Time">
                <TimeInput name={entryField.time} required defaultValue={localTime()} />
              </Field>
            </>
          )}
        </>
      }
    </FormShell>
  )
}
