import { useEffect, useLayoutEffect, useState } from 'react'

export const appearanceModes = ['system', 'light', 'dark'] as const
type Appearance = (typeof appearanceModes)[number]
const preference = 'spendfolio-ui-appearance'

const savedMode = (): Appearance => {
  try {
    const saved = localStorage.getItem(preference)
    return saved === 'light' || saved === 'dark' ? saved : 'system'
  } catch {
    return 'system'
  }
}

export function saveAppearance(next: Appearance) {
  try {
    if (next === 'system') localStorage.removeItem(preference)
    else localStorage.setItem(preference, next)
  } catch {
    /* appearance also works without localStorage */
  }
}

export function watchAppearance(onChange: (mode: Appearance) => void) {
  const changedInAnotherTab = (event: StorageEvent) => {
    try {
      if (event.storageArea && event.storageArea !== localStorage) return
    } catch {
      return
    }
    // There is no key when that tab cleared everything.
    if (event.key === preference || event.key === null) onChange(savedMode())
  }
  window.addEventListener('storage', changedInAnotherTab)
  return () => window.removeEventListener('storage', changedInAnotherTab)
}

/** Non-financial preference only. The encrypted vault and backup do not depend on it. */
export function useAppearance() {
  const [mode, setMode] = useState(savedMode)
  useEffect(() => watchAppearance(setMode), [])
  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      if (mode === 'system') delete document.documentElement.dataset.theme
      else document.documentElement.dataset.theme = mode
      const dark = mode === 'dark' || (mode === 'system' && media.matches)
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#11181c' : '#e7ebea')
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [mode])
  /** Only a choice made here is saved. Saving one that came from another tab could undo a newer one. */
  const choose = (next: Appearance) => {
    setMode(next)
    saveAppearance(next)
  }
  return { mode, choose }
}

/** Constrain a modal to the visible viewport when a software keyboard does not resize the layout viewport. */
export function useVisualViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const root = document.documentElement
      if (viewport.scale !== 1) {
        root.style.removeProperty('--visual-height')
        delete root.dataset.keyboard
        return
      }
      root.style.setProperty('--visual-height', Math.floor(viewport.height) + 'px')
      if (window.innerHeight - viewport.height > 110) root.dataset.keyboard = 'visible'
      else delete root.dataset.keyboard
    }
    update()
    viewport.addEventListener('resize', update, { passive: true })
    return () => {
      viewport.removeEventListener('resize', update)
      document.documentElement.style.removeProperty('--visual-height')
      delete document.documentElement.dataset.keyboard
    }
  }, [])
}
