import type { Command } from '../../../domain/model'
import type { Ledger } from '../../../data/repository'

type RestoreCommand = Extract<Command, { type: 'delete' | 'restore' }> & { type: 'restore' }

/** A committed restore and its optional credit verification are separate results. */
export async function restoreEntryOutcome(
  ledger: Pick<Ledger, 'command' | 'entry'>,
  command: RestoreCommand,
  verifyBillCredit: boolean,
): Promise<string> {
  await ledger.command(command)
  if (!verifyBillCredit) return 'Entry restored'
  try {
    const restored = await ledger.entry(command.id + ':restored')
    if (restored)
      return restored.statementCredit
        ? 'Entry restored'
        : 'Entry restored, but that bill no longer has room for its credit'
  } catch {
    /* The posting is already committed; the view could not verify its credit. */
  }
  return 'Entry restored, but this view could not verify its bill credit.'
}
