import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bill, Book, cardBook, emi, pay, posting, spend } from '../support/book'
import { figures } from '../support/figures'
import { nextAction, openBook, random } from '../support/random'
import { cardMovementSelection, inMovementCycle, offBill } from '../../src/data/cards/card-activity'
import { balanceAt } from '../../src/domain/ledger/rollup'
import { remainingBill } from '../../src/domain/core/math'
import { cardDelta } from '../../src/domain/statements/statements'
import type { Entry, Statement } from '../../src/domain/core/model'
import type {Operation} from '../../src/data/core/repository'

test('correcting a bill total keeps closing-day and later payments, and the book stays restorable',async()=>{
  const b=await cardBook()
  await b.run(spend(200_00));await b.run(bill(100_00))
  await b.run(pay(20_00,'2026-12-10',{statement:'bill'}));await b.run(pay(100_00,'2026-12-12',{statement:'bill'}))
  await b.run(bill(200_00))
  assert.equal((await b.bill()).paid,120_00);assert.equal(remainingBill(await b.bill()),80_00)
  await b.restorable()
  // Lowering the total below the payments caps them; raising it brings them back.
  await b.run(bill(50_00));assert.equal(remainingBill(await b.bill()),0);await b.restorable()
  await b.run(bill(200_00));assert.equal(remainingBill(await b.bill()),80_00);await b.restorable()
})
test('a later payment repairs a paid amount that an older version left too low',async()=>{
  const b=await cardBook()
  await b.run(spend(200_00));await b.run(bill(200_00));await b.run(pay(20_00,'2026-12-10',{statement:'bill'}));await b.run(pay(100_00,'2026-12-12'))
  const wrong:Statement={...await b.bill(),paid:100_00}
  await b.adapter.compareAndWrite(await b.adapter.revision(),[{store:'documents',id:'bill',value:wrong,bucket:'statement',order:'bill'}])
  await b.run(pay(30_00,'2026-12-14'))
  assert.equal((await b.bill()).paid,150_00)
})
test('a wrong closing date can be corrected, and its payments follow the right date',async()=>{
  const b=await cardBook()
  await b.run({...spend(1000_00),day:'2026-12-05'});await b.run({...spend(300_00),day:'2026-12-14'})
  await b.run(bill(1000_00,{close:'2026-12-20',due:'2027-01-05'}));await b.run(pay(400_00,'2026-12-16'))
  assert.equal(remainingBill(await b.bill()),1000_00,'a payment before the wrong close is not counted')
  await b.run(bill(1000_00))
  const s=await b.bill()
  assert.equal(s.close,'2026-12-10');assert.equal(remainingBill(s),600_00);assert.equal(s.ledger,-1000_00)
  await b.restorable()
  await assert.rejects(b.run(bill(1,{id:'other',start:'2026-12-01',close:'2026-12-12'})),/overlaps/)
  await assert.rejects(b.run(bill(1,{card:'missing'})),/no longer available/)
})
test('moving a closing date takes back its rounding and drops credits the bill already contains',async()=>{
  const b=await cardBook()
  await b.run(spend(100_40));await b.run(bill(101_00,{rounding:true}))
  assert.equal(await b.balance('card'),-101_00)
  await b.run({id:'credit',type:'cashback',day:'2026-12-12',account:'card',amount:5_00,statementCredit:{id:'bill',amount:5_00}})
  await b.run(bill(96_00,{close:'2026-12-15',rounding:true}))
  assert.equal((await b.bill()).creditApplied,undefined);assert.equal((await b.ledger.entry('credit'))!.statementCredit,undefined)
  assert.equal(await b.balance('card'),-95_40,'the rounding posted at the old date is taken back')
  await b.run(bill(96_00,{close:'2026-12-15',rounding:true}));assert.equal(await b.balance('card'),-96_00)
  await b.restorable()
})
test('a withdrawn bill leaves every total, frees its dates and keeps the payments',async()=>{
  const b=await cardBook()
  await b.run(spend(100_40));await b.run(bill(101_00,{close:'2026-12-18',rounding:true}));await b.run({id:'paid',...pay(60_00,'2026-12-18',{statement:'bill'})})
  await b.run({type:'statement-withdraw',day:'2026-12-20',statement:'bill'})
  assert.equal((await b.bill()).withdrawn,'2026-12-20');assert.equal(await b.balance('card'),-40_40);assert.equal(await b.balance('bank'),100_000_00-60_00)
  assert.equal((await b.ledger.entry('paid'))!.statement,undefined)
  await b.restorable()
  await b.run(bill(100_40,{id:'right'}));assert.equal(remainingBill(await b.bill('right')),40_40)
  await assert.rejects(b.run(bill(1)),/withdrawn/);await assert.rejects(b.run(pay(1,'2026-12-20',{statement:'bill'})),/already closed/)
  await b.restorable()
})
test('a closing-day payment entered before its bill can be counted towards it later, without a second posting',async()=>{
  const b=await cardBook()
  await b.run(spend(200_00));await b.run({id:'paid',...pay(200_00,'2026-12-10')});await b.run(bill(200_00))
  assert.equal(remainingBill(await b.bill()),200_00)
  const before=(await b.month()).entries
  await b.run({type:'bill-link',day:'2026-12-20',entry:'paid',statement:'bill'})
  const s=await b.bill();assert.equal(remainingBill(s),0);assert.equal(s.ledger,-200_00)
  assert.equal((await b.month()).entries,before);assert.equal(await b.balance('card'),0)
  await b.restorable()
  await b.run({type:'bill-link',day:'2026-12-20',entry:'paid'});assert.equal(remainingBill(await b.bill()),200_00);assert.equal((await b.bill()).ledger,0)
  await b.restorable()
  await b.run({id:'early',...pay(1_00,'2026-12-05')});await assert.rejects(b.run({type:'bill-link',day:'2026-12-20',entry:'early',statement:'bill'}),/before that bill closed/)
})
test('a refund or EMI conversion after the close can reduce the bill once the issuer confirms it',async()=>{
  const b=await cardBook()
  await b.run({id:'phone',...spend(30_000_00),day:'2026-11-20'});await b.run({id:'shirt',...spend(1000_00),day:'2026-11-22'});await b.run(bill(31_000_00))
  await b.run(emi('p','phone',30_000_00,2,'2026-12-12'));await b.run({id:'conversion',type:'emi-convert',day:'2026-12-12',plan:'p'})
  await b.run({id:'refund',type:'refund',day:'2026-12-14',account:'card',purchase:'shirt',amount:1000_00})
  assert.equal(await b.balance('card'),0);assert.equal(remainingBill(await b.bill()),31_000_00)
  await b.run({type:'bill-link',day:'2026-12-20',entry:'conversion',statement:'bill',amount:30_000_00})
  await b.run({type:'bill-link',day:'2026-12-20',entry:'refund',statement:'bill',amount:1000_00})
  assert.equal(remainingBill(await b.bill()),0);await b.restorable()
  await assert.rejects(b.run({type:'bill-link',day:'2026-12-20',entry:'refund',statement:'bill',amount:1001_00}),/exceed/)
  await b.run({type:'bill-link',day:'2026-12-20',entry:'refund'});assert.equal(remainingBill(await b.bill()),1000_00);await b.restorable()
})
test('an EMI posting can be linked to its bill after the bill is entered',async()=>{
  const b=await cardBook()
  await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run(emi('p','phone',6000_00,2));await b.run({type:'emi-convert',day:'2026-11-06',plan:'p'})
  await b.run({id:'first',type:'emi-bill',day:'2026-12-10',plan:'p',installment:'p:0',actual:posting('2026-12-10',3000_00)})
  await b.run(bill(3000_00));await b.run({type:'bill-link',day:'2026-12-20',entry:'first',statement:'bill'})
  assert.equal((await b.ledger.entry('first'))!.statement,'bill');assert.equal((await b.plan('p')).installments[0].actual!.statement,'bill')
  await b.restorable()
})
test('a charge confirmed on the next bill keeps its date and moves between bill totals',async()=>{
  const b=await cardBook()
  await b.run({...spend(500_00),day:'2026-12-03'});await b.run({id:'late',...spend(120_00),day:'2026-12-10'})
  await b.run(bill(500_00));assert.equal((await b.bill()).ledger,-620_00)
  await b.run({type:'bill-link',day:'2026-12-20',entry:'late',nextCycle:['card']})
  assert.equal((await b.bill()).ledger,-500_00);assert.equal((await b.ledger.entry('late'))!.day,'2026-12-10');assert.equal(await b.balance('card'),-620_00)
  await b.restorable()
  await b.run({type:'bill-link',day:'2026-12-20',entry:'late',nextCycle:[]});assert.equal((await b.bill()).ledger,-620_00);await b.restorable()
  // Confirmed while recording the purchase, before the bill exists.
  const c=await cardBook()
  await c.run({...spend(500_00),day:'2026-12-03'});await c.run({id:'late',...spend(120_00),day:'2026-12-10',nextCycle:['card']});await c.run(bill(500_00))
  assert.equal((await c.bill()).ledger,-500_00);await c.restorable()
  await assert.rejects(c.run({type:'bill-link',day:'2026-12-20',entry:'late',nextCycle:['bank']}),/card/)
  await c.run({id:'paid',...pay(1_00,'2026-12-12')});await assert.rejects(c.run({type:'bill-link',day:'2026-12-20',entry:'paid',nextCycle:['card']}),/Only a card charge/)
})
test('statement ledgers equal the dated balance less confirmed after-close movements',async()=>{
  const b:Book=await cardBook()
  await b.run({...spend(500_00),day:'2026-12-10'});await b.run(bill(500_00));await b.run(pay(100_00,'2026-12-10',{statement:'bill'}));await b.run({type:'cashback',day:'2026-12-10',account:'card',amount:20_00,statementCredit:{id:'bill',amount:20_00}})
  await b.run(bill(500_00));const s=await b.bill(),dated=await balanceAt(b.ledger,['2026-12'],'card','2026-12-10')
  assert.equal(dated,-380_00);assert.equal(s.ledger,-500_00);assert.equal(remainingBill(s),380_00);await b.restorable()
  const entries=[...b.adapter.records.get('entries')!.values()] as Entry[]
  assert.ok(entries.every(e=>e.legs.reduce((n,l)=>n+l.delta,0)===0))
})
const shift=(day:string,by:number)=>new Date(Date.parse(day)+by*86_400_000).toISOString().slice(0,10)
// Restoring the original dates must restore every financial figure, but the
// last explicit recording operation must remain the new, not the old, audit.
const shown=(b:Book)=>{
  const f=figures(b),ops=[...b.adapter.records.get('operations')!.values()] as Operation[]
  for(const d of [...b.adapter.records.get('documents')!.values()] as Statement[])if(d.type==='statement'){
    const latest=ops.filter(o=>o.command?.type==='statement'&&o.command.statement.id===d.id)
      .toSorted((a,b)=>(b.revision??0)-(a.revision??0))[0]
    assert.equal(d.recordedBy,latest?.command?.id,'the latest explicit statement operation must own the snapshot')
  }
  return JSON.parse(JSON.stringify({...f,bills:f.bills.map(bill=>{const {recordedBy,...money}=bill as Statement;return money})}))
}
test('putting a closing date back brings back every payment, credit and charge it took off',async()=>{
  const b=await cardBook()
  await b.run({id:'phone',...spend(6000_00,{day:'2026-11-05'})});await b.run(emi('plan','phone',6000_00,3));await b.run({type:'emi-convert',day:'2026-11-05',plan:'plan'})
  await b.run({id:'food',...spend(4000_00)});await b.run(bill(6000_00,{minimum:800_00}))
  await b.run({id:'emi',type:'emi-bill',day:'2026-12-05',plan:'plan',installment:'plan:0',actual:posting('2026-12-05',2000_00,{statement:'bill'})})
  await b.run({id:'closing',...pay(300_00,'2026-12-10')});await b.run({id:'after',...pay(200_00,'2026-12-13')})
  await b.run({id:'cashback',type:'cashback',day:'2026-12-10',account:'card',amount:150_00,statementCredit:{id:'bill',amount:100_00,minimum:40_00}})
  await b.run({id:'refund',type:'refund',day:'2026-12-12',account:'card',purchase:'food',amount:500_00});await b.run({type:'bill-link',day:'2026-12-20',entry:'refund',statement:'bill',amount:500_00})
  await b.run(bill(6000_00,{minimum:800_00}));const before=shown(b),left=remainingBill(await b.bill());assert.equal(left,6000_00-300_00-200_00-100_00-500_00)
  // The page can name everything that the date takes off, before and after it is saved.
  const off=(await b.ledger.movements('card','2026-12-10','2026-12-16')).filter(e=>offBill(e,{id:'bill',start:'2026-11-11',close:'2026-12-10'},'2026-12-16')).map(e=>e.id).sort();assert.deepEqual(off,['after','cashback','closing','refund'])
  await b.run(bill(6000_00,{minimum:800_00,close:'2026-12-16'}))
  assert.equal(remainingBill(await b.bill()),6000_00);assert.deepEqual((await b.bill()).released!.map(x=>x.entry).sort(),off);await b.restorable()
  // One step back brings some of it, and the right date the rest.
  await b.run(bill(6000_00,{minimum:800_00,close:'2026-12-12'}));assert.equal(remainingBill(await b.bill()),6000_00-200_00-500_00);assert.deepEqual((await b.bill()).released!.map(x=>x.entry).sort(),['cashback','closing']);await b.restorable()
  await b.run(bill(6000_00,{minimum:800_00}));assert.deepEqual(shown(b),before);await b.restorable()
  // A period that starts too late leaves out the EMI charge, and the right one links it again.
  await b.run(bill(6000_00,{minimum:800_00,start:'2026-12-06'}));assert.equal((await b.ledger.entry('emi'))!.statement,undefined);assert.equal((await b.plan('plan')).installments[0].actual!.statement,undefined)
  await b.run(bill(6000_00,{minimum:800_00}));assert.equal((await b.plan('plan')).installments[0].actual!.statement,'bill');assert.deepEqual(shown(b),before);await b.restorable()
})
test('only what still fits and still counts comes back with a closing date',async()=>{
  const credit=(id:string,extra:Record<string,unknown>={})=>({id,type:'cashback',day:'2026-12-10',account:'card',amount:100_00,...extra}),applied={statementCredit:{id:'bill',amount:100_00}}
  const moved=async()=>{const b=await cardBook();await b.run(spend(1000_00));await b.run(bill(1000_00));await b.run(credit('kept',applied));await b.run(credit('gone',applied));await b.run({id:'paid',...pay(300_00,'2026-12-10')});await b.run(bill(1000_00,{close:'2026-12-11'}));return b}
  const applies=async(b:Book,id:string)=>Boolean((await b.ledger.entry(id))?.statementCredit)
  // Deleted meanwhile, and deleted then restored.
  const b=await moved();await b.run({type:'delete',day:'2026-12-20',entry:'gone'});await b.run({type:'delete',day:'2026-12-20',entry:'paid'});await b.run({id:'back',type:'restore',day:'2026-12-20',entry:'paid'})
  await b.run(bill(1000_00));assert.equal(remainingBill(await b.bill()),1000_00-100_00-300_00);assert.equal((await b.ledger.entry('back:restored'))!.statement,'bill');assert.equal((await b.bill()).released,undefined);await b.restorable()
  // The bill leaves the deleted one out, and counts it again once it is restored.
  assert.equal((await b.bill()).creditApplied,100_00);await b.run({id:'again',type:'restore',day:'2026-12-20',entry:'gone'});assert.equal(remainingBill(await b.bill()),500_00);assert.equal(await applies(b,'again:restored'),true);await b.restorable()
  // A lower total has room for one of the two. The other waits, and can be applied by hand.
  const c=await moved();await c.run(bill(150_00,{}));const s=await c.bill();assert.equal(s.creditApplied,100_00);assert.equal(s.released!.length,1);assert.equal(remainingBill(s),0);await c.restorable()
  await c.run(bill(1000_00));const waiting=s.released![0].entry;await c.run({type:'bill-link',day:'2026-12-20',entry:waiting,statement:'bill',amount:60_00})
  await c.run(bill(1000_00,{close:'2026-12-09'}));assert.equal((await c.ledger.entry(waiting))!.statementCredit!.amount,60_00,'what was applied by hand is not replaced');assert.equal((await c.bill()).released,undefined);await c.restorable()
  // Withdrawing the bill ends it.
  const d=await moved();await d.run({type:'statement-withdraw',day:'2026-12-20',statement:'bill'});assert.equal((await d.bill()).released,undefined);await d.restorable()
})
test('a payment or credit that was deleted and restored comes back with the closing date, and the book restores',async()=>{
  const later=(b:Book)=>b.run({type:'bill-link',day:'2026-12-20',entry:'first',statement:'bill',amount:250_00}),credit={id:'first',type:'cashback',day:'2026-12-10',account:'card',amount:250_00}
  const linked:Record<string,(b:Book)=>Promise<unknown>>={
    payment:b=>b.run({id:'first',...pay(250_00,'2026-12-10')}),
    cashback:b=>b.run({...credit,statementCredit:{id:'bill',amount:250_00}}),
    'cashback applied later':async b=>{await b.run(credit);await later(b)},
    'refund applied later':async b=>{await b.run({...credit,type:'refund',purchase:'food'});await later(b)},
  }
  for(const [name,link] of Object.entries(linked))for(const times of [1,2,3]){
    const b=await cardBook();await b.run({id:'food',...spend(1000_00)});await b.run(bill(1000_00));await link(b);assert.equal(remainingBill(await b.bill()),750_00)
    await b.run(bill(1000_00,{close:'2026-12-11'}));let entry='first'
    for(let i=1;i<=times;i++){await b.run({type:'delete',day:'2026-12-20',entry});await b.run({id:'back-'+i,type:'restore',day:'2026-12-20',entry});entry='back-'+i+':restored'}
    await b.restorable();await b.run(bill(1000_00))
    assert.equal(remainingBill(await b.bill()),750_00,name+' restored '+times);assert.equal((await b.bill()).released,undefined);await b.restorable()
  }
  // The date also changes, or is put right, while the entry is deleted: Wrong date, Right date, Delete, Bring back.
  for(const [name,link] of Object.entries(linked))for(const order of ['WDRB','DWRB','DWBR','WDRWBR'])for(const wrong of ['2026-12-11','2026-12-05']){
    const b=await cardBook();await b.run({id:'food',...spend(1000_00)});await b.run(bill(1000_00));await link(b);let entry='first'
    const steps:Record<string,()=>Promise<unknown>>={
      W:()=>b.run(bill(1000_00,{close:wrong})),R:()=>b.run(bill(1000_00)),D:()=>b.run({type:'delete',day:'2026-12-20',entry}),
      B:async()=>{await b.run({id:'back',type:'restore',day:'2026-12-20',entry});entry='back:restored'},
    }
    let deleted=false
    for(const step of order){await steps[step]();if(step==='D'||step==='B')deleted=step==='D';if(deleted)assert.equal(remainingBill(await b.bill()),1000_00);await b.restorable()}
    const s=await b.bill();assert.deepEqual([remainingBill(s),s.released],[750_00,undefined],name+' '+order+' '+wrong)
  }
  // A payment after the close keeps that side when the close moves to its own day while it is deleted.
  const b=await cardBook();await b.run(spend(1000_00));await b.run(bill(1000_00));await b.run({id:'first',...pay(250_00,'2026-12-12')})
  await b.run({type:'delete',day:'2026-12-20',entry:'first'});await b.run(bill(1000_00,{close:'2026-12-12'}));assert.equal(remainingBill(await b.bill()),1000_00)
  await b.run({id:'back',type:'restore',day:'2026-12-20',entry:'first'});assert.equal(remainingBill(await b.bill()),750_00);await b.restorable()
})
test('an extra payment on a paid bill stays on its side when the bill closes on its day',async()=>{
  const b=await cardBook();await b.run(spend(100_00));await b.run(bill(100_00));await b.run({id:'full',...pay(100_00,'2026-12-12')});await b.run({id:'extra',...pay(50_00,'2026-12-15')})
  await b.run({id:'undone',...pay(20_00,'2026-12-15')});await b.run({type:'delete',day:'2026-12-20',entry:'undone'})
  await b.run(bill(100_00,{close:'2026-12-15'}));const s=await b.bill(),{filters}=cardMovementSelection('card',[s],'bill','2026-12','2026-12-28')
  const listed=(await b.ledger.movements('card','2026-11-11','2026-12-15')).filter(e=>inMovementCycle(e,filters.cycle)).reduce((n,e)=>n+cardDelta(e,'card'),0)
  assert.deepEqual([s.ledger+0,listed],[0,0]);assert.equal(remainingBill(s),50_00,'it counts towards the bill, and the payment before the close does not');await b.restorable()
})
test('a closing date moved past payments in different months leaves a book that restores',async()=>{
  // The journal reads the older month first and the newest entry first inside each month.
  for(const close of ['2026-12-05','2026-12-20']){
    const b=await cardBook();await b.run({...spend(1000_00),day:'2026-11-12'})
    await b.run(bill(1000_00,{close:'2026-11-28'}))
    const paid=[['r-first','2026-11-29'],['a-first','2026-11-29'],['second','2026-11-30'],['r-third','2026-12-02'],['a-third','2026-12-02']]
    for(const [id,day] of paid)await b.run({id,...pay(50_00,day,{statement:'bill'})})
    await b.run(bill(1000_00,{close}))
    assert.deepEqual((await b.bill()).released!.map(x=>x.entry),['second','r-first','a-first','r-third','a-third']);assert.equal(remainingBill(await b.bill()),1000_00);await b.restorable()
    await b.run(bill(1000_00,{close:'2026-11-28'}));assert.equal(remainingBill(await b.bill()),750_00);assert.equal((await b.bill()).released,undefined);await b.restorable()
  }
})
test('for any book, a closing date changed by mistake and put back leaves every figure as it was',async()=>{
  let compared=0,taken=0
  const seeds=[1,2,4,7,11,16,22,29,37,46,56,70]
  for(const seed of seeds){
    const r=random(seed),b=new Book();await openBook(b);const refused=(e:unknown)=>assert.equal((e as Error).name,'RuleError',(e as Error).stack)
    for(let step=0;step<45;step++){const c=nextAction(b,r,step);if(c&&!(c.type==='statement'&&(c.statement as {rounding:boolean}).rounding))await b.run(c).catch(refused)}
    for(const s of (await b.ledger.list<Statement>('statement')).filter(s=>!s.withdrawn&&!s.released))for(const by of [1,5,-3]){
      const save=(close:string)=>b.run({type:'statement',day:'2026-12-28',statement:{id:s.id,name:s.name,card:s.card,start:s.start,due:s.due,total:s.total,minimum:s.minimum,rounding:false,close}})
      await save(s.close).catch(refused);const before=shown(b),wrong=shift(s.close,by);if(wrong<s.start)continue
      try{await save(wrong)}catch(e){refused(e);continue}
      taken+=(await b.bill(s.id)).released?.length??0;await save(s.close);assert.deepEqual(shown(b),before,'run '+seed+' '+s.id+' '+by);compared++
    }
    await b.restorable()
  }
  assert.ok(compared>=seeds.length&&taken>=4,compared+' compared, '+taken+' taken off')
})
