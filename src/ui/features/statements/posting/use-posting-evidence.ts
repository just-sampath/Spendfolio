import { addMonths, LAST_DAY } from '../../../../domain/core/math'
import type { Account, Claim, Entry } from '../../../../domain/core/model'
import { previousPayer, purchasesToLink } from '../../../../domain/statements/statement-choices'
import type { ReviewPosting } from '../../../../domain/statements/statement-reconciliation'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import { useRead } from '../../../shared/components/reading'
import type { ScreenProps } from '../../../shared/core/types'

export type PurchaseChoice = { e: Entry; claim: Claim }
/** What the posting form reads from the book, and what it cannot post without. */
export function usePostingEvidence({
  ledger,
  rev,
  card,
  effective,
  kind,
  description,
  purchase,
  liquid,
}: {
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
  card: Account['id']
  effective: string
  kind: ReviewPosting['kind'] | ''
  description: StatementImportRow['description']
  purchase: string
  liquid: Account[]
}) {
  const needsPurchase = kind === 'refund' || kind === 'cashback' || kind === 'payment'
  const paymentScope =
    kind === 'payment'
      ? JSON.stringify([card, effective, liquid.map((account) => [account.id, account.name])])
      : undefined
  const historyScope = needsPurchase ? JSON.stringify([card, effective]) : undefined
  const historyRead = useRead(historyScope, rev, async () => {
    const entries = await ledger.movements(card, addMonths(effective, -6), effective)
    return { entries, previousPayer: previousPayer(entries) }
  })
  const laterAccountsRead = useRead(paymentScope, rev, async () => {
    const accounts = await Promise.all(
      liquid.map(async (account) =>
        (await ledger.movements(account.id, effective, LAST_DAY))
          .filter((entry) => entry.kind === 'opening')
          .map((entry) => ({ name: account.name, day: entry.day })),
      ),
    )
    return accounts.flat()
  })
  const history = historyRead.updating ? undefined : historyRead.value
  // The source suggestion and original-purchase choices share the same card history read.
  const preferredAccount = history?.previousPayer
  const suggestedFrom =
    preferredAccount && liquid.some((account) => account.id === preferredAccount) ? preferredAccount : ''
  const addedLater = laterAccountsRead.updating ? [] : (laterAccountsRead.value ?? [])
  const purchaseRead = useRead<PurchaseChoice[]>(history ? historyScope : undefined, rev, async () => {
    const active = purchasesToLink(history?.entries ?? [], description)
    return (
      await Promise.all(
        active.map(async (entry) => {
          const claim = await ledger.document<Claim>(entry.id)
          return claim?.type === 'claim' && !claim.reversed ? { e: entry, claim } : undefined
        }),
      )
    ).flatMap((choice) => (choice ? [choice] : []))
  })
  const purchases = history && !purchaseRead.updating ? (purchaseRead.value ?? []) : []
  const pickedPurchase = purchases.find((choice) => choice.e.id === purchase)
  // While the purchases are read again nothing is known yet.
  const purchaseGone = Boolean(purchase && history && purchaseRead.value && !purchaseRead.updating && !pickedPurchase)
  const paymentUnverified =
    kind === 'payment' && (!history || laterAccountsRead.value === undefined || laterAccountsRead.updating)
  const originalUnverified = (kind === 'refund' || Boolean(needsPurchase && purchase)) && !pickedPurchase
  return {
    needsPurchase,
    historyRead,
    laterAccountsRead,
    purchaseRead,
    suggestedFrom,
    addedLater,
    purchases,
    pickedPurchase,
    purchaseGone,
    paymentUnverified,
    originalUnverified,
  }
}
