import { dateName } from '../../../domain/core/math'

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
/** What a message is worked out from, so that a test needs no browser. */
export type CheckedControl = Pick<Control, 'type' | 'validationMessage'> & {
  validity: Partial<ValidityState>
  inputMode?: string
  pattern?: string
  min?: string
  max?: string
  step?: string
  minLength?: number
  maxLength?: number
}

const missing: Record<string, string> = {
  checkbox: 'Tick this to continue.',
  radio: 'Choose one.',
  'select-one': 'Choose one from the list.',
  file: 'Choose a file.',
  date: 'Enter a date.',
  month: 'Enter a month.',
  time: 'Enter a time.',
  number: 'Enter a number.',
  password: 'Enter the passphrase.',
}
/** A form's own message comes first, then the most basic thing that is wrong. */
export function fieldMessage(control: CheckedControl): string {
  const { type, validity } = control
  // The entry form's own keypad turns the phone's keyboard off with `none`.
  const amount = Boolean(control.pattern) && ['decimal', 'none'].includes(control.inputMode ?? '')
  if (validity.customError) return control.validationMessage
  if (validity.badInput) return type === 'number' ? 'Enter a number.' : `Enter the whole ${type}.`
  if (validity.valueMissing)
    return (
      missing[type] ??
      (amount ? 'Enter an amount.' : control.inputMode === 'decimal' ? 'Enter a number.' : 'Fill this in.')
    )
  if (validity.patternMismatch) {
    if (amount) return 'Enter an amount like 1,250.50.'
    return (control.maxLength ?? 0) > 0 ? `Enter ${control.maxLength} digits.` : control.validationMessage
  }
  if (validity.tooShort) return `Use at least ${control.minLength} characters.`
  const limit = (value = '') => (type === 'date' ? dateName(value, true) : value)
  if (validity.rangeUnderflow)
    return type === 'date' ? `Choose ${limit(control.min)} or later.` : `Enter ${limit(control.min)} or more.`
  if (validity.rangeOverflow)
    return type === 'date' ? `Choose ${limit(control.max)} or earlier.` : `Enter ${limit(control.max)} or less.`
  if (validity.stepMismatch)
    return Number(control.step || 1) % 1 ? 'Enter a number with fewer decimal places.' : 'Enter a whole number.'
  return control.validationMessage
}

const sameChoice = (one: Control, other: Control) =>
  one.type === 'radio' && other.type === 'radio' && one.name === other.name && one.form === other.form
const modeOf = (control: Control) => control.form?.dataset.mode ?? ''

/** Writes the app's own message under each field that stops a save, in place of the browser's bubble.
 * One listener serves every form, so a new field needs nothing. The checks stay the browser's own.
 * A form that becomes another one in place says which it is in `data-mode`, and its messages go when that changes. */
export function showFieldMessages(root: Document) {
  const shown = new Map<Control, HTMLElement>()
  let first: Control | undefined
  let messages = 0
  const describe = (control: Control, id: string, add: boolean) => {
    const others = (control.getAttribute('aria-describedby') ?? '').split(' ').filter((part) => part && part !== id)
    const ids = add ? [...others, id] : others
    if (ids.length) control.setAttribute('aria-describedby', ids.join(' '))
    else control.removeAttribute('aria-describedby')
  }
  const refuse = (event: Event) => {
    const control = event.target as Control
    event.preventDefault()
    for (let part = control.parentElement; part; part = part.parentElement)
      if (part instanceof HTMLDetailsElement) part.open = true
    // The browser refuses every option of a choice, and the choice needs one message.
    const choice = [...shown.keys()].find((other) => sameChoice(other, control))
    let message = shown.get(choice ?? control)
    if (!message?.isConnected) {
      message = root.createElement('small')
      message.className = 'field-error'
      message.id = 'field-error-' + ++messages
      const group = control.type === 'radio' && control.closest('fieldset')
      if (group) group.append(message)
      else (control.closest('.check') ?? control).after(message)
    }
    shown.set(control, message)
    message.dataset.mode = modeOf(control)
    message.textContent = fieldMessage(control)
    control.setAttribute('aria-invalid', 'true')
    describe(control, message.id, true)
    // Every field of the form is refused in one go, in the order they are drawn.
    if (!first)
      requestAnimationFrame(() => {
        first?.focus()
        first = undefined
      })
    first ??= control
  }
  // After React has drawn the answer to an event, a corrected field loses its message.
  const recheck = () => {
    if (shown.size)
      requestAnimationFrame(() => {
        for (const [control, message] of shown) {
          const asked = control.isConnected && message.dataset.mode === modeOf(control)
          if (asked && control.willValidate && !control.validity.valid) {
            message.textContent = fieldMessage(control)
            // A hint that came or went with the change has written over the link to the message.
            describe(control, message.id, true)
            continue
          }
          message.remove()
          control.removeAttribute('aria-invalid')
          describe(control, message.id, false)
          shown.delete(control)
        }
      })
  }
  root.addEventListener('invalid', refuse, true)
  for (const change of ['input', 'change', 'click']) root.addEventListener(change, recheck)
}
