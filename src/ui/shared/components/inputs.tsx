import type { ComponentPropsWithRef } from 'react'

// Every box, list and tick in the app is one of these, so a new look is one change here.
type InputProps = Omit<ComponentPropsWithRef<'input'>, 'type'>

export const TextInput = (props: InputProps & { type?: 'search' }) => <input {...props} />
/** Amounts, rates and other figures typed with a decimal point. */
export const DecimalInput = (props: InputProps) => <input inputMode="decimal" {...props} />
/** Whole numbers: counts, points and days. */
export const NumberInput = (props: InputProps) => <input {...props} type="number" />
export const DateInput = ({ type = 'date', ...props }: InputProps & { type?: 'date' | 'month' }) => (
  <input {...props} type={type} />
)
export const TimeInput = (props: InputProps) => <input {...props} type="time" />
export const PasswordInput = (props: InputProps) => <input {...props} type="password" />
export const FileInput = (props: InputProps) => <input {...props} type="file" />
export const RadioInput = (props: InputProps) => <input {...props} type="radio" />
export const Select = (props: ComponentPropsWithRef<'select'>) => <select {...props} />
export const TextArea = (props: ComponentPropsWithRef<'textarea'>) => <textarea {...props} />

/** A tick box and its words. */
export const Tick = ({ children, wide = false, ...props }: InputProps & { wide?: boolean }) => (
  <label className={wide ? 'check wide' : 'check'}>
    <input {...props} type="checkbox" /> <span>{children}</span>
  </label>
)
