import { useEffect, useRef, useState } from 'react'

export function useNotice() {
  const [notice, setNotice] = useState<{ id: number; text: string }>()
  const noticeIndex = useRef(0)
  useEffect(() => {
    if (!notice) return
    const words = notice.text.trim().split(/\s+/).length
    const duration = Math.min(12_000, Math.max(3600, 1500 + words * 290))
    const timer = setTimeout(() => setNotice((current) => (current === notice ? undefined : current)), duration)
    return () => clearTimeout(timer)
  }, [notice])
  const showNotice = (text?: string) => setNotice(text ? { id: ++noticeIndex.current, text } : undefined)
  return { notice, showNotice }
}
