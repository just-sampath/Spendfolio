import type { CardComponents, Claim } from '../../../../domain/model'
import { parseMoney } from '../../../../domain/math'
import { emiParts } from '../../../../domain/statement-reconciliation'
import type { ReviewPosting } from '../../../../domain/statement-reconciliation'

export function reviewPosting(
  f: FormData,
  choices: {
    kind: ReviewPosting['kind']
    availableDate: string
    timeFilled: boolean
    paidSources: number
    pickedPurchase?: { claim: Claim }
    grouped: boolean
    plan: string
  },
): ReviewPosting | undefined {
  const { kind, availableDate, timeFilled, paidSources, pickedPurchase, grouped, plan } = choices
  const get = (k: string) => String(f.get(k) ?? ''),
    money = (k: string) => parseMoney(get(k) || '0')
  const meta = {
    day: availableDate,
    time: get('time'),
    label: get('label'),
    ...(timeFilled ? { timeFilled: true as const } : {}),
  }
  let posting: ReviewPosting
  if (kind === 'purchase')
    posting = { ...meta, kind, category: get('category'), ...(get('project') ? { project: get('project') } : {}) }
  else if (kind === 'fees') posting = { ...meta, kind }
  else if (kind === 'payment') {
    const funding = Array.from({ length: paidSources }, (_, i) => ({
      account: get('fund-account-' + i),
      amount: money('fund-amount-' + i),
    }))
    const link = get('purchase')
    posting = { ...meta, kind, funding, ...(link ? { purchase: link } : {}) }
  } else if (kind === 'refund') {
    const shared = pickedPurchase?.claim.shares ?? []
    posting = {
      ...meta,
      kind,
      purchase: get('purchase'),
      ...(shared.length
        ? {
            allocation: {
              own: money('own'),
              shares: shared.map((s) => ({ person: s.person, amount: money(s.person) })),
            },
          }
        : {}),
    }
  } else if (kind === 'cashback') posting = { ...meta, kind, ...(get('purchase') ? { purchase: get('purchase') } : {}) }
  else if (kind === 'reward-credit') posting = { ...meta, kind, points: Number(get('points')) }
  else if (kind === 'emi-tax') return
  else
    posting = {
      ...meta,
      kind,
      plan,
      installment: get('installment'),
      ...(!grouped
        ? { components: Object.fromEntries(emiParts.map((k) => [k, money(k)])) as unknown as CardComponents }
        : {}),
      ...(get('remaining') ? { remaining: money('remaining') } : {}),
    }
  return posting
}
