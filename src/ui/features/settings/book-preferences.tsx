import { ArrowRight, Plus, Tags } from 'lucide-react'
import { Button } from '../../shared/components/button'
import { Badge, Empty, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function BookPreferences({
  categories,
  templates,
  accounts,
  open,
}: {
  categories: ScreenProps['data']['catalog']['categories']
  templates: ScreenProps['data']['templates']
  accounts: ScreenProps['data']['accounts']
  open: ScreenProps['open']
}) {
  return (
    <>
      <Panel
        className="separate"
        title="Ledger preferences"
        action={
          <Button onClick={() => open({ kind: 'catalog' })}>
            <Tags size={17} /> Edit categories &amp; suggestions
          </Button>
        }
      >
        <div className="pill-list">
          {categories
            .filter((c) => !c.archived)
            .map((c) => (
              <Badge key={c.id}>{c.name}</Badge>
            ))}
        </div>
        <p className="caption">
          Personalise categories, merchant and tag suggestions. Entry details can be edited without changing any money
          movement.
        </p>
      </Panel>
      <Panel
        className="separate"
        title="Quick entry templates"
        action={
          <Button onClick={() => open({ kind: 'template' })}>
            <Plus size={17} /> New template
          </Button>
        }
      >
        {templates.length ? (
          <ul className="simple-list aligned">
            {templates.map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <small>{accounts.find((a) => a.id === t.account)?.name}</small>
                </div>
                <Button size="compact" onClick={() => open({ kind: 'template', id: t.id })}>
                  Edit
                </Button>
                <Button tone="text" onClick={() => open({ kind: 'entry', template: t.id })}>
                  Use <ArrowRight size={14} />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No quick templates" description="Create a reusable entry for purchases you often repeat." />
        )}
      </Panel>
    </>
  )
}
