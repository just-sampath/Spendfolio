import { useEffect, useRef, useState } from 'react'
import { must } from '../../../../domain/core/math'
import type { ScreenProps } from '../../../shared/core/types'

/** Finds an entry that this one points to and opens it. A newer choice, or closing, drops the older read. */
export function useLinkedEntry(ledger: ScreenProps['ledger'], inspect: ScreenProps['inspect']) {
  const [linkedEntry, setLinkedEntry] = useState<{ id: string; error?: string }>()
  const linkRequest = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => linkRequest.current?.abort(), [])
  const openEntry = async (id: string) => {
    linkRequest.current?.abort()
    const request = new AbortController()
    linkRequest.current = request
    setLinkedEntry({ id })
    try {
      const found = await ledger.entry(id)
      must(found, 'The linked entry could not be found.')
      if (!request.signal.aborted) {
        setLinkedEntry(undefined)
        inspect(found)
      }
    } catch (error) {
      if (!request.signal.aborted)
        setLinkedEntry({ id, error: error instanceof Error ? error.message : 'Could not read the linked entry.' })
    }
  }
  return { linkedEntry, openEntry }
}
