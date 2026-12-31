import { useState } from 'react'
import type { EntryMode } from '../../../../shared/core/types'

/** Each entry type keeps its own choice, so changing the type never carries one over. */
export function useChoiceByMode<T>(mode: EntryMode, initial: T) {
  const [choices, setChoices] = useState<Partial<Record<EntryMode, T>>>({})
  const choose = (choice: T) => setChoices((current) => ({ ...current, [mode]: choice }))
  return [choices[mode] ?? initial, choose] as const
}
