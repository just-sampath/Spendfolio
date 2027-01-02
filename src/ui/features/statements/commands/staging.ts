import type { Command } from '../../../../domain/core/model'
import { reactivateStatementImport, statementImportId } from '../../../../domain/statements/statement-import'
import type { ParsedStatement, StatementImport } from '../../../../domain/statements/statement-import'
import type { StatementPreferences } from '../../../../domain/statements/statement-validation'

type Operation = { id: string; day: string }
type Staging = Operation & { card: string; defaultTime: string; issuerRounding?: number }

export function stageStatement(
  { sourceHash, data }: { sourceHash: string; data: ParsedStatement },
  { id, day, card, defaultTime, issuerRounding }: Staging,
) {
  const item: StatementImport = {
    type: 'statement-import',
    id: statementImportId(sourceHash),
    card,
    sourceHash,
    stagedOn: day,
    data,
    reviewed: { defaultTime, ...(issuerRounding === undefined ? {} : { issuerRounding }) },
  }
  const command: Command = { type: 'statement-import', id, day, label: 'Staged credit card PDF', staged: item }
  return { command, item }
}
/** The same PDF, taken up again after it was discarded. */
export function reuseStatement(previous: StatementImport, { id, day, card, defaultTime, issuerRounding }: Staging) {
  const command = {
    type: 'statement-import-reactivate' as const,
    id,
    day,
    label: 'Reuse discarded credit card PDF',
    previous: previous.id,
    card,
    defaultTime,
    ...(issuerRounding === undefined ? {} : { issuerRounding }),
  }
  return { command, item: reactivateStatementImport(previous, command) }
}
export const discardImportCommand = (operation: Operation, importId: string): Command => ({
  ...operation,
  type: 'statement-import-discard',
  label: 'Discard staged credit card PDF',
  importId,
})
export type StatementPreferenceChanges = Partial<Pick<StatementPreferences, 'missingTime' | 'tolerance'>>
export const importPreferencesCommand = (operation: Operation, changes: StatementPreferenceChanges): Command => ({
  ...operation,
  type: 'statement-preferences',
  label: 'Statement import settings',
  ...(changes.missingTime !== undefined ? { missingTime: changes.missingTime } : {}),
  ...(changes.tolerance !== undefined ? { tolerance: changes.tolerance } : {}),
})
/** The default leaves out the card's own rule, so the issuer's applies. */
export const closingPreferenceCommand = (
  operation: Operation,
  card: string,
  choice: 'default' | 'next' | 'current',
): Command => ({
  ...operation,
  type: 'card-closing-preference',
  label: 'Update closing date preference',
  card,
  ...(choice === 'default' ? {} : { nextBill: choice === 'next' }),
})
