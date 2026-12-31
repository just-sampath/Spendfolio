import { isTime } from '../../../../domain/core/math'
import type { BulkStatementRow } from '../../../../domain/statements/statement-session'

export type BulkDraft = { checked: boolean; time: string; name: string; category: string; timeFilled: boolean }

/** The rows to add, or the first selected row that can't be added yet. */
export function bulkRows(
  selected: { row: { id: string }; autoKind?: string }[],
  drafts: Record<string, BulkDraft>,
): { rows: BulkStatementRow[] } | { invalid: string } {
  const invalid = selected.find((x) => {
    const d = drafts[x.row.id]
    return !isTime(d.time) || !d.name.trim() || (x.autoKind === 'purchase' && !d.category)
  })
  if (invalid) return { invalid: invalid.row.id }
  return {
    rows: selected.map((x) => {
      const d = drafts[x.row.id]
      return {
        row: x.row.id,
        time: d.time,
        name: d.name.trim(),
        ...(x.autoKind === 'purchase' ? { category: d.category } : {}),
        ...(d.timeFilled ? { timeFilled: true as const } : {}),
      }
    }),
  }
}
