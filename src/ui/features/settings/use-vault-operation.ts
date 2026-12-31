import { useState } from 'react'

/** The one lock over the vault, with what its last task said. While `operation` names a task,
 * backup, restore and device unlock wait for it, so Settings must hold only one of these. */
export function useVaultOperation() {
  const [operation, setOperation] = useState(''),
    [error, setError] = useState(''),
    [status, setStatus] = useState('')
  return { operation, setOperation, error, setError, status, setStatus }
}
export type VaultOperation = ReturnType<typeof useVaultOperation>
