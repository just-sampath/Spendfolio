import { ArrowRight } from 'lucide-react'
import { Button } from '../../shared/components/button'
import { EntryList } from '../../shared/components/entry-rows'
import { Empty, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function RecentEntries({
  recent,
  accounts,
  categories,
  missingMonth,
  error,
  navigate,
  inspect,
  open,
}: {
  recent: ScreenProps['data']['recent']
  accounts: ScreenProps['data']['accounts']
  categories: ScreenProps['data']['catalog']['categories']
  missingMonth: boolean
  error: string | undefined
  navigate: ScreenProps['navigate']
  inspect: ScreenProps['inspect']
  open: ScreenProps['open']
}) {
  return (
    <Panel
      className="today-list ledger-panel"
      title="Recently logged"
      action={
        <Button tone="text" onClick={() => navigate('activity')}>
          All activity <ArrowRight size={15} />
        </Button>
      }
    >
      {missingMonth ? (
        <p className="muted">{error ? 'This month could not be read.' : 'Reading entries for this month…'}</p>
      ) : recent.length ? (
        <EntryList items={recent.slice(0, 3)} accounts={accounts} categories={categories} inspect={inspect} />
      ) : (
        <Empty
          title="Nothing recorded this month"
          description="Add an entry whenever money moves."
          action={<Button onClick={() => open({ kind: 'entry' })}>Add entry</Button>}
        />
      )}
    </Panel>
  )
}
