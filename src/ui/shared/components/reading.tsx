import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReadStatus } from '../core/types'
import { Button } from './button'

/** A read can only answer for its selection and request. Keep a prior successful
 * answer for the same selection during refresh, never after a failed refresh. */
export function useRead<T>(id: string | undefined, version: unknown, read: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => ({ id, version, attempt }), [id, version, attempt])
  const [last, setLast] = useState<{ request: typeof request; value: T }>()
  const [failed, setFailed] = useState<{ request: typeof request; message: string }>()
  const reader = useRef(read)
  useLayoutEffect(() => {
    reader.current = read
  }, [read])
  useLayoutEffect(() => {
    if (request.id === undefined) return
    const controller = new AbortController(),
      run = reader.current
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return
        const value = await run(controller.signal)
        if (!controller.signal.aborted) {
          setLast({ request, value })
          setFailed(undefined)
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setFailed({
            request,
            message: error instanceof Error && error.message ? error.message : 'Could not read the ledger.',
          })
      })
    // Some readers cannot be cancelled; their late result is still ignored.
    return () => controller.abort()
  }, [request])
  const again = useCallback(() => setAttempt((value) => value + 1), [])
  const error = failed?.request === request ? failed.message : undefined
  const available = id !== undefined && last?.request.id === id && failed?.request.id !== id ? last : undefined
  return {
    value: available?.value,
    error,
    loading: id !== undefined && !available && !error,
    updating: !!available && available.request !== request,
    again,
    lastValue: last?.value,
    lastVersion: last?.request.version,
  }
}

export function ReadNotice({
  read,
  loading = 'Reading…',
  updating = 'Updating…',
  retry = 'Try again',
}: {
  read: ReadStatus
  loading?: string
  updating?: string
  retry?: string
}) {
  if (read.error)
    return (
      <div className="notice error">
        <span role="alert">{read.error}</span>{' '}
        <Button tone="text" data-read-retry onClick={read.again}>
          {retry}
        </Button>
      </div>
    )
  if (read.loading || read.updating)
    return (
      <p className="muted" role="status">
        {read.loading ? loading : updating}
      </p>
    )
  return null
}
