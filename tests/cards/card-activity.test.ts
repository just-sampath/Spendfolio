import test from 'node:test'
import assert from 'node:assert/strict'
import { cardMovementSelection, nearClose,inMovementCycle } from '../../src/data/cards/card-activity'
import type { Entry, Statement } from '../../src/domain/core/model'
import { cardBook, emi, posting, spend, bill as commandBill } from '../support/book'
import { Ledger } from '../../src/data/core/repository'
import { queryEvents, monthReports } from '../../src/data/core/queries'
import { term } from '../../src/data/core/references'
function bill(id:string,start:string,close:string):Statement{return {type:'statement',id,name:id,card:'card',start,close,due:'2026-12-29',total:10000,minimum:1000,ledger:10000,closingPayments:[],closingCharges:[],rounding:false,paid:0}}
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

test('a prior-month EMI explicitly attributed across a missing bill appears once and paginates by its actual date',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(20_550,{day:'2026-10-05'}))
  await b.run(emi('moved-plan',purchase,20_550,1,'2026-10-05'))
  await b.run({type:'emi-convert',plan:'moved-plan',day:'2026-10-05'})
  const moved=await b.run({type:'emi-bill',plan:'moved-plan',installment:'moved-plan:0',day:'2026-10-20',actual:posting('2026-10-20',20_550)})
  await b.run(commandBill(20_550,{id:'oct',start:'2026-10-01',close:'2026-10-31',due:'2026-11-10'}))
  await b.run({type:'bill-link',entry:moved,day:'2026-11-01',nextCycle:['card']})
  const gap=await b.run(spend(500,{day:'2026-11-15',nextCycle:['card']}))
  const ordinaryGap=await b.run(spend(100,{day:'2026-11-25'}))
  const current:string[]=[]
  for(let i=0;i<52;i++)current.push(await b.run(spend(100+i,{day:'2026-12-'+String(1+i%9).padStart(2,'0'),time:String(i%24).padStart(2,'0')+':00'})))
  await b.run(commandBill(20_550+600+current.reduce((n,_,i)=>n+100+i,0),{id:'dec',start:'2026-12-01',close:'2026-12-10'}))
  // Two immutable link audits for the same journal entry must not duplicate it.
  await b.run({type:'bill-link',entry:moved,statement:'dec',day:'2026-12-20'})
  await b.run({type:'bill-link',entry:moved,statement:'dec',day:'2026-12-21'})
  const bills=await b.ledger.list<Statement>('statement')
  const choose=(choice:string)=>cardMovementSelection('card',bills,choice,'2026-10','2026-12-28').filters
  class MeasuredLedger extends Ledger {
    reads:{month:string;reference?:string}[]=[]
    override page(...args:Parameters<Ledger['page']>){
      this.reads.push({month:args[0],reference:args[3]});return super.page(...args)
    }
  }
  const ledger=new MeasuredLedger(b.adapter)
  const read=async(choice:string,order:'new'|'old'|'amount'='new')=>{
    const filters={...choose(choice),order},ids:string[]=[],rows:Entry[]=[]
    let result=await queryEvents(ledger,filters)
    do{rows.push(...result.items);ids.push(...result.items.map(e=>e.id));if(!result.next)break;result=await queryEvents(ledger,filters,result.next)}while(true)
    assert.equal(new Set(ids).size,ids.length,'a cursor never duplicates a pinned movement')
    return {ids,rows}
  }
  const recent=await read('dec')
  assert.equal(recent.rows.length,53)
  assert.equal(recent.ids.at(-1),moved)
  assert.equal(recent.rows.at(-1)!.day,'2026-10-20')
  assert.ok(!recent.ids.includes(gap)&&!recent.ids.includes(ordinaryGap))
  assert.deepEqual(new Set(ledger.reads.map(x=>x.month)),new Set(['2026-10','2026-12']))
  assert.ok(ledger.reads.filter(x=>x.month==='2026-10').every(x=>x.reference===term('linked','moved-plan')),
    'older explicit postings use the plan index; no full old or gap month scan')
  assert.equal((await read('dec','old')).ids[0],moved)
  assert.equal((await read('dec','amount')).ids[0],moved)
  assert.ok(!(await read('oct')).ids.includes(moved))
  assert.ok(!(await read('unbilled')).ids.includes(moved))
  assert.ok((await read('calendar')).ids.includes(moved))
  assert.equal((await monthReports(ledger,choose('dec'))).reduce((count,r)=>count+r.entries,0),53)
  await b.restorable()
})
