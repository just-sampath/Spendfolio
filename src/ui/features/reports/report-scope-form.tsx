import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { allMeasures } from '../../../data/reports/report-scope'
import type { ReportMeasure } from '../../../data/reports/report-scope'
import { FIRST_DAY, LAST_DAY } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { DateInput, Select, Tick } from '../../shared/components/inputs'
import { Field, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function ReportScopeForm({
  range,
  problem,
  setRange,
  resetRange,
  merchant,
  setMerchant,
  accountIds,
  setAccountIds,
  measures,
  setMeasures,
  merchants,
  accounts,
  monthsCovered,
}: {
  range: { from: string; through: string }
  /** What is wrong with the dates, drawn beside them. */
  problem: ReactNode
  setRange: (range: { from: string; through: string }) => void
  /** Given once the dates were changed. */
  resetRange: (() => void) | undefined
  merchant: string
  setMerchant: Dispatch<SetStateAction<string>>
  accountIds: string[]
  setAccountIds: Dispatch<SetStateAction<string[]>>
  measures: ReportMeasure[]
  setMeasures: Dispatch<SetStateAction<ReportMeasure[]>>
  merchants: ScreenProps['data']['catalog']['merchants']
  accounts: ScreenProps['data']['accounts']
  /** Absent while the totals are being read. */
  monthsCovered: number | undefined
}) {
  return (
    <>
      <div className="toolbar report-controls">
        <Field label="From">
          <DateInput
            min={FIRST_DAY}
            max={LAST_DAY}
            value={range.from}
            onChange={(event) => setRange({ ...range, from: event.target.value })}
          />
        </Field>
        <Field label="Through">
          <DateInput
            min={FIRST_DAY}
            max={LAST_DAY}
            value={range.through}
            onChange={(event) => setRange({ ...range, through: event.target.value })}
          />
        </Field>
        <Field label="Merchant">
          <Select value={merchant} onChange={(e) => setMerchant(e.target.value)}>
            <option value="">All merchants</option>
            {[...merchants]
              .sort((a, b) => a.localeCompare(b))
              .map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
          </Select>
        </Field>
        {resetRange && (
          <Button tone="text" onClick={resetRange}>
            Use the usual dates
          </Button>
        )}
        {monthsCovered !== undefined && (
          <span className="muted" role="status">
            {monthsCovered + (monthsCovered === 1 ? ' month covered' : ' months covered')}
          </span>
        )}
      </div>
      {problem}
      <Panel className="separate" title="Report scope">
        <fieldset className="reward-fieldset">
          <legend>Accounts (none selected = all)</legend>
          <div className="tick-columns">
            {accounts
              .filter((a) => a.kind !== 'person')
              .map((a) => (
                <Tick
                  key={a.id}
                  checked={accountIds.includes(a.id)}
                  onChange={(e) =>
                    setAccountIds((old) => (e.target.checked ? [...old, a.id].sort() : old.filter((id) => id !== a.id)))
                  }
                >
                  {a.name}
                  {a.archived ? ' (archived)' : ''}
                </Tick>
              ))}
          </div>
          {accountIds.length > 0 && (
            <Button tone="text" onClick={() => setAccountIds([])}>
              All accounts
            </Button>
          )}
        </fieldset>
        <fieldset className="reward-fieldset">
          <legend>Include</legend>
          <div className="tick-columns">
            {(['income', 'spend', 'reimbursements'] as const).map((m, i) => (
              <Tick
                key={m}
                checked={measures.includes(m)}
                onChange={(e) =>
                  setMeasures((old) =>
                    e.target.checked
                      ? allMeasures.filter((x) => x === m || old.includes(x))
                      : old.filter((x) => x !== m),
                  )
                }
              >
                {['Income', 'Personal spending', 'Reimbursements'][i]}
              </Tick>
            ))}
          </div>
          <p className="caption">
            Refunds, cashback and rewards go with personal spending. Cash flow and loan contributions always count every
            entry.
          </p>
        </fieldset>
        <p className="caption">
          Mixed funding allocates personal spending by actual funded proportions, to the paise. Refunds follow the
          account receiving the actual credit. Transfers and card repayments are not spending.
        </p>
      </Panel>
      <p className="caption">CSV exports are not encrypted. Keep them private; they cannot restore your book.</p>
    </>
  )
}
