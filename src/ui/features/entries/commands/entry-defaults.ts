import type {
  Account,
  Obligation,
  Entry,
  Subscription,
  RewardProgram,
  Holding,
  Template,
} from '../../../../domain/core/model'
import type { EntryMode, EntryRequest } from '../../../shared/core/types'
import { safeValue } from '../../../../domain/cards/rewards'
import { noteLabel } from './meta'

/** The types that need only a note. The editor offers them first. */
export const everyday = ['purchase', 'income', 'transfer'] as const
export const everydayKind = (kind: string) => everyday.find((name) => name === kind)

export function oneNoteEntry(req: EntryRequest, mode: EntryMode) {
  return (
    req.kind === 'entry' &&
    Boolean(everydayKind(mode)) &&
    !req.action &&
    !req.template &&
    !req.holding &&
    !req.subscription
  )
}

/** Whether an everyday entry was named by its note, or by its type for want of one.
 * A name equal to the merchant may have been typed, so it stays a name. */
export const namedByNote = (entry: Entry, typeName: string) =>
  Boolean(everydayKind(entry.kind)) &&
  entry.label === (noteLabel(entry.note) || (entry.merchant ? undefined : typeName))

export function entryDefaults(
  req: {
    action?: 'correct' | 'duplicate'
    source?: Entry
    subscription?: string
    holding?: string
    template?: string
    account?: string
    settlement?: Pick<Obligation, 'label' | 'day' | 'person' | 'remaining'>
  },
  data: {
    subscriptions: Subscription[]
    holdings: Holding[]
    templates: Template[]
    accounts: Account[]
    rewardPrograms: RewardProgram[]
  },
) {
  const renewed = req.action === 'correct' ? req.source?.linked : undefined,
    sub = data.subscriptions.find((x) => x.id === req.subscription || x.id === renewed)
  const template = data.templates.find((x) => x.id === req.template)
  const insurance = data.holdings.find((x) => x.id === req.holding || x.id === renewed)
  const dup = req.action ? req.source : undefined
  const sourceFunds =
    dup?.split ??
    (dup?.kind === 'purchase'
      ? dup.legs
          .filter((l) => !l.account.startsWith('@') && l.delta < 0)
          .map((l) => ({ account: l.account, amount: -l.delta }))
      : undefined)
  const paidBy = req.account ?? sourceFunds?.[0]?.account ?? sub?.account ?? template?.account
  // A correction starts from the points it used. A copy has not used any, so it
  // starts from the full price.
  const spent = dup?.rewardUse,
    program = data.rewardPrograms.find(
      (x) => x.card === spent?.card && x.checkout && data.accounts.some((a) => a.id === x.card && !a.archived),
    )
  const samePoints =
    req.action === 'correct' && spent && safeValue(program?.checkout, spent.points) === spent.value ? spent : undefined
  const discounted = samePoints ?? (req.action === 'duplicate' ? spent : undefined)
  const settlement = req.settlement
  const amountDefault = dup
    ? dup.amount + (discounted?.value ?? 0)
    : settlement
      ? Math.abs(settlement.remaining)
      : (sub?.amount ?? insurance?.expected ?? template?.amount)
  return {
    renewed,
    sub,
    template,
    insurance,
    dup,
    sourceFunds,
    paidBy,
    spent,
    samePoints,
    discounted,
    settlement,
    amountDefault,
  }
}
