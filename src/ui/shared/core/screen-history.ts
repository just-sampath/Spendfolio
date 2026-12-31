import { createContext, useContext, useLayoutEffect, useState } from 'react'
import type { Filters } from '../../../data/core/queries'
import type { Route } from './types'

export type EditorStep = 'form' | 'detail'
export interface ScreenFrame {
  id: number
  route: Route
  filters?: Filters
  scroll: number
  month?: { value: string; day: string }
  memory: Map<string, unknown>
}
type Step = { id: string; frame: ScreenFrame; editor?: EditorStep }
type RouteState = { spendfolioVisit: string }

function saveStep(frame: ScreenFrame, editor: EditorStep | undefined, replace: boolean): Step {
  const id = crypto.randomUUID()
  const state: RouteState = { spendfolioVisit: id }
  if (replace) history.replaceState(state, '')
  else history.pushState(state, '')
  return { id, frame, editor }
}

/** Browser history stores only an opaque visit ID. Screen, dialog, filters,
 * search text, pagination and scroll offsets belong only to this book. */
export class ScreenHistory {
  private nextId = 0
  private steps: Step[] = []
  private index = 0
  readonly first = this.create('overview')

  create(route: Route, filters?: Filters): ScreenFrame {
    return { id: this.nextId++, route, filters, scroll: 0, memory: new Map() }
  }

  get current() {
    return this.steps[this.index]
  }
  start() {
    const restoration = history.scrollRestoration
    history.scrollRestoration = 'manual'
    this.reset(this.first)
    return () => {
      for (const { frame } of this.steps) frame.memory.clear()
      this.steps = []
      history.scrollRestoration = restoration
    }
  }

  private reset(frame: ScreenFrame) {
    this.steps = [saveStep(frame, undefined, true)]
    this.index = 0
  }

  push(frame: ScreenFrame, editor?: EditorStep) {
    const step = saveStep(frame, editor, false)
    this.steps.splice(++this.index, this.steps.length, step)
  }

  openEditor(frame: ScreenFrame, editor: EditorStep) {
    if (!this.current.editor) {
      this.push(frame, editor)
      return
    }
    this.steps[this.index] = saveStep(frame, editor, true)
  }

  follow(state: RouteState | null) {
    const index = this.steps.findIndex((step) => step.id === state?.spendfolioVisit)
    if (index < 0) return
    this.index = index
    return this.current
  }

  rearm(frame: ScreenFrame, editor: EditorStep | undefined, destination: Step | undefined) {
    if (!destination) this.reset(frame)
    else if (destination.frame !== frame || destination.editor) this.push(frame)
    if (editor) this.push(frame, editor)
  }

  /** A dismissed editor's Forward entry is not a saved draft. */
  dropEditor(frame: ScreenFrame) {
    this.steps[this.index] = saveStep(frame, undefined, true)
  }

  ignoreUnknown(frame: ScreenFrame) {
    this.reset(frame)
  }
}

export const ScreenMemory = createContext<Map<string, unknown> | undefined>(undefined)

export function useScreenState<Value>(key: string, initial: Value | (() => Value)) {
  const memory = useContext(ScreenMemory)
  const [value, setValue] = useState<Value>(() => {
    if (memory?.has(key)) return memory.get(key) as Value
    return typeof initial === 'function' ? (initial as () => Value)() : initial
  })
  useLayoutEffect(() => {
    memory?.set(key, value)
  }, [key, memory, value])
  return [value, setValue] as const
}

export function restoreScreenScroll(main: HTMLElement, offset: number) {
  const move = () => window.scrollTo({ top: offset, behavior: 'instant' })
  move()
  if (window.scrollY >= offset || !offset) return
  // A lazy screen or its first journal read may not have its final height yet.
  // Stop as soon as restored, on user interaction, or after a bounded wait.
  const stop = () => {
    observer.disconnect()
    clearTimeout(timeout)
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) window.removeEventListener(event, stop)
  }
  const observer = new ResizeObserver(() => {
    move()
    if (window.scrollY >= offset) stop()
  })
  const timeout = setTimeout(stop, 5000)
  observer.observe(main)
  for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown'])
    window.addEventListener(event, stop, { passive: true })
  return stop
}

export function activeDialog() {
  return (
    document.activeElement?.closest<HTMLDialogElement>('dialog:modal') ??
    Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal')).at(-1)
  )
}

export function requestDialogClose(dialog: HTMLDialogElement & { requestClose?: () => void }) {
  if (typeof dialog.requestClose === 'function') dialog.requestClose()
  else dialog.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
}
