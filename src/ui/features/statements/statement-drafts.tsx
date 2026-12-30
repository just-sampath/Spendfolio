import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { Modal } from '../../shared/components/common'

type Stored = { value: unknown; dirty: boolean }

/** One review's transient edits, never part of a vault, command or browser history. */
export class StatementDrafts {
  private readonly scopes = new Map<string, Map<string, Stored>>()

  read<T>(scope: string, field: string, fallback: T): T {
    const entry = this.scopes.get(scope)?.get(field)
    return entry ? (entry.value as T) : fallback
  }

  write(scope: string, field: string, entry: Stored | undefined) {
    if (entry) {
      const fields = this.scopes.get(scope) ?? new Map<string, Stored>()
      fields.set(field, entry)
      this.scopes.set(scope, fields)
    } else {
      const fields = this.scopes.get(scope)
      fields?.delete(field)
      if (!fields?.size) this.scopes.delete(scope)
    }
  }

  clearRows(rows: readonly string[]) {
    for (const row of rows) this.scopes.delete(row)
    const overrides = { ...this.read<Record<string, unknown>>('bulk', 'rows', {}) }
    for (const row of rows) delete overrides[row]
    this.write('bulk', 'rows', Object.keys(overrides).length ? { value: overrides, dirty: true } : undefined)
  }

  get dirty() {
    return Array.from(this.scopes.values()).some((fields) => Array.from(fields.values()).some((entry) => entry.dirty))
  }
}

export const StatementDraftContext = createContext<StatementDrafts | null>(null)

export function useStatementDraft<T>(
  scope: string,
  field: string,
  initial: T,
  dirty = true,
): [T, Dispatch<SetStateAction<T>>] {
  const drafts = useContext(StatementDraftContext)
  const [value, setValue] = useState(() => drafts?.read(scope, field, initial) ?? initial)
  const current = useRef(value)
  return [
    value,
    (update) => {
      const next = typeof update === 'function' ? (update as (previous: T) => T)(current.current) : update
      const isInitial = Object.is(next, initial) || JSON.stringify(next) === JSON.stringify(initial)
      drafts?.write(scope, field, isInitial ? undefined : { value: next, dirty })
      current.current = next
      setValue(next)
    },
  ]
}

/** Read the latest dirtiness at unload time, including edits in unmounted rows. */
export function useStatementDraftWarning(isDirty: () => boolean) {
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (isDirty()) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isDirty])
}

export function DiscardStatementDraft({ keep, discard }: { keep: () => void; discard: () => void }) {
  const message = useId()
  return (
    <Modal title="Discard this draft?" role="alertdialog" describedBy={message} className="discard-dialog" close={keep}>
      <div className="discard-body">
        <p id={message}>Your unsaved changes will be lost.</p>
        <div className="discard-actions">
          <button type="button" className="button secondary" data-dialog-initial-focus onClick={keep}>
            Keep editing
          </button>
          <button type="button" className="button danger" onClick={discard}>
            Discard
          </button>
        </div>
      </div>
    </Modal>
  )
}
