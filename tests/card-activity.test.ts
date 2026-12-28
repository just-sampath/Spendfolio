import test from 'node:test'
import assert from 'node:assert/strict'
import { cardMovementSelection,inMovementCycle } from '../src/data/card-activity'
import type { Entry, Statement } from '../src/domain/model'
function bill(id:string,start:string,close:string):Statement{return {type:'statement',id,name:id,card:'card',start,close,due:'2026-12-29',total:10000,minimum:1000,ledger:10000,rounding:false,paid:0}}
function movement(day:string,statement?:string):Entry{return {id:day,day,time:'13:12',kind:'cashback',label:'Credit',amount:100,own:0,legs:[{account:'card',delta:100},{account:'@income',delta:-100}],income:0,spend:0,cashback:100,refund:0,cashIn:0,cashOut:0,statementCredit:statement?{id:statement,amount:100}:undefined}}
test('calendar month uses actual dates while adjacent recorded cycles preserve explicit after-close entries',()=>{
  const a=bill('nov','2026-10-13','2026-11-12'),b=bill('dec','2026-11-13','2026-12-12')
  const bills=[b,a]
  const ordinary=movement('2026-12-12'),after=movement('2026-12-12','dec')
  const previousAfter=movement('2026-11-12','nov')
  const current=cardMovementSelection('card',bills,'dec','2026-12','2026-12-28')
  assert.deepEqual(current.filters,{account:'card',from:'2026-11-12',through:'2026-12-12'})
  assert.equal(inMovementCycle(ordinary,current.movementCycle),true)
  assert.equal(inMovementCycle(after,current.movementCycle),false)
  assert.equal(inMovementCycle(previousAfter,current.movementCycle),true)
  assert.equal(inMovementCycle(movement('2026-11-12'),current.movementCycle),false)
  const pending=cardMovementSelection('card',bills,'unbilled','2026-12','2026-12-28')
  assert.equal(inMovementCycle(after,pending.movementCycle),true)
  assert.equal(inMovementCycle(ordinary,pending.movementCycle),false)
  const cal=cardMovementSelection('card',bills,'calendar','2026-12','2026-12-28')
  assert.deepEqual(cal.filters,{account:'card',from:'2026-12-01',through:'2026-12-31'})
  assert.equal(cal.movementCycle,undefined);assert.equal(inMovementCycle(after,cal.movementCycle),true)
  assert.deepEqual(cardMovementSelection('card',[],'calendar','2028-02','2028-02-01').filters,{account:'card',from:'2028-02-01',through:'2028-02-29'})
  const gaps=[bill('later','2026-12-01','2026-12-31'),a]
  assert.equal(cardMovementSelection('card',gaps,'later','2026-12','2026-12-28').filters.from,'2026-12-01')
})
