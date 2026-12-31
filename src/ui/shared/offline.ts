export type OfflineState = 'checking' | 'ready' | 'missing' | 'failed' | 'unsupported' | 'off'
let state: OfflineState = 'checking'
const listeners = new Set<() => void>()
const report = (next: OfflineState) => {
  state = next
  for (const listener of listeners) listener()
}
export const offlineState = () => state
export const watchOffline = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Ask the worker whether every file of its version is really stored. */
const filesStored = (worker: ServiceWorker, wait: number, repair = false) =>
  new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel(),
      timer = setTimeout(() => finish(false), wait)
    const finish = (stored: boolean) => {
      clearTimeout(timer)
      port1.close()
      resolve(stored)
    }
    port1.onmessage = (e) => finish(e.data === true)
    try {
      worker.postMessage(repair ? 'repair-offline-files' : 'offline-files', [port2])
    } catch {
      port2.close()
      finish(false)
    }
  })
const settled = (worker: ServiceWorker) =>
  new Promise<boolean>((resolve) => {
    const look = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return
      worker.removeEventListener('statechange', look)
      resolve(worker.state === 'activated')
    }
    worker.addEventListener('statechange', look)
    look()
  })
/** The worker that has finished installing, however long that takes, or nothing when it failed. */
async function installed(script: string | URL) {
  try {
    const registration = await navigator.serviceWorker.register(script, { updateViaCache: 'none' })
    const worker = registration.active ?? registration.waiting ?? registration.installing
    if (worker && (worker === registration.active || (await settled(worker)))) return worker
  } catch {
    // Reported as failed, with a way to try again.
  }
}
let attempts = 0
/** Set up offline use and report what actually happened. Update checks skip the
 * browser's own cache, so a new version is found as soon as it is published. */
export async function prepareOffline(
  published: boolean,
  script: string | URL,
  wait = 8000,
  repair = false,
  installationWait = 60_000,
): Promise<void> {
  if (!published) return report('off')
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return report('unsupported')
  report('checking')
  const attempt = ++attempts
  const installing = installed(script)
  const worker = await Promise.race([
    installing,
    new Promise<undefined>((giveUp) => setTimeout(() => giveUp(undefined), installationWait)),
  ])
  if (!worker) {
    report('failed')
    // A slow connection can outlast the wait. Look again once that install has finished after all.
    // Only the newest attempt does, because it may have been asked to repair missing files.
    installing
      .then((late) => {
        if (late && attempt === attempts) return prepareOffline(published, script, wait, repair, installationWait)
      })
      .catch(() => report('failed'))
    return
  }
  const ready = await filesStored(worker, wait)
  // An unchanged worker does not install again when registered. Repair only
  // its own build on an explicit retry; a waiting update has its own cache.
  const recovered = ready || (repair && (await filesStored(worker, Math.max(wait, 60_000), true)))
  report(recovered ? 'ready' : 'missing')
}
export const startOffline = (repair = false) =>
  prepareOffline(import.meta.env.PROD, new URL('./sw.js', location.href), 8000, repair)

// iOS standalone is a navigator property; installed desktop and Android apps
// expose a display mode. Neither one implies the offline cache is complete.
const appDisplay = '(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)'
export const standaloneMode = () =>
  window.matchMedia(appDisplay).matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
export function watchStandalone(listener: () => void) {
  const query = window.matchMedia(appDisplay)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}
