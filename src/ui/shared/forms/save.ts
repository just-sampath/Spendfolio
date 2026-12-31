import { useRef, useState } from 'react'
import { newId, today } from '../../../domain/core/math'
import type { BeginEditorSave } from '../core/types'
import { errorText } from '../core/errors'
/** One save at a time: takes the editor's slot, shows that it is busy, and keeps the message when it fails. */
export function useSave(begin?: BeginEditorSave) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const running = useRef(false)
  const attempt = useRef<{ target: string; id: string; day: string } | undefined>(undefined)
  /** The id and day of a save. Trying the same target again keeps both, so it can't be stored twice. */
  const operation = (target: unknown) => {
    const key = JSON.stringify(target)
    if (attempt.current?.target !== key) attempt.current = { target: key, id: newId(), day: today() }
    return { id: attempt.current.id, day: attempt.current.day }
  }
  /** `work` writes. `done` runs only after it worked, once the slot is free again. */
  const save = async (work: () => Promise<unknown>, done?: () => void) => {
    if (running.current) return
    const release = begin?.()
    if (begin && !release) return
    running.current = true
    setBusy(true)
    setProblem('')
    try {
      await work()
      attempt.current = undefined
    } catch (error) {
      setProblem(errorText(error))
      return
    } finally {
      running.current = false
      setBusy(false)
      release?.()
    }
    done?.()
  }
  return { busy, problem, setProblem, save, operation }
}
