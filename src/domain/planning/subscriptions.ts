import type { Subscription } from '../core/model'
import { sum } from '../core/math'
export const monthlyCost = (subscriptions: Pick<Subscription, 'amount' | 'cadence'>[]) =>
  Math.round(sum(subscriptions.map((s) => Math.round(s.amount / { monthly: 1, quarterly: 3, yearly: 12 }[s.cadence]))))
