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
