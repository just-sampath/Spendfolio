import { useState } from 'react'
import type { Claim } from '../../../../../domain/core/model'
import { must } from '../../../../../domain/core/math'
import { useRead } from '../../../../shared/components/reading'
import type { EntryMode, EntryRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useChoiceByMode } from './use-choice-by-mode'
import type { EntryLink } from '../../fields/entry-link'
import { entryLinkId, useCurrentLink } from '../../fields/entry-link'

/** The entries that the form starts from or points to, and what the ledger says about them. */
export function useEntrySources(
  req: EntryRequest,
  p: Pick<FormProps['p'], 'data' | 'rev' | 'ledger'>,
  mode: EntryMode,
) {
  const { data } = p
  const needsOriginal = req.kind === 'entry' && (mode === 'amend' || mode === 'reversal')
  const original = req.source ?? (needsOriginal ? data.recent.find((entry) => entry.id === req.purchase) : undefined)
  const originalRead = useRead(needsOriginal && !original ? req.purchase : undefined, p.rev, async () => {
    const entry = await p.ledger.entry(req.purchase!)
    must(entry, 'The original entry could not be found.')
    return entry
  })
  const originalEntry = original ?? originalRead.value
  const [pickedLink, setEntryLink] = useChoiceByMode<EntryLink>(mode, { kind: 'none' })
  const purchaseLink = useCurrentLink(pickedLink, p)
  const refundPurchase = req.kind === 'entry' && mode === 'refund' ? entryLinkId(purchaseLink, req.purchase) : undefined
  const refundRead = useRead(refundPurchase, p.rev, async () => {
    const claim = await p.ledger.document<Claim>(refundPurchase!)
    must(claim?.type === 'claim' && !claim.reversed, 'A refund must link to an active original purchase.')
    return claim
  })
  const claim = refundRead.value
  const displayedClaim = claim ?? (refundRead.lastValue?.id === refundPurchase ? refundRead.lastValue : undefined)
  const [refundOwner, setRefundOwner] = useState<{ purchase: string; manual: boolean }>()
  const manualRefund = refundOwner?.purchase === refundPurchase && Boolean(refundOwner?.manual)
  const refundReady = Boolean(claim && !refundRead.error && !refundRead.loading && !refundRead.updating)
  const sourceBlocked = (needsOriginal && !originalEntry) || (req.kind === 'entry' && mode === 'refund' && !refundReady)
  return {
    needsOriginal,
    original,
    originalRead,
    originalEntry,
    claim,
    displayedClaim,
    refundPurchase,
    refundRead,
    refundReady,
    sourceBlocked,
    purchaseLink,
    setEntryLink,
    manualRefund,
    setRefundOwner,
  }
}
