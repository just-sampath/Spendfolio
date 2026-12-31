import { cloneElement, createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import type { AriaAttributes, FormEvent, ReactElement } from 'react'

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type FeedbackProps = Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> & { required?: boolean }

export const InlineValidation = createContext<{ mode: string } | undefined>(undefined)

function isControl(field: EventTarget): field is Control {
  return field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement
}

/** Keep browser constraints and the native controls. Replace only their presentation. */
export function useConstraintFeedback(props: FeedbackProps = {}) {
  const scope = useContext(InlineValidation)
  const id = useId()
  const [failure, setFailure] = useState<{ scope: typeof scope; message: string; missing: boolean }>()
  const message =
    failure && failure.scope === scope && !(failure.missing && props.required === false) ? failure.message : undefined
  if (!scope) return { attrs: undefined, events: undefined }
  function update(event: FormEvent<HTMLElement>) {
    if (isControl(event.target)) {
      setFailure({
        scope,
        message: constraintMessage(event.target),
        missing: event.target.validity.valueMissing,
      })
    }
  }
  return {
    attrs: {
      'aria-invalid': message ? true : props['aria-invalid'],
      'aria-describedby': message
        ? [props['aria-describedby'], id].filter(Boolean).join(' ')
        : props['aria-describedby'],
    },
    events: {
      onInput: message ? update : undefined,
      onChange: message ? update : undefined,
      onInvalid: update,
    },
    feedback: message && (
      <small className="field-error" id={id}>
        {message}
      </small>
    ),
  }
}

/** An already-labelled control inside a repeated row, not under a Field label. */
export function FeedbackField({ children, className }: { children: ReactElement<FeedbackProps>; className?: string }) {
  const { attrs, events, feedback } = useConstraintFeedback(children.props)
  return (
    <div className={className} {...events}>
      {cloneElement(children, attrs)}
      {feedback}
    </div>
  )
}

function constraintMessage(control: Control) {
  const { validity, validationMessage } = control
  if (validity.valid || !control.willValidate) return ''
  if (validity.customError) return validationMessage
  if (validity.valueMissing) {
    if (control instanceof HTMLSelectElement) return 'Choose an option.'
    if (control instanceof HTMLInputElement) {
      if (control.type === 'checkbox') return 'Confirm this to continue.'
      if (control.type === 'date') return 'Enter a date.'
      if (control.type === 'time') return 'Enter a time.'
      if (control.inputMode === 'decimal') return 'Enter an amount.'
    }
    return 'Fill in this field.'
  }
  return validationMessage || 'Check this field.'
}

/** One attempted submit can raise an invalid event for several controls. Focus
 * the first in form order, not the last, once all field messages are rendered. */
export function useInvalidFocus() {
  const frame = useRef<number | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    },
    [],
  )
  function focusInvalid(event: FormEvent<HTMLFormElement>) {
    const field = event.target
    if (!isControl(field)) return
    event.preventDefault()
    for (let parent = field.parentElement; parent && parent !== event.currentTarget; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true
    }
    if (frame.current !== undefined) return
    setAttempt((n) => n + 1)
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined
      if (field.isConnected && field.willValidate && !field.validity.valid) field.focus()
    })
  }
  return { focusInvalid, attempt }
}
