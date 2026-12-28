import test from 'node:test'
import assert from 'node:assert/strict'
import { cardMovementSelection, nearClose,inMovementCycle } from '../src/data/card-activity'
import type { Entry, Statement } from '../src/domain/model'
function bill(id:string,start:string,close:string):Statement{return {type:'statement',id,name:id,card:'card',start,close,due:'2026-12-29',total:10000,minimum:1000,ledger:10000,rounding:false,paid:0}}
function movement(day:string,statement?:string):Entry{return {id:day,day,time:'13:12',kind:'cashback',label:'Credit',amount:100,own:0,legs:[{account:'card',delta:100},{account:'@income',delta:-100}],income:0,spend:0,cashback:100,refund:0,cashIn:0,cashOut:0,statementCredit:statement?{id:statement,amount:100}:undefined}}
test('calendar month uses actual dates while adjacent recorded cycles preserve explicit after-close entries',()=>{
  const a=bill('nov','2026-10-13','2026-11-12'),b=bill('dec','2026-11-13','2026-12-12')
  const bills=[b,a]
  const ordinary=movement('2026-12-12'),after=movement('2026-12-12','dec')
  const previousAfter=movement('2026-11-12','nov')
  const current=cardMovementSelection('card',bills,'dec','2026-12','2026-12-28')
  // The query reaches back to the earlier cycle's start for charges moved to this bill.
  assert.deepEqual(current.filters,{account:'card',from:'2026-10-13',through:'2026-12-12',cycle:current.movementCycle})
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
  const later=cardMovementSelection('card',gaps,'later','2026-12','2026-12-28')
  assert.equal(inMovementCycle(movement('2026-11-30'),later.movementCycle),false)
  assert.equal(inMovementCycle(movement('2026-12-01'),later.movementCycle),true)
})
test('a charge confirmed on the next bill leaves its own cycle and joins the following one',()=>{
  const a=bill('nov','2026-10-13','2026-11-12'),b=bill('dec','2026-11-13','2026-12-12')
  const moved:Entry={...movement('2026-11-10'),kind:'purchase',cashback:0,legs:[{account:'card',delta:-100},{account:'@spend',delta:100}],nextCycle:['card']}
  const cycle=(bills:Statement[],choice:string)=>cardMovementSelection('card',bills,choice,'2026-11','2026-12-28').movementCycle
  assert.equal(inMovementCycle(moved,cycle([a,b],'nov')),false)
  assert.equal(inMovementCycle(moved,cycle([a,b],'dec')),true)
  assert.equal(inMovementCycle(moved,cycle([a,b],'unbilled')),false)
  assert.equal(inMovementCycle(moved,cycle([a],'unbilled')),true,'until the next bill is entered it counts as unbilled')
  assert.equal(inMovementCycle({...moved,nextCycle:['other']},cycle([a,b],'nov')),true)
  assert.equal(inMovementCycle(moved,cardMovementSelection('card',[a,b],'calendar','2026-11','2026-12-28').movementCycle),true)
})
test('the next-bill question appears only near a closing day',()=>{
  const bills=[{card:'card',start:'2026-11-11',close:'2026-12-10'}],card={id:'card'},on=(day:string,cycleDay?:number)=>nearClose({...card,cycleDay},bills,day)
  assert.deepEqual(['2026-12-06','2026-12-07','2026-12-10','2026-12-11'].map(day=>on(day)),[false,true,true,false])
  assert.deepEqual(['2027-01-09','2027-01-10','2027-01-13'].map(day=>on(day,12)),[true,true,false]);assert.equal(nearClose({id:'other'},bills,'2026-12-10'),false)
  assert.equal(on('2027-02-26',31),true,'the last day of a short month stands in for day 31');assert.equal(on('2027-01-31',1),true)
})
