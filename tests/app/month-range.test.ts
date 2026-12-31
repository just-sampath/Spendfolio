import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayInRange, monthInRange, trailingSixMonths, validDay } from '../../src/domain/core/math'

test('the six-month lookback stays within the supported calendar',()=>{
  const firstMonths=['1900-01','1900-02','1900-03','1900-04','1900-05','1900-06']
  for(const [index,month] of firstMonths.entries())assert.deepEqual(trailingSixMonths(month),firstMonths.slice(0,index+1))
  assert.deepEqual(trailingSixMonths('1900-07'),['1900-02','1900-03','1900-04','1900-05','1900-06','1900-07'])
  assert.deepEqual(trailingSixMonths('2027-01'),['2026-08','2026-09','2026-10','2026-11','2026-12','2027-01'])
  assert.deepEqual(trailingSixMonths('2199-12'),['2199-07','2199-08','2199-09','2199-10','2199-11','2199-12'])
})

test('month and day drafts are not accepted outside the journal calendar',()=>{
  for(const month of ['','0002-12','0020-12','0202-12','1899-12','1900-00','2026-13','2200-01']){
    assert.equal(monthInRange(month),false,month)
    assert.throws(()=>trailingSixMonths(month),/Choose a valid date/)
  }
  for(const month of ['1900-01','2025-12','2199-12'])assert.equal(monthInRange(month),true,month)
  for(const day of ['','0002-11-30','0020-11-30','0202-11-30','1899-12-31','1900-02-29','2026-02-30','2200-01-01']){
    assert.equal(dayInRange(day),false,day)
    assert.throws(()=>validDay(day),/Choose a valid date/)
  }
  for(const day of ['1900-01-01','2000-02-29','2026-11-30','2199-12-31'])assert.equal(dayInRange(day),true,day)
})
