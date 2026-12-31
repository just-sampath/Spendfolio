import { useState } from 'react'
import type { Account } from '../../../../../domain/core/model'
import type { EntryMode, Workspace } from '../../../../shared/core/types'
import { balanceAccountSelection, isBalanceMode } from './balance-account'
import type { BalanceMode } from './balance-account'

/** The account of a balance change. An adjustment and a valuation each keep their own. */
export function useBalanceTargets(
  data: Pick<Workspace, 'accounts' | 'plans'>,
  mode: EntryMode,
  initial: string,
  resetValuation: (account?: Account) => void,
) {
  const [targets, setTargets] = useState<Record<BalanceMode, string>>({ adjustment: initial, valuation: initial })
  const { accounts, account } = balanceAccountSelection(data, mode, targets)
  function setBalanceAccount(id: string) {
    if (!isBalanceMode(mode)) return
    const next = accounts.find((candidate) => candidate.id === id)
    setTargets((current) => ({ ...current, [mode]: next?.id ?? '' }))
    // An absolute value belongs to the selected holding, not the earlier holding's default.
    if (mode === 'valuation' && next?.id !== account?.id) resetValuation(next)
  }
  return { balanceAccounts: accounts, balanceAccount: account, setBalanceAccount }
}
