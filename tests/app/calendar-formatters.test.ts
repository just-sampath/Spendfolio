import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addMonths, dateName, FIRST_DAY, LAST_DAY, monthName } from '../../src/domain/core/math'

test('calendar labels keep the same en-IN UTC output across supported date boundaries', () => {
  const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const datedYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const longMonth = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
  const monthYear = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  for (const day of [FIRST_DAY, '1900-02-28', '1999-12-31', '2000-01-01', '2000-02-29', '2026-09-30', '2028-02-29', '2100-02-28', LAST_DAY]) {
    const month = day.slice(0, 7)
    const date = new Date(day + 'T12:00:00Z')
    const monthStart = new Date(month + '-01T12:00:00Z')
    assert.equal(dateName(day), shortDate.format(date), day)
    assert.equal(dateName(day, false), shortDate.format(date), day)
    assert.equal(dateName(day, true), datedYear.format(date), day)
    assert.equal(monthName(month), monthYear.format(monthStart), month)
    assert.equal(monthName(month, true), monthYear.format(monthStart), month)
    assert.equal(monthName(month, false), longMonth.format(monthStart), month)
  }
  assert.throws(() => dateName('not-a-date'), RangeError)
  assert.throws(() => monthName('not-a-month'), RangeError)
})

test('formatting a 360-row schedule reuses date and month formatters', () => {
  const dates = Array.from({ length: 360 }, (_, index) => addMonths('2026-01-31', index))
  const original = Intl.DateTimeFormat
  let constructions = 0
  Intl.DateTimeFormat = new Proxy(original, {
    construct(target, argumentsList, newTarget) {
      constructions++
      return Reflect.construct(target, argumentsList, newTarget)
    },
  })
  try {
    for (const day of dates) {
      const month = day.slice(0, 7)
      dateName(day)
      dateName(day, true)
      monthName(month)
      monthName(month, false)
    }
  } finally {
    Intl.DateTimeFormat = original
  }
  assert.equal(constructions, 0)
})
