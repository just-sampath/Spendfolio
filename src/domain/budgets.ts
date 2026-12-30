import type { Budget } from './model'
import { sum } from './math'
export const monthTarget = (budgets: Pick<Budget, 'amount' | 'category'>[]) =>
  budgets.find((budget) => budget.category === 'all')?.amount ?? sum(budgets.map((budget) => budget.amount))
