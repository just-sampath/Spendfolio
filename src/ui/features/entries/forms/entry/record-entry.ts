import type { Account } from '../../../../../domain/core/model'
import type { Ledger } from '../../../../../data/core/repository'
import type { SubmittedForm } from '../../../../shared/forms/form-data'
import type { EntryRequest } from '../../../../shared/core/types'
import { entryCommand } from '../../commands/entry'
import { entryHasField, entryField } from '../../field-contract'
import { requireBalanceAccount } from './balance-account'
import { requirePurchaseSelection } from '../../fields/entry-link'
import type { EntryLink } from '../../fields/entry-link'

/** Checks the submitted form against what was on screen, then posts the entry it asks for. */
export async function recordEntry(
  form: SubmittedForm,
  {
    ledger,
    req,
    balanceAccount,
    purchaseLink,
    settlement,
    base,
    options,
  }: {
    ledger: Pick<Ledger, 'command'>
    req: Pick<EntryRequest, 'purchase'>
    balanceAccount: Account | undefined
    purchaseLink: EntryLink
    settlement: EntryRequest['settlement']
    base: Parameters<typeof entryCommand>[1]
    options: Parameters<typeof entryCommand>[2]
  },
) {
  requireBalanceAccount(options.mode, balanceAccount, form)
  if (entryHasField(options.mode, entryField.purchase))
    requirePurchaseSelection(
      form,
      purchaseLink,
      req.purchase,
      options.mode.startsWith('settle') && settlement ? false : undefined,
    )
  const { command, attachment } = await entryCommand(form, base, options)
  await ledger.command(command, attachment)
}
