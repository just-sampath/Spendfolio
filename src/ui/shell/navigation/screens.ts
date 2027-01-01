import { lazy } from 'react'
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ChartPie,
  ClipboardList,
  CreditCard,
  Globe2,
  Landmark,
  LayoutGrid,
  ReceiptIndianRupee,
  Repeat2,
  Settings2,
  Users,
  Wallet,
} from 'lucide-react'
import { Overview } from '../../features/overview/overview'
import { Planning } from '../../features/planning/planning'
import { Accounts } from '../../features/accounts/accounts'
import { Activity } from '../../features/activity/activity'
import { Budgets } from '../../features/planning/budgets'
import { Holdings } from '../../features/holdings/holdings'
import { People } from '../../features/people/people'
import { Projects } from '../../features/planning/projects'
import { loadView } from '../../shared/components/recovery-boundary'
import { Subscriptions } from '../../features/planning/subscriptions'
import type { Route, ScreenProps } from '../../shared/core/types'
import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'

// Keep the daily book and its common navigation eager. These larger tools
// load on first use; the release worker already makes their files offline-ready.
const Cards = lazy(() => loadView(async () => ({ default: (await import('../../features/cards/cards')).Cards })))
const Plans = lazy(() => loadView(async () => ({ default: (await import('../../features/planning/plans')).Plans })))
const Reports = lazy(() =>
  loadView(async () => ({ default: (await import('../../features/reports/reports')).Reports })),
)
const CardAnalytics = lazy(() => loadView(() => import('../../features/cards/card-analytics')))
interface Screen {
  name: string
  Icon: LucideIcon
  menu: 'Book' | 'Plan ahead' | 'Review & protect'
  primary?: true
  under?: Route
  filters?: true
  View?: ComponentType<ScreenProps>
}
export const screens: Record<Route, Screen> = {
  overview: { name: 'Today', Icon: LayoutGrid, menu: 'Book', primary: true, View: Overview },
  activity: { name: 'Activity', Icon: BookOpen, menu: 'Book', primary: true, filters: true, View: Activity },
  accounts: { name: 'Accounts', Icon: Wallet, menu: 'Book', primary: true, View: Accounts },
  cards: { name: 'Credit cards', Icon: CreditCard, menu: 'Book', under: 'accounts', filters: true, View: Cards },
  people: { name: 'Shared money', Icon: Users, menu: 'Plan ahead', under: 'planning', View: People },
  projects: { name: 'Trips & projects', Icon: Globe2, menu: 'Plan ahead', under: 'planning', View: Projects },
  planning: { name: 'Plans', Icon: CalendarDays, menu: 'Plan ahead', primary: true, View: Planning },
  plans: { name: 'Plans & EMIs', Icon: ReceiptIndianRupee, menu: 'Plan ahead', under: 'planning', View: Plans },
  subscriptions: { name: 'Subscriptions', Icon: Repeat2, menu: 'Plan ahead', under: 'planning', View: Subscriptions },
  holdings: { name: 'Holdings & insurance', Icon: Landmark, menu: 'Book', under: 'accounts', View: Holdings },
  budgets: { name: 'Budgets & reserves', Icon: ClipboardList, menu: 'Plan ahead', under: 'planning', View: Budgets },
  reports: { name: 'Insights', Icon: BarChart3, menu: 'Review & protect', primary: true, filters: true, View: Reports },
  'card-analytics': {
    name: 'Card analytics',
    Icon: ChartPie,
    menu: 'Review & protect',
    under: 'accounts',
    filters: true,
    View: CardAnalytics,
  },
  settings: { name: 'Vault', Icon: Settings2, menu: 'Review & protect', primary: true },
}
const nav = (Object.keys(screens) as Route[]).map((id) => ({ id, ...screens[id] }))
export const primaryNav = nav.filter((item) => item.primary)
export const menuGroups = Array.from(new Set(nav.map((item) => item.menu)), (name) => ({
  name,
  items: nav.filter((item) => item.menu === name),
}))
