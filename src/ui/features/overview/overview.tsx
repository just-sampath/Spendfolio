import { upcoming } from '../../../domain/planning/upcoming'
import { CirclePlus, Plus } from 'lucide-react'
import { monthName } from '../../../domain/core/math'
import type { ScreenProps } from '../../shared/core/types'
import { Badge, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { CategoryIcon } from '../../shared/components/category-icon'
import { Button } from '../../shared/components/button'
import { BalanceHero } from './balance-hero'
import { ComingUp } from './coming-up'
import { MonthReview, TodayCashFlow } from './month-review'
import { RecentEntries } from './recent-entries'

export function Overview(p: ScreenProps) {
  const { data, month, navigate, open, inspect, workspaceRead } = p
  const missingMonth = workspaceRead?.loading || !!workspaceRead?.error
  const queue = upcoming(data, p.day)
  return (
    <div className="today-view">
      <Section
        title="Today"
        caption={Number(p.day.slice(-2)) + ' ' + monthName(p.day.slice(0, 7))}
        action={<Badge tone={p.demo ? 'amber' : 'green'}>{p.demo ? 'Sample book' : 'Private vault'}</Badge>}
      />
      {!data.accounts.length && (
        <Panel className="first-step">
          <Empty
            title="Your book starts here"
            description="Add a bank account, wallet or cash balance. Nothing starts with sample money."
            action={
              <Button tone="primary" onClick={() => open({ kind: 'account' })}>
                <CirclePlus size={17} /> Add an account
              </Button>
            }
          />
        </Panel>
      )}
      <div className="today-columns">
        <div className="today-stack today-current">
          <BalanceHero accounts={data.accounts} reserves={data.reserves} />
          <section className="today-quick" aria-label="Quick log">
            <div className="today-section-head">
              <h2>Quick log</h2>
            </div>
            <div className="quick-templates">
              {data.templates.slice(0, 4).map((t) => (
                <Button
                  key={t.id}
                  tone="bare"
                  className="quick-template"
                  onClick={() => open({ kind: 'entry', template: t.id })}
                >
                  <span className="template-icon">
                    <CategoryIcon
                      name={data.catalog.categories.find((category) => category.id === t.category)?.icon}
                      size={17}
                    />
                  </span>
                  <span>{t.name}</span>
                  <Money value={t.amount} />
                </Button>
              ))}
              {data.templates.length === 0 && (
                <Button tone="bare" className="quick-template" onClick={() => open({ kind: 'entry' })}>
                  <Plus size={15} /> Add manually
                </Button>
              )}
              <Button
                tone="bare"
                className="quick-template manage-template"
                onClick={() => (data.templates.length ? navigate('settings') : open({ kind: 'template' }))}
              >
                {data.templates.length ? 'Manage templates' : 'Create a template'}
              </Button>
            </div>
          </section>
        </div>
        <div className="today-stack today-next">
          <ComingUp queue={queue} navigate={navigate} />
          <RecentEntries
            recent={data.recent}
            accounts={data.accounts}
            categories={data.catalog.categories}
            missingMonth={missingMonth}
            error={workspaceRead?.error}
            navigate={navigate}
            inspect={inspect}
          />
        </div>
        <MonthReview months={data.months} month={month} missingMonth={missingMonth} navigate={navigate} />
      </div>
      <TodayCashFlow months={data.months} month={month} missingMonth={missingMonth} navigate={navigate} open={open} />
    </div>
  )
}
