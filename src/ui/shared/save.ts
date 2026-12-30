import { useRef, useState } from 'react'
import type { BeginEditorSave } from './types'
import { errorText } from './errors'
/** One save at a time: takes the editor's slot, shows that it is busy, and keeps the message when it fails. */
export function useSave(begin?: BeginEditorSave) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const running = useRef(false)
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
  return { busy, problem, setProblem, save }
}
