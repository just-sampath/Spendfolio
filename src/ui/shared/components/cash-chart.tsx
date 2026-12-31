import { ChevronDown } from 'lucide-react'
import { fmt, monthName, trailingSixMonths } from '../../../domain/core/math'
import type { Rollup } from '../../../domain/core/model'
import { chartAxis } from './chart'

export function Bars({
  rolls,
  month,
  fromMonth,
  large = false,
}: {
  rolls?: Rollup[]
  month: string
  fromMonth?: string
  large?: boolean
}) {
  const items = trailingSixMonths(month)
    .filter((chartMonth) => !fromMonth || chartMonth >= fromMonth)
    .map((chartMonth) => {
      const roll = rolls?.find((row) => row.month === chartMonth)
      return { month: chartMonth, cashIn: roll?.cashIn ?? 0, cashOut: roll?.cashOut ?? 0 }
    })
  const { top, marks } = chartAxis(Math.max(0, ...items.flatMap(({ cashIn, cashOut }) => [cashIn, cashOut])))
  return (
    <>
      <div
        className={'bar-view ' + (large ? 'expanded' : '')}
        role="img"
        aria-label="Monthly cash in and cash out"
        aria-hidden={!rolls || undefined}
      >
        <div className="chart-axis">{rolls && marks.map((mark) => <span key={mark.value}>{mark.label}</span>)}</div>
        <div className="bar-plot">
          {rolls && (
            <div className="gridlines">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
          {items.map(({ month: chartMonth, cashIn, cashOut }) => (
            <div className={'bar-set ' + (chartMonth === month ? 'current' : '')} key={chartMonth}>
              <div className="bars">
                {rolls && (
                  <>
                    <span
                      className="bar one"
                      style={{ height: String(Math.max(0, (cashIn / top) * 100)) + '%' }}
                      title={'In: ' + fmt(cashIn)}
                    />
                    <span
                      className="bar two"
                      style={{ height: String(Math.max(0, (cashOut / top) * 100)) + '%' }}
                      title={'Out: ' + fmt(cashOut)}
                    />
                  </>
                )}
              </div>
              <span className="bar-label">{monthName(chartMonth, false).slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </div>
      {rolls && items.length > 0 && (
        <details className="cash-chart-values">
          <summary>
            See chart values <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <table className="cash-chart-table" aria-label="Monthly cash flow values">
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col">Cash in</th>
                <th scope="col">Cash out</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ month: chartMonth, cashIn, cashOut }) => (
                <tr key={chartMonth}>
                  <th scope="row">{monthName(chartMonth)}</th>
                  <td>{fmt(cashIn)}</td>
                  <td>{fmt(cashOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  )
}

/** The same legend follows the cash-flow plot wherever it is shown. */
export function CashChartLegend({ month }: { month?: string }) {
  return (
    <div className="chart-foot">
      <span>
        <span className="dot green-dot" aria-hidden="true" /> Cash in
      </span>
      <span>
        <span className="dot violet-dot" aria-hidden="true" /> Cash out
      </span>
      {month && <small>{monthName(month)}</small>}
    </div>
  )
}
