import { useId } from 'react'
import type { ReactNode, Ref } from 'react'
import { rupees } from '../../../domain/core/math'
import { Field } from './panels'
import { DecimalInput, Select } from './inputs'

const opc = (amount: number | undefined) => (amount !== undefined ? rupees(amount) : '')
export const amountInputProps = {
  inputMode: 'decimal' as const,
  placeholder: '0.00',
  pattern: '-?[0-9,]+([.][0-9]{1,2})?',
}

export const optionBlank = <option value="">Choose…</option>
export function NativePicker<Name extends string>({
  items,
  name,
  initial = '',
  selected,
  required = true,
  onPick,
  ...access
}: {
  items: ReactNode
  name: Name
  initial?: string
  selected?: string
  required?: boolean
  onPick?: (value: string) => void
  id?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-label'?: string
}) {
  return (
    <Select
      className="native-picker"
      {...access}
      name={name}
      {...(selected === undefined ? { defaultValue: initial } : { value: selected, 'data-live': '' })}
      required={required}
      onChange={onPick && ((e) => onPick(e.target.value))}
    >
      {required ? optionBlank : <option value="">None</option>}
      {items}
    </Select>
  )
}

export function NativeAmount<Name extends string>({
  label,
  name,
  initial,
  required = true,
  suffix,
  prominent = false,
  onValue,
  inputRef,
  inputMode = amountInputProps.inputMode,
  error,
}: {
  label: string
  name: Name
  initial?: number
  required?: boolean
  suffix?: string
  prominent?: boolean
  onValue?: (raw: string) => void
  inputRef?: Ref<HTMLInputElement>
  inputMode?: 'decimal' | 'none'
  error?: string
}) {
  const id = useId()
  const input = (
    <DecimalInput
      ref={inputRef}
      name={name}
      {...amountInputProps}
      inputMode={inputMode}
      placeholder={prominent ? '—' : amountInputProps.placeholder}
      defaultValue={opc(initial)}
      required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? id : undefined}
      onInput={(e) => onValue?.(e.currentTarget.value)}
    />
  )
  const field = (
    <Field label={label} hint={suffix}>
      {input}
    </Field>
  )
  return prominent ? (
    <div className="fast-amount wide">
      {field}
      {error && (
        <p className="field-error" id={id} role="alert">
          {error}
        </p>
      )}
    </div>
  ) : (
    field
  )
}
