import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import type { EntryMode } from '../../../../shared/core/types'

/** Whether the amount is typed on the form's own keypad or on the device keyboard. */
export function useAmountKeypad(
  mode: EntryMode,
  amountInput: RefObject<HTMLInputElement | null>,
  formRef: RefObject<HTMLFormElement | null>,
) {
  const [amountMethod, setAmountMethod] = useState<'keypad' | 'keyboard'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 'keypad' : 'keyboard',
  )
  const [keypadOpen, setKeypadOpen] = useState(amountMethod === 'keypad')
  function showKeypad() {
    setAmountMethod('keypad')
    setKeypadOpen(true)
    const input = amountInput.current
    if (input) input.inputMode = 'none'
    // This explicit action dismisses a keyboard left open by another field.
    if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)
      document.activeElement.blur()
  }
  function useDeviceKeyboard() {
    setAmountMethod('keyboard')
    setKeypadOpen(false)
    const input = amountInput.current
    if (input) {
      // Set synchronously within the user's tap before asking the platform to open its keyboard.
      input.inputMode = 'decimal'
      input.focus()
    }
  }
  // The open keypad leaves little room on a phone held sideways, so keep the amount in what is left.
  useEffect(() => {
    const input = amountInput.current
    const page = formRef.current?.querySelector('.entry-tape')
    if (!keypadOpen || !input || !page) return
    const observer = new ResizeObserver(() => input.scrollIntoView({ block: 'nearest' }))
    observer.observe(page)
    return () => observer.disconnect()
  }, [mode, keypadOpen, amountInput, formRef])
  /** A change of entry type opens the keypad again for someone who uses it. */
  const restoreKeypad = () => setKeypadOpen(amountMethod === 'keypad')
  return { amountMethod, keypadOpen, setKeypadOpen, showKeypad, useDeviceKeyboard, restoreKeypad }
}
