import { useLayoutEffect, useRef, useState } from 'react'
import { rupees } from '../../../../../domain/core/math'
import type { EntryMode, EntryRequest } from '../../../../shared/core/types'
import { entryAmountError } from '../../fields/entry-amount'
import { entryField } from '../../field-contract'
import type { EntryField } from '../../field-contract'
import { keepDraft, rowDraft, amountSlot, fillDraft, savedCustomTitle } from '../form-draft'
import type { Draft } from '../form-draft'
import type { RowDraft } from '../../fields/form-fields'
import { useAmountKeypad } from './use-amount-keypad'

/** What has been typed, kept across changes of entry type. */
export function useEntryDraft(kind: EntryRequest['kind'], mode: EntryMode, setMode: (mode: EntryMode) => void) {
  const [typedAmount, setTypedAmount] = useState<string>(),
    [amountProblem, setAmountProblem] = useState('')
  const amountInput = useRef<HTMLInputElement>(null),
    formRef = useRef<HTMLFormElement>(null)
  const { restoreKeypad, ...keypad } = useAmountKeypad(mode, amountInput, formRef)
  function changeAmount(raw: string) {
    setTypedAmount(raw)
    const message = entryAmountError(raw, mode)
    amountInput.current?.setCustomValidity(message)
    if (amountProblem) setAmountProblem(message)
  }
  /** Shows the form's own value again, as if nothing had been typed. */
  function resetAmount(value?: number) {
    const raw = value === undefined ? '' : rupees(value)
    const input = amountInput.current
    if (input) {
      input.value = raw
      input.setCustomValidity(entryAmountError(raw, mode))
    }
    setTypedAmount(undefined)
    setAmountProblem('')
  }
  const [paymentTotal, setPaymentTotal] = useState<number>()
  const draft = useRef<Draft>(new Map()),
    rows = useRef<Record<string, RowDraft[] | undefined>>({})
  /** Changing the type keeps everything typed, also for when it is changed back. */
  const selectMode = (k: EntryMode) => {
    const form = formRef.current
    if (form && k !== mode) {
      keepDraft(form, draft.current, mode)
      if (mode === 'purchase') {
        rows.current.purchase = rowDraft(form, entryField.fundAccount, entryField.fundValue)
        rows.current.shares = rowDraft(form, entryField.sharePerson, entryField.shareValue)
      }
      if (mode === 'card-payment') {
        rows.current.payment = rowDraft(form, entryField.fundAccount, entryField.fundValue)
        if (paymentTotal !== undefined) draft.current.set(entryField.amount, [rupees(paymentTotal)])
      }
      // Nobody typed a holding's own value, and a blank box that nobody touched was not cleared on purpose.
      if (typedAmount === undefined && (mode === 'valuation' || draft.current.get(amountSlot(mode))?.[0] === ''))
        draft.current.delete(amountSlot(mode))
      const kept = draft.current.get(amountSlot(k))?.[0]
      setTypedAmount(kept === undefined ? undefined : String(kept))
    }
    setMode(k)
    setPaymentTotal(undefined)
    setAmountProblem('')
    restoreKeypad()
  }
  useLayoutEffect(() => {
    if (formRef.current && draft.current.size) fillDraft(formRef.current, draft.current, mode)
    const input = amountInput.current
    if (kind === 'entry' && input) input.setCustomValidity(entryAmountError(input.value, mode))
  }, [mode, kind])
  return {
    amountInput,
    amountProblem,
    setAmountProblem,
    typedAmount,
    changeAmount,
    resetAmount,
    paymentTotal,
    setPaymentTotal,
    ...keypad,
    formRef,
    rows,
    draftProject: draft.current.get(entryField.project)?.[0],
    drafted: (field: EntryField) => Boolean(String(draft.current.get(field)?.[0] ?? '').trim()),
    draftCustomTitle: savedCustomTitle(draft.current, mode),
    selectMode,
  }
}
