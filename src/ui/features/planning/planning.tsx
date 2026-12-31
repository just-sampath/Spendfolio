import {
  CalendarClock,
  ChevronRight,
  CreditCard,
  FolderOpen,
  Landmark,
  ListChecks,
  Repeat2,
  Shield,
  Users,
} from 'lucide-react'
import { Section, Panel } from '../../shared/components/panels'
import type { Route, ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

export function Planning({ navigate }: Pick<ScreenProps, 'navigate'>) {
  const sections = [
    {
      title: 'People and projects',
      items: [
        {
          label: 'Trips & projects',
          detail: 'Expenses, shared costs and trip EMIs',
          route: 'projects',
          Icon: FolderOpen,
        },
        { label: 'Shared money', detail: 'Amounts to receive and amounts you owe', route: 'people', Icon: Users },
      ],
    },
    {
      title: 'Commitments over time',
      items: [
        {
          label: 'Plans & EMIs',
          detail: 'Issuer postings, loan payments and remaining schedules',
          route: 'plans',
          Icon: CalendarClock,
        },
        {
          label: 'Credit cards',
          detail: 'Bills, rewards and calendar-month transactions',
          route: 'cards',
          Icon: CreditCard,
        },
        {
          label: 'Subscriptions',
          detail: 'Renewals and payments already recorded',
          route: 'subscriptions',
          Icon: Repeat2,
        },
      ],
    },
    {
      title: 'Limits, reserves and protection',
      items: [
        {
          label: 'Budgets & reserves',
          detail: 'Spending limits and money set aside',
          route: 'budgets',
          Icon: ListChecks,
        },
        { label: 'Holdings', detail: 'Savings, deposits and recorded valuations', route: 'holdings', Icon: Landmark },
        { label: 'Insurance', detail: 'Premiums, payments and next renewal', route: 'holdings', Icon: Shield },
      ],
    },
  ] as const
  return (
    <>
      <Section eyebrow="PLAN AHEAD" title="Plans" description="Everything that needs your attention after today." />
      <div className="planning-grid">
        {sections.map((section) => (
          <Panel title={section.title} key={section.title}>
            <ul className="plan-links">
              {section.items.map(({ label, detail, route, Icon }) => (
                <li key={label}>
                  <Button tone="bare" onClick={() => navigate(route as Route)}>
                    <span className="squared">
                      <Icon size={19} />
                    </span>
                    <span>
                      <strong>{label}</strong>
                      <small>{detail}</small>
                    </span>
                    <ChevronRight size={16} />
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  )
}
