import { trailingSixMonths } from '../../../domain/core/math'
import type { Rollup } from '../../../domain/core/model'

/** The six months a cash chart shows, or fewer when the range starts later. */
export const cashMonths = (rolls: Rollup[] | undefined, month: string, fromMonth?: string) =>
  trailingSixMonths(month)
    .filter((chartMonth) => !fromMonth || chartMonth >= fromMonth)
    .map((chartMonth) => {
      const roll = rolls?.find((row) => row.month === chartMonth)
      return { month: chartMonth, cashIn: roll?.cashIn ?? 0, cashOut: roll?.cashOut ?? 0 }
    })
export const cashMoved = (items: ReturnType<typeof cashMonths>) =>
  items.some(({ cashIn, cashOut }) => cashIn !== 0 || cashOut !== 0)
const inIndia = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
/** Whole rupees in the units people say aloud: ₹500, ₹2.5k, ₹1.5L, ₹2Cr. */
export const shortRupees = (n: number) =>
  n < 1000
    ? '₹' + inIndia(n)
    : n < 100_000
      ? '₹' + inIndia(n / 1000) + 'k'
      : n < 10_000_000
        ? '₹' + inIndia(n / 100_000) + 'L'
        : '₹' + inIndia(n / 10_000_000) + 'Cr'
/** Four evenly spaced marks from zero to a round figure at or above `max` paise. */
export function chartAxis(max: number): { top: number; marks: { value: number; label: string }[] } {
  const third = Math.max(1, max / 300),
    size = 10 ** Math.floor(Math.log10(third))
  const step = size * [1, 2, 2.5, 5, 10].find((n) => size * n >= third - 1e-9 && Number.isInteger(size * n))!
  return { top: step * 300, marks: [3, 2, 1, 0].map((n) => ({ value: n * step * 100, label: shortRupees(n * step) })) }
}
