import type { VaultAdapter, WorkerAccess } from './vault'
export interface Job<Result> {
  promise: Promise<Result>
  cancel: () => void
}
export function workerJob<Result>(
  adapter: VaultAdapter,
  worker: Worker,
  message: (access: WorkerAccess) => unknown,
  answer: (data: { error?: string; [field: string]: unknown }) => { result: Result; revision: number },
  words: { cancelled: string; failed: string; changed: string },
): Job<Result> {
  let cancel: () => void = () => {},
    unsubscribe: () => void = () => {},
    settled = false
  const cleanup = () => {
    worker.terminate()
    unsubscribe()
    settled = true
  }
  const promise = new Promise<Result>((resolve, reject) => {
    function fail(error: unknown) {
      if (!settled) {
        cleanup()
        reject(error)
      }
    }
    cancel = () => fail(new DOMException(words.cancelled, 'AbortError'))
    unsubscribe = adapter.subscribe((locked) => {
      if (locked) cancel()
    })
    worker.onerror = worker.onmessageerror = () => fail(new Error(words.failed))
    worker.onmessage = ({ data }) => {
      if (data.error) {
        fail(new Error(data.error))
        return
      }
      let response
      try {
        response = answer(data)
      } catch (error) {
        fail(error)
        return
      }
      void adapter
        .revision()
        .then((revision) => {
          if (settled) return
          if (revision !== response.revision) {
            fail(new Error(words.changed))
            return
          }
          cleanup()
          resolve(response.result)
        })
        .catch(fail)
    }
    try {
      worker.postMessage(message(adapter.access()))
    } catch (error) {
      fail(error)
    }
  })
  return { promise, cancel }
}
