import { useState } from 'react'
import { dateName, fmt } from '../../../domain/math'
import {
  assessStatementImport,
  displayedStatementKind,
  issuerNames,
  statementFieldLabels,
} from '../../../domain/statement-import'
import type { ImportIssueCode, ParsedStatement, StatementRowKind } from '../../../domain/statement-import'
import { Badge } from '../../shared/components/panels'
import { Button } from '../../shared/components/button'

const issueLabels: Record<ImportIssueCode, string> = {
  'unreadable-page': 'No text could be read on this page.',
  'unreadable-row': 'Some transaction text or amounts could not be read.',
  'missing-date': 'A transaction is missing a readable date.',
  'ambiguous-direction':
    'A charge or credit could not be identified safely. Check the original before recording it manually.',
  'conflicting-summary': 'The PDF shows conflicting figures for a printed total.',
  'unsupported-section': 'A transaction section could not be safely interpreted.',
  'period-conflict': 'The printed billing dates conflict.',
  'row-outside-period': 'At least one row is dated outside the displayed cycle.',
  'summary-relationship': 'The printed statement figures do not agree.',
}
const kinds: Record<StatementRowKind, string> = {
  purchase: 'Purchase',
  payment: 'Payment',
  refund: 'Refund',
  cashback: 'Cashback',
  fees: 'Fee or interest',
  emi: 'EMI',
  'other-credit': 'Credit · type unconfirmed',
  'other-charge': 'Charge · type unconfirmed',
}
const reviewDate = (day?: string) => (day ? dateName(day, true) : 'Not read')
const signed = (paise: number) => (paise > 0 ? '+' + fmt(paise) : fmt(paise))

export function StatementEvidence({ data }: { data: ParsedStatement }) {
  const [limit, setLimit] = useState(30)
  const a = assessStatementImport(data),
    p = data.printed,
    m = data.period,
    scans = data.pages.filter((s) => s === 'ocr').length
  const dates = (['start', 'close', 'due'] as const).map((k, i) => ({
    name: ['Cycle starts', 'Statement closes', 'Payment due'][i],
    display: reviewDate(m[k]),
    derived: m.yearDerived?.includes(k),
  }))
  return (
    <div className="import-evidence">
      <header className="import-evidence-heading">
        <div>
          <p className="eyebrow">SOURCE STATEMENT</p>
          <h3>{issuerNames[data.issuer]}</h3>
          <p className="caption">
            {data.pages.length} {data.pages.length === 1 ? 'page' : 'pages'} · {data.rows.length} rows
            {scans ? ' · ' + scans + ' read as scans' : ''}
          </p>
        </div>
        <Badge tone={a.status === 'figures-match' ? 'green' : 'amber'}>
          {a.status === 'figures-match'
            ? 'Figures checked'
            : a.status === 'needs-review'
              ? 'Review differences'
              : 'Totals unverified'}
        </Badge>
      </header>
      <dl className="import-summary">
        <div>
          <dt>Printed total due</dt>
          <dd>{p.totalDue === undefined ? 'Not read' : fmt(p.totalDue)}</dd>
        </div>
        <div>
          <dt>Printed minimum due</dt>
          <dd>{p.minimumDue === undefined ? 'Not read' : fmt(p.minimumDue)}</dd>
        </div>
        <div>
          <dt>Previous balance</dt>
          <dd>{p.previousBalance === undefined ? 'Not read' : fmt(p.previousBalance)}</dd>
        </div>
        {m.statementDate && (
          <div>
            <dt>Statement date</dt>
            <dd>{reviewDate(m.statementDate)}</dd>
          </div>
        )}
        {dates.map((d) => (
          <div key={d.name}>
            <dt>{d.name}</dt>
            <dd>
              {d.display}
              {d.derived && <small> (year derived)</small>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="caption">
        Check individual rows against the PDF, even when figures match. This preview is not the amount remaining to pay.
      </p>
      {(a.completeness === 'review-needed' || !a.periodValid || data.issues.length > 0) && (
        <div className="notice">
          <strong>Source review needed.</strong>{' '}
          {!a.periodValid && 'At least one billing date is missing or conflicts. '}
          {a.completeness === 'review-needed' && 'The available rows may not be complete. '}
          {data.issues.length > 0 && (
            <ul>
              {data.issues.slice(0, 12).map((w) => (
                <li key={w.page + ':' + w.code}>
                  Page {w.page}: {issueLabels[w.code]}
                </li>
              ))}
              {data.issues.length > 12 && <li>{data.issues.length - 12} more page warnings.</li>}
            </ul>
          )}
        </div>
      )}
      <div className="import-table-scroll" tabIndex={0} role="region" aria-label="Statement amount checks">
        <table className="import-table">
          <caption>Printed and extracted amounts</caption>
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Printed</th>
              <th scope="col">Calculated</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            {a.checks.map((c) => (
              <tr key={c.field}>
                <th scope="row">{statementFieldLabels[c.field]}</th>
                <td>{c.printed === undefined ? 'Not read' : fmt(c.printed)}</td>
                <td>{fmt(c.extracted)}</td>
                <td className={c.difference ? 'import-diff' : ''}>
                  {c.difference === undefined ? 'Not checked' : signed(c.difference)}
                </td>
              </tr>
            ))}
            {!a.checks.length && (
              <tr>
                <td colSpan={4}>No independently printed movement totals were detected.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <dl className="import-summary import-row-totals">
        <div>
          <dt>Extracted charges</dt>
          <dd>{fmt(a.charges)}</dd>
        </div>
        <div>
          <dt>Extracted credits</dt>
          <dd>{fmt(a.credits)}</dd>
        </div>
        <div>
          <dt>Net movements</dt>
          <dd>{fmt(a.net)}</dd>
        </div>
      </dl>
      <div className="import-table-scroll" tabIndex={0} role="region" aria-label="Extracted statement rows">
        <table className="import-table">
          <caption>
            Extracted transactions ({Math.min(limit, data.rows.length)} of {data.rows.length})
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.slice(0, limit).map((row) => (
              <tr key={row.id}>
                <td>
                  {reviewDate(row.day)}
                  {row.time && <small>{row.time}</small>}
                  {row.postedDay && <small>Posted {reviewDate(row.postedDay)}</small>}
                </td>
                <th scope="row">
                  {row.description}
                  <small>
                    {kinds[displayedStatementKind(row)]} · Page {row.page}
                    {data.pages[row.page - 1] === 'ocr' ? ' · scan' : ''}
                  </small>
                </th>
                <td>
                  {row.direction === 'credit' ? 'Credit ' : 'Charge '}
                  {fmt(row.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit < data.rows.length && (
        <Button size="compact" onClick={() => setLimit((x) => x + 30)}>
          Show next rows
        </Button>
      )}
    </div>
  )
}
