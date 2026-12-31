import { parseMoney } from '../../../../domain/core/math'
import type { EntryMode } from '../../../shared/core/types'

export const typedMoney = (raw: string | undefined): number | undefined => {
  try {
    return raw?.trim() ? parseMoney(raw) : undefined
  } catch {
    return undefined
  }
}

export function entryAmountError(raw: string, mode: EntryMode) {
  if (!raw.trim()) return 'Enter an amount.'
  const n = typedMoney(raw)
  if (n === undefined) return 'Enter an amount with no more than two decimal places.'
  if (mode === 'valuation') return n < 0 ? 'Enter zero or a positive value.' : ''
  if (mode === 'adjustment') return n === 0 ? 'Enter a non-zero change.' : ''
  return n <= 0 ? 'Enter an amount greater than zero.' : ''
}
