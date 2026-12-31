import { sum } from '../core/math'
import type { Entry, Catalog, Id } from '../core/model'
import { hdfcLaterTax, installmentEvidence, installmentParts } from './statement-emi'
import type { StatementImportRow, StatementImport } from './statement-import'
import { isReviewLink, possibleEmiRow, sourceRow } from './statement-reconciliation'
import type { EmiPart, ReviewDecision, ReviewRowRef } from './statement-reconciliation'
import { dayDistance } from './statement-rows'
import type { ValidationItem, StatementValidation } from './statement-validation'
import { normalizeMerchant, statementTime } from './statement-validation'
export function purchasesToLink(entries: Entry[], description: string) {
  const when = (entry: Entry) => entry.day + (entry.time ?? '')
  const shop = normalizeMerchant(description)
  const related = (entry: Entry) => Number(normalizeMerchant(entry.merchant ?? entry.label) === shop)
  return entries
    .filter((entry) => entry.kind === 'purchase' && !entry.hidden && !entry.voided)
    .sort((first, second) => related(second) - related(first) || when(second).localeCompare(when(first)))
    .slice(0, 200)
}
export function previousPayer(entries: Entry[]) {
  const previous = entries
    .filter((entry) => entry.kind === 'card-payment' && !entry.hidden && !entry.voided && entry.split?.length === 1)
    .sort((first, second) => (second.day + (second.time ?? '')).localeCompare(first.day + (first.time ?? '')))[0]
  return previous?.split?.[0]?.account
}
type Choice = Pick<ValidationItem, 'autoKind' | 'preset'> & { row: StatementImportRow }
export function bulkDefaults(
  rows: Choice[],
  statement: StatementImport,
  catalog: Catalog,
  warning: boolean,
  preferences: StatementValidation['preferences'],
  defaultTime?: string,
) {
  const activeCategories = catalog.categories.filter((x) => !x.archived && x.id !== 'fees')
  const other = activeCategories.find((x) => x.id === 'other')?.id ?? ''
  const defaults = Object.fromEntries(
    rows.map((item) => {
      const time = statementTime(item.row, statement)
      return [
        item.row.id,
        {
          checked: !warning,
          time: time ?? defaultTime ?? preferences.missingTime,
          name: (item.preset?.name ?? item.row.description).slice(0, 100),
          category: activeCategories.some((category) => category.id === item.preset?.category)
            ? item.preset!.category!
            : other,
          timeFilled: time === undefined,
        },
      ]
    }),
  )
  return { defaults, activeCategories, other }
}
export function sameShop(rows: Choice[], row: StatementImportRow) {
  // This is a suggestion for other rows with the same issuer narration, not a merchant rename.
  const merchant = normalizeMerchant(row.description)
  return rows
    .filter((other) => other.autoKind === 'purchase' && normalizeMerchant(other.row.description) === merchant)
    .map((other) => other.row.id)
}

/** The source lines that one posting or link from a row would use, and what they bill together. */
export function reviewGroup(
  source: StatementImport,
  row: StatementImportRow,
  decisions: readonly ReviewDecision[],
  group: boolean,
  parts: Record<Id, EmiPart>,
) {
  const issuerInstallment = installmentEvidence(source, row)
  const issuerRefs = issuerInstallment ? installmentParts(source, row) : []
  const nearby = (other: StatementImportRow) => possibleEmiRow(other) && dayDistance(other.day, row.day) <= 7
  const groupable =
    !issuerInstallment &&
    !hdfcLaterTax(source, row) &&
    possibleEmiRow(row) &&
    source.data.rows.some((other) => other.id !== row.id && nearby(other))
  const eligible = groupable
    ? source.data.rows
        .filter(
          (other) =>
            nearby(other) && !decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => ref.row === other.id)),
        )
        .slice(0, 70)
    : []
  const refs: ReviewRowRef[] = issuerRefs.length
    ? issuerRefs
    : group
      ? Object.entries(parts)
          .map(([id, component]) => ({ row: id, component }))
          .filter((ref) => eligible.some((other) => other.id === ref.row))
      : [{ row: row.id }]
  const valid = issuerRefs.length > 0 || !group || (refs.some((ref) => ref.row === row.id) && refs.length <= 24)
  const amount =
    issuerRefs.length > 1 || (group && valid) ? sum(refs.map((ref) => sourceRow(source, ref.row).amount)) : row.amount
  return { groupable, eligible, refs, valid, amount }
}
