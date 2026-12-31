import { useLayoutEffect, useRef, useState } from 'react'
import type { Filters } from '../../../data/core/queries'
import { restoreScreenScroll, ScreenHistory } from '../../shared/core/screen-history'
import type { ScreenFrame } from '../../shared/core/screen-history'
import type { Route } from '../../shared/core/types'
import { screens } from './screens'

export function useNavigation(month: string, day: string, setMonth: (month: string) => void, closeMenu: () => void) {
  const [screenHistory] = useState(() => new ScreenHistory())
  const [view, setView] = useState(screenHistory.first)
  const captureView = () => {
    view.scroll = window.scrollY
    view.month = { value: month, day }
  }
  const changeView = (next: ScreenFrame) => {
    if (next === view) return
    captureView()
    if (next.month) {
      const followedToday = next.month.value === next.month.day.slice(0, 7)
      setMonth(followedToday ? day.slice(0, 7) : next.month.value)
    }
    setView(next)
    closeMenu()
  }
  const showScreen = (route: Route, filters?: Filters) => {
    const scope = screens[route].filters ? filters : undefined
    if (route === view.route && JSON.stringify(scope ?? {}) === JSON.stringify(view.filters ?? {})) {
      closeMenu()
      window.scrollTo(0, 0)
      return
    }
    const next = screenHistory.create(route, scope)
    screenHistory.push(next)
    changeView(next)
  }
  const mainRef = useRef<HTMLElement>(null)
  const previousView = useRef(view)
  useLayoutEffect(() => {
    const main = mainRef.current
    if (!main || previousView.current === view) return
    previousView.current = view
    main.focus({ preventScroll: true })
    return restoreScreenScroll(main, view.scroll)
  }, [view])
  return { screenHistory, view, changeView, showScreen, mainRef }
}
