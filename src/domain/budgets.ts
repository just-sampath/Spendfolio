import type { Budget, Rollup } from './model'
import { sum } from './math'
export const monthTarget = (budgets: Pick<Budget, 'amount' | 'category'>[]) =>
  budgets.find((budget) => budget.category === 'all')?.amount ?? sum(budgets.map((budget) => budget.amount))
/** The overall budget counts all of a month's spending; any other counts its own category. */
export const budgetSpent = (
  budget: Pick<Budget, 'category'>,
  roll: Pick<Rollup, 'spend' | 'categories'> | undefined,
) => (budget.category === 'all' ? (roll?.spend ?? 0) : (roll?.categories[budget.category] ?? 0))
