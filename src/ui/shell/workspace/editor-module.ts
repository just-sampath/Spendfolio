import { lazy } from 'react'
import { loadView } from '../../shared/components/recovery-boundary'

let editorModule: Promise<typeof import('../../features/entries/forms/forms')> | undefined
function loadEditorModule() {
  return (editorModule ??= import('../../features/entries/forms/forms').catch((error) => {
    editorModule = undefined
    throw error
  }))
}
export const Forms = lazy(() => loadView(loadEditorModule))
export const Detail = lazy(() =>
  loadView(async () => ({ default: (await import('../../features/entries/detail/entry-detail')).Detail })),
)

export function warmEditorAtIdle() {
  if (editorModule) return
  const warm = () => {
    loadEditorModule().catch(() => {
      // Optional warmup: only a requested editor reports a load error.
    })
  }
  if (typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function') {
    const task = window.requestIdleCallback(warm)
    return () => window.cancelIdleCallback(task)
  }
  const task = window.setTimeout(warm, 250)
  return () => window.clearTimeout(task)
}
