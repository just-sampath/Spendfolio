import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { EmiPart, ReviewDecision } from '../../src/domain/statements/statement-reconciliation'
import { reviewGroup } from '../../src/domain/statements/statement-choices'

type Made = [day: string, description: string, amount: number, kind?: StatementImportRow['kind']]
/** A made-up HDFC statement, numbered as an import numbers its lines. */
function statement(...made: Made[]) {
  const rows = made.map(([day, description, amount, kind = 'emi'], index) => ({
    ...{ id: 'row:' + (index + 1), day, description, amount, kind, time: '00:00' },
    ...{ direction: 'charge', bucket: 'transactions', page: 1 },
  })) as StatementImportRow[]
  return { source: { data: { issuer: 'hdfc', rows } } as unknown as StatementImport, rows }
}
const phone = () =>
  statement(
    ['2026-11-12', 'PHONE PRINCIPAL', 4000_00],
    ['2026-11-19', 'PHONE INTEREST', 202_47],
    ['2026-11-20', 'PHONE EMI CHARGE', 99_01, 'fees'],
    ['2026-11-12', 'FICTIONAL SHOP', 1234_56, 'purchase'],
  )
const parts: Record<string, EmiPart> = { 'row:1': 'principal', 'row:2': 'interest', 'row:3': 'fee' }
const ids = (rows: StatementImportRow[]) => rows.map((row) => row.id)

test('a line alone is posted alone, and can be grouped with lines up to seven days away', () => {
  const { source, rows } = phone()
  const alone = reviewGroup(source, rows[0], [], false, parts)
  assert.deepEqual([alone.groupable, alone.valid, alone.amount], [true, true, 4000_00])
  assert.deepEqual(alone.refs, [{ row: 'row:1' }])
  // The third line is eight days away, and a shop purchase is not part of an EMI.
  assert.deepEqual(ids(alone.eligible), ['row:1', 'row:2'])
  const far = statement(['2026-11-12', 'PHONE PRINCIPAL', 4000_00], ['2026-11-20', 'PHONE INTEREST', 202_47])
  const single = reviewGroup(far.source, far.rows[0], [], false, {})
  assert.deepEqual([single.groupable, single.eligible], [false, []])
})

test('a group takes the chosen lines that may join, and bills their exact total', () => {
  const { source, rows } = phone()
  const group = reviewGroup(source, rows[0], [], true, parts)
  assert.deepEqual(group.refs, [
    { row: 'row:1', component: 'principal' },
    { row: 'row:2', component: 'interest' },
  ])
  assert.deepEqual([group.valid, group.amount], [true, 4202_47])

  const linked = [{ mode: 'link', rows: [{ row: 'row:2' }] }] as ReviewDecision[]
  const after = reviewGroup(source, rows[0], linked, true, parts)
  assert.deepEqual([ids(after.eligible), after.amount], [['row:1'], 4000_00])
  const skipped = [{ mode: 'skip', rows: [{ row: 'row:2' }] }] as ReviewDecision[]
  assert.deepEqual(ids(reviewGroup(source, rows[0], skipped, true, parts).eligible), ['row:1', 'row:2'])

  const without = reviewGroup(source, rows[0], [], true, { 'row:2': 'interest' })
  assert.deepEqual([without.valid, without.amount], [false, 4000_00])
})

test('a group holds at most 24 lines, chosen from the first 70 that may join', () => {
  const many = statement(...Array.from({ length: 72 }, (): Made => ['2026-11-12', 'PHONE INTEREST', 10_01]))
  const chosen = (count: number) =>
    Object.fromEntries(many.rows.slice(0, count).map((row) => [row.id, 'interest' as const]))
  const full = reviewGroup(many.source, many.rows[0], [], true, chosen(24))
  assert.deepEqual([full.eligible.length, full.refs.length, full.valid, full.amount], [70, 24, true, 240_24])
  const over = reviewGroup(many.source, many.rows[0], [], true, chosen(25))
  assert.deepEqual([over.refs.length, over.valid, over.amount], [25, false, 10_01])
  assert.equal(reviewGroup(many.source, many.rows[0], [], true, chosen(72)).refs.length, 70)
})

test('lines that the issuer names as one installment are posted together and not regrouped', () => {
  const { source, rows } = statement(
    ['2026-11-13', 'EMI PRIN NBR 10001 4/6', 4024_02],
    ['2026-11-13', 'EML INT NBR 10001 4/6', 152_79, 'fees'],
  )
  for (const group of [false, true]) {
    const issued = reviewGroup(source, rows[0], [], group, {})
    assert.deepEqual(issued.refs, [
      { row: 'row:1', component: 'principal' },
      { row: 'row:2', component: 'interest' },
    ])
    assert.deepEqual([issued.groupable, issued.eligible, issued.valid, issued.amount], [false, [], true, 4176_81])
  }
})
