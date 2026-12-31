import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardBarScale, cardChartDayLabel } from '../../src/ui/features/cards/card-chart'

test('card charts fill the available signed range without clipping the compared period', () => {
  for (const [values, zero, heights] of [
    [[0, 0], 100, [0, 0]],
    [[100_00, 20_00], 100, [100, 20]],
    [[0, -40_00], 0, [0, 100]],
    [[30_00, -10_00], 75, [75, 25]],
  ] as const) {
    const scale = cardBarScale([...values])
    assert.equal(scale.zero, zero)
    assert.deepEqual(values.map(scale.height), [...heights])
  }
  assert.equal(cardChartDayLabel(22, 22), '22')
  assert.equal(cardChartDayLabel(19, 22), '19–22')
})
