import { holdingKinds } from '../../../../../domain/core/model'
import type { Account } from '../../../../../domain/core/model'
import { must } from '../../../../../domain/core/math'
import { ownAccounts } from '../../../../shared/core/arrange'
import type { EntryMode, Workspace } from '../../../../shared/core/types'
import { entryField } from '../../field-contract'
import { fieldText } from '../../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../../shared/forms/form-data'

export type BalanceMode = Extract<EntryMode, 'adjustment' | 'valuation'>
export const isBalanceMode = (mode: string): mode is BalanceMode => mode === 'adjustment' || mode === 'valuation'

/** Resolve only an eligible, live account; do not silently fall back to another account. */
export function balanceAccountSelection(
  data: Pick<Workspace, 'accounts' | 'plans'>,
  mode: EntryMode,
  targets: Record<BalanceMode, string>,
) {
  if (!isBalanceMode(mode)) return { accounts: [], account: undefined }
  const accounts = (
    mode === 'valuation' ? data.accounts.filter((a) => holdingKinds.includes(a.kind)) : ownAccounts(data)
  ).filter((a) => !a.archived)
  const account = accounts.find((a) => a.id === targets[mode])
  return { accounts, account }
}

/** This is also enforced at submission so a changed DOM cannot redirect the confirmed amount. */
export function requireBalanceAccount(mode: EntryMode, account: Account | undefined, form: SubmittedForm) {
  if (isBalanceMode(mode))
    must(
      account && fieldText(form, entryField.account) === account.id,
      'Choose the account shown in this balance change before saving.',
    )
}
