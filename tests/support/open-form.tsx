import { fileURLToPath } from 'node:url'
import * as React from 'react'
import { Children, isValidElement, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Ledger } from '../../src/data/core/repository'
import type { Write } from '../../src/data/core/repository'
import * as reading from '../../src/ui/shared/components/reading'
import Forms from '../../src/ui/features/entries/forms/forms'
import { Modal } from '../../src/ui/shared/components/dialog'
import type { FormRequest, ScreenProps } from '../../src/ui/shared/core/types'
import type { SubmittedForm } from '../../src/ui/shared/forms/form-data'
import { submitWith } from './entry-steps'
import type { EntryState } from './entry-steps'

type Read = (signal: AbortSignal) => Promise<unknown>
const noop = () => {}
const realRead = reading.useRead
/** Set only while `settled` draws, so every other test keeps the real hook. */
let answer: ((id: string, version: unknown, read: Read) => { value?: unknown; loading: boolean }) | undefined
const { mock } = (await import('bun:test' as string)) as {
  mock: { module: (path: string, module: () => unknown) => unknown }
}
const readingPath = fileURLToPath(new URL('../../src/ui/shared/components/reading.tsx', import.meta.url))
await mock.module(readingPath, () => ({
  ...reading,
  useRead: (id: string | undefined, version: unknown, read: Read) =>
    answer
      ? {
          value: undefined,
          loading: false,
          updating: false,
          again: noop,
          ...(id === undefined ? {} : answer(id, version, read)),
        }
      : realRead(id, version, read),
}))

export type Props = Record<string, unknown> & { children?: ReactNode }
export type Drawn = ReactElement<Props>
export type Component = (props: Props) => ReactNode

const { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: internals } = React as unknown as {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown }
}
const keepsState = new Error('This component uses a hook.')
const refuseHooks = new Proxy({}, {
  get() {
    throw keepsState
  },
})
/** What a child component draws. A child with a hook has state of its own, so it stays closed. */
function opened({ type, props }: Drawn): ReactNode {
  if (typeof type !== 'function') return props.children
  const hooks = internals.H
  internals.H = refuseHooks
  try {
    return (type as Component)(props)
  } catch (error) {
    if (error !== keepsState) throw error
    return props.children
  } finally {
    internals.H = hooks
  }
}
/** Every element that a component draws, with those of its children that keep no state. */
export function* elements(tree: ReactNode): Generator<Drawn> {
  for (const node of Children.toArray(tree)) {
    if (!isValidElement<Props>(node)) continue
    yield node
    yield* elements(opened(node))
  }
}
export function find(tree: ReactNode, matches: (props: Props, type: unknown) => boolean) {
  for (const element of elements(tree)) if (matches(element.props, element.type)) return element
  throw new Error('The form does not draw this control.')
}
export type Step = (tree: ReactNode) => void

/** Runs a component's own state and reads without a browser. Each step acts on what the
 * step before it left. The reads are the component's own, and it is drawn once they all end.
 * They run one after the other, and a step that changes the version adds one. */
export async function settled(draw: () => ReactNode, steps: Step[] = []) {
  const values = new Map<string, unknown>()
  let tree: ReactNode
  function Settling() {
    const drawn = draw()
    const [done, setDone] = useState(0)
    if (done < steps.length) {
      steps[done](drawn)
      setDone(done + 1)
      return null
    }
    tree = drawn
    return drawn
  }
  for (;;) {
    const waiting = new Map<string, Read>()
    answer = (id, version, read) => {
      const key = JSON.stringify([id, version]) + read.toString()
      if (!values.has(key)) waiting.set(key, read)
      return { value: values.get(key), loading: !values.has(key) }
    }
    let html
    try {
      html = renderToStaticMarkup(<Settling />)
    } finally {
      answer = undefined
    }
    // Label ids depend on where a part is drawn, and a filled-in time on when.
    if (!waiting.size)
      return { html: html.replace(/ (?:id|for|aria-(?:labelled|described)by)="[^"]*"| value="\d\d:\d\d"/g, ''), tree }
    for (const [key, read] of waiting) values.set(key, await read(new AbortController().signal))
  }
}

/** Presses Save on a drawn form, with these fields as its controls. */
export const submitForm = (tree: ReactNode, fields: SubmittedForm) =>
  submitWith(find(tree, (_, type) => type === 'form').props.onSubmit as EntryState['submit'], fields)

/** Draws a form over a ledger that follows every rule but does not store the result, so the
 * book stays as it was. `submit` presses Save with these fields, and returns the records that
 * the ledger would have stored, or nothing when the form or the ledger refuses them. */
export async function openForm(p: ScreenProps, draw: (p: ScreenProps) => ReactNode, steps: Step[] = []) {
  let stored: Write[] | undefined
  const { adapter } = p.ledger
  const ledger = new Ledger({
    get: (store, id) => adapter.get(store, id),
    page: (...query) => adapter.page(...query),
    count: (...query) => adapter.count(...query),
    identity: () => adapter.identity(),
    revision: () => adapter.revision(),
    compareAndWrite: (_, writes) => {
      // The journal line repeats the command, so it would hide a field that no record keeps.
      stored = writes.filter(({ store }) => store !== 'operations')
      return Promise.resolve(true)
    },
  })
  // Not every form waits for its own save.
  let saving: Promise<unknown> = Promise.resolve()
  const command = ledger.command.bind(ledger)
  ledger.command = (...posting) => {
    const posted = command(...posting)
    saving = posted
    return posted
  }
  const { html, tree } = await settled(() => draw({ ...p, ledger }), steps)
  const submit = async (fields: SubmittedForm) => {
    stored = undefined
    saving = Promise.resolve()
    await submitForm(tree, fields)
    await saving.catch(noop)
    await new Promise((released) => setImmediate(released))
    return stored as Write[] | undefined
  }
  return { html, tree, submit }
}
/** Opens an editor through the app's own form list. */
export const openEditor = (p: ScreenProps, req: FormRequest, steps?: Step[]) =>
  openForm(
    p,
    (p) => {
      const host = Forms({ p, req, after: noop, close: noop, saving: false, beginSave: () => noop })
      let [form] = elements((host as Drawn).props.children)
      while (form.type !== Modal) form = (form.type as Component)(form.props) as Drawn
      return form
    },
    steps,
  )
