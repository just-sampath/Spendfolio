/** Share one signed scale across the visible bars of both periods. Percentages are only for layout. */
export function cardBarScale(values: number[]) {
  const positive = Math.max(0, ...values)
  const negative = -Math.min(0, ...values)
  const scale = positive + negative || 1
  return {
    zero: positive || negative ? (positive / scale) * 100 : 100,
    height: (value: number) => (Math.abs(value) / scale) * 100,
  }
}

export function cardChartDayLabel(first: number, last: number) {
  return first === last ? String(first) : first + '–' + last
}
