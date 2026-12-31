import { useEffect, useRef, useState } from 'react'

interface ReceiptPreview {
  id: string
  url: string
  width: number
  height: number
}

/** Decode only on request. Size the image from its actual local bytes before
 * showing it, and release decrypted object URLs on close or replacement. */
export function useReceiptPreview() {
  const [preview, setPreview] = useState<ReceiptPreview>()
  const pending = useRef<AbortController | undefined>(undefined)
  const current = useRef<string | undefined>(undefined)

  useEffect(
    () => () => {
      pending.current?.abort()
      if (current.current) URL.revokeObjectURL(current.current)
    },
    [],
  )

  function clearPreview() {
    pending.current?.abort()
    if (current.current) URL.revokeObjectURL(current.current)
    current.current = undefined
    setPreview(undefined)
  }

  function beginPreview() {
    clearPreview()
    const controller = new AbortController()
    pending.current = controller
    return controller
  }

  async function showPreview(id: string, blob: Blob, controller: AbortController) {
    const { signal } = controller
    if (signal.aborted) return
    const url = URL.createObjectURL(blob)
    const image = new Image()
    const cancel = () => image.removeAttribute('src')
    let displayed = false
    signal.addEventListener('abort', cancel, { once: true })
    try {
      image.src = url
      await image.decode()
      if (signal.aborted) return
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Receipt image has no intrinsic size.')
      current.current = url
      displayed = true
      setPreview({ id, url, width: image.naturalWidth, height: image.naturalHeight })
    } catch {
      if (!signal.aborted) throw new Error('This receipt image could not be opened. You can still download the file.')
    } finally {
      signal.removeEventListener('abort', cancel)
      if (!displayed) URL.revokeObjectURL(url)
    }
  }

  return { preview, clearPreview, beginPreview, showPreview }
}
