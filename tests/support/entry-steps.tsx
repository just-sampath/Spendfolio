import { useState } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH } from '../../src/data/demo/demo'
import type { Ledger } from '../../src/data/core/repository'
import { useEntryController } from '../../src/ui/features/entries/forms/entry/use-entry-controller'
import type { EntryRequest, ScreenProps, Workspace } from '../../src/ui/shared/core/types'
import type { SubmittedForm } from '../../src/ui/shared/forms/form-data'

const noop = () => {}
export const screen = (ledger: Ledger, data: Workspace, rev: number): ScreenProps => ({
  data,
  ledger,
  month: DEMO_MONTH,
  day: DEMO_DATE,
  demo: true,
  rev,
  todayForAction: () => DEMO_DATE,
  remindersFailed: false,
  navigate: noop,
  open: noop,
  inspect: noop,
  saved: noop,
})

export type EntryState = ReturnType<typeof useEntryController>
/** Runs the entry form's own state without a browser. Each step acts on the state
 * that the step before it left, and the last state is drawn. */
export function entryAfter(
  p: ScreenProps,
  req: EntryRequest,
  steps: ((state: EntryState) => void)[],
  draw: (state: EntryState) => ReactNode = () => null,
) {
  let last: EntryState | undefined
  function Steps() {
    const state = useEntryController({ p, req, after: noop, beginSave: () => noop })
    const [done, setDone] = useState(0)
    if (done < steps.length) {
      steps[done](state)
      setDone(done + 1)
      return null
    }
    last = state
    return <form>{draw(state)}</form>
  }
  const html = renderToStaticMarkup(<Steps />)
  if (!last) throw new Error('The entry form did not settle.')
  return { state: last, html }
}

/** Calls a form's submit handler as its Save button does, with these fields as its controls. */
export async function submitWith(submit: EntryState['submit'], { data, drawn }: SubmittedForm) {
  const RealFormData = globalThis.FormData
  // Only the submit handler's own read of the form is replaced, and it happens at once.
  globalThis.FormData = function () {
    return data
  } as unknown as typeof FormData
  const currentTarget = { elements: [...drawn].flatMap(([name, count]) => Array.from({ length: count }, () => ({ name, matches: () => false }))) }
  let saving
  try {
    saving = submit({ preventDefault: noop, currentTarget } as unknown as Parameters<EntryState['submit']>[0])
  } finally {
    globalThis.FormData = RealFormData
  }
  await saving
}
export const submitEntry = (state: EntryState, fields: SubmittedForm) => submitWith(state.submit, fields)
