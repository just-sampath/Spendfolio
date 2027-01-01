import type { Budget, Rollup } from '../core/model'
import { sum } from '../core/math'
export const monthTarget = (budgets: Pick<Budget, 'amount' | 'category'>[]) =>
  budgets.find((budget) => budget.category === 'all')?.amount ?? sum(budgets.map((budget) => budget.amount))
/** The overall budget counts all of a month's spending; any other counts its own category. */
export const budgetSpent = (
  budget: Pick<Budget, 'category'>,
  roll: Pick<Rollup, 'spend' | 'categories'> | undefined,
) => (budget.category === 'all' ? (roll?.spend ?? 0) : (roll?.categories[budget.category] ?? 0))
/** What is left of a budget. It is below zero once the spending has gone over. */
export const budgetLeft = (budget: Pick<Budget, 'amount' | 'category'>, roll: Parameters<typeof budgetSpent>[1]) =>
  sum([budget.amount, -budgetSpent(budget, roll)])
