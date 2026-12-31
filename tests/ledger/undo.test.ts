import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bill, Book, cardBook, emi, pay, spend } from '../support/book'
import { entryNow, monthReports, projectSlice, queryEvents } from '../../src/data/core/queries'
import { openShare } from '../../src/domain/ledger/obligations'
import { remainingBill } from '../../src/domain/core/math'
import type { Claim, Entry, Holding, Obligation, Reconciliation, Rollup, Subscription } from '../../src/domain/core/model'

const remove=(entry:string,day='2026-12-20')=>({id:'delete-'+entry,type:'delete',day,entry})
const restore=(entry:string,day='2026-12-20')=>({id:'restore-'+entry,type:'restore',day,entry})
/** Everything the screens add up, so an undo can be compared with never having saved.
 * A restored entry gets a new id, which reads as the original one here. */
async function state(b:Book){
  const docs=(JSON.parse(JSON.stringify([...b.adapter.records.get('documents')!.values()]).replaceAll('restore-wrong:restored','wrong'))) as {type:string;id:string;[k:string]:unknown}[]
  const pick=(type:string,fields:string[])=>docs.filter(d=>d.type===type).map(d=>[d.id,...fields.map(f=>d[f]??0)]).sort()
  const compact=(o:unknown):unknown=>o&&typeof o==='object'?Object.fromEntries(Object.entries(o).map(([k,v])=>[k,compact(v)]).filter(([,v])=>v!==0&&!(v&&typeof v==='object'&&!Object.keys(v).length)).sort(([a],[b])=>String(a)<String(b)?-1:1)):o
  return {accounts:pick('account',['balance','receivable','payable']),bills:pick('statement',['total','paid','creditApplied','ledger','sameDayPayment','sameDayCredit','deferred']),
    schedules:pick('subscription',['next','lastPaid']),premiums:pick('holding',['next','lastPaid']),
    open:docs.filter(d=>d.type==='obligation'&&d.remaining).map(d=>[d.id,d.remaining]).sort(),
    claims:docs.filter(d=>d.type==='claim'&&!d.reversed).map(d=>{const q=d as unknown as Claim;return [q.id,q.refunded,q.cashback,...q.shares.map(openShare)]}).sort(),
    month:compact(await b.ledger.month('2026-12'))}
}
async function shared(){
  const b=await cardBook()
  await b.account('ann','person');await b.account('loan','loan',-50_000_00);await b.account('policy','insurance')
  await b.run({type:'save',record:{type:'project',id:'trip',name:'Trip',kind:'trip',start:'2026-12-01',color:'#777390',people:['ann'],status:'open'}})
  await b.run({id:'dinner',...spend(2000_00),project:'trip',shares:[{person:'ann',amount:500_00}]});await b.run(bill(2000_00))
  await b.run({type:'save',record:{type:'subscription',id:'sub',name:'Assistant',amount:500_00,category:'tools',account:'card',next:'2026-11-30',cadence:'monthly',status:'active',reminder:false}})
  await b.run({type:'save',record:{type:'holding',id:'cover',name:'Term cover',account:'policy',invested:0,next:'2026-12-05',expected:900_00,cadence:'yearly'}})
  return b
}
const linked:[string,Record<string,unknown>][]=[
  ['a card payment',pay(2000_00,'2026-12-12',{statement:'bill'})],
  ['a closing-day card payment',pay(700_00,'2026-12-10',{statement:'bill'})],
  ['a card payment made by a friend',{type:'card-payment',day:'2026-12-12',card:'card',purchase:'dinner',funding:[{account:'ann',amount:300_00}]}],
  ['a refund',{type:'refund',day:'2026-12-12',account:'bank',purchase:'dinner',amount:100_00}],
  ['cashback applied to the bill',{type:'cashback',day:'2026-12-12',account:'card',purchase:'dinner',amount:50_00,statementCredit:{id:'bill',amount:50_00}}],
  ['money lent',{type:'lend',day:'2026-12-12',person:'ann',account:'bank',amount:700_00}],
  ['money borrowed',{type:'borrow',day:'2026-12-12',person:'ann',account:'bank',amount:700_00}],
  ['a reimbursement',{type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:500_00,purchase:'dinner'}],
  ['a loan draw',{type:'loan-draw',day:'2026-12-12',loan:'loan',account:'bank',amount:100_00}],
  ['a renewal',{...spend(5000_00),day:'2026-12-12',category:'tools',subscription:'sub',subscriptionDue:'2026-11-30'}],
  ['an insurance premium',{type:'purchase',day:'2026-12-12',funding:[{account:'bank',amount:900_00}],category:'other',shares:[],holding:'cover',holdingDue:'2026-12-05'}],
  ['a card purchase on a recorded bill',{...spend(540_00),day:'2026-12-04'}],
]
for(const [name,command] of linked)test('deleting '+name+' leaves the book as if it was never saved, and restoring brings it back',async()=>{
  const b=await shared(),before=await state(b)
  await b.run({id:'wrong',...command});const after=await state(b);assert.notDeepEqual(after,before)
  await b.run(remove('wrong'));assert.deepEqual(await state(b),before);await b.restorable()
  assert.ok(!(await queryEvents(b.ledger,{})).items.some(e=>e.id==='wrong'||e.kind==='reversal'),'neither posting is listed')
  await assert.rejects(b.run({...remove('wrong'),id:'twice'}),/already deleted/)
  await b.run(restore('wrong'));assert.deepEqual(await state(b),after);await b.restorable()
  assert.ok((await queryEvents(b.ledger,{})).items.some(e=>e.id==='restore-wrong:restored'))
})
test('a wrong card payment no longer leaves its bill marked paid',async()=>{
  const b=await shared();await b.run({id:'wrong',...pay(2000_00,'2026-12-12')});assert.equal(remainingBill(await b.bill()),0)
  await b.run(remove('wrong'));assert.equal(remainingBill(await b.bill()),2000_00)
})
test('a deleted entry can be restored for thirty days and not after',async()=>{
  const b=await cardBook();await b.run({id:'tea',...spend(20_00),day:'2026-11-02',note:'With milk',tags:['work']})
  await b.run({type:'amend',day:'2026-11-03',entry:'tea',label:'Masala tea',note:'Two cups',tags:['work']})
  await b.run(remove('tea','2026-11-05'));await assert.rejects(b.run(restore('tea','2026-12-06')),/30 days/)
  await b.run(restore('tea','2026-12-05'));const back=(await b.ledger.entry('restore-tea:restored'))!
  assert.deepEqual([back.day,back.label,back.note,back.amount,back.tags],['2026-11-02','Masala tea','Two cups',20_00,['work']]);await b.restorable()
  await assert.rejects(b.run({...restore('tea','2026-12-05'),id:'again'}),/not in your deleted entries/)
})
test('receipts follow a restored entry',async()=>{
  const b=await cardBook(),file={id:'receipt-1',name:'Bill.pdf',mime:'application/pdf',bytes:new TextEncoder().encode('%PDF-1.4 x')}
  await b.ledger.command({id:'tea',label:'Tea',day:'2026-12-01',receipt:file.id,type:'purchase',funding:[{account:'card',amount:100}],category:'food',shares:[]},file)
  await b.run(remove('tea'));await b.restorable();await b.run(restore('tea'));await b.restorable()
  assert.deepEqual((await b.ledger.entry('restore-tea:restored'))!.receipts,['receipt-1']);assert.deepEqual((await b.ledger.entry('tea'))!.receipts,[])
  assert.deepEqual(await b.ledger.receipt('receipt-1'),file)
})
test('an entry that others depend on says what to delete first',async()=>{
  const b=await shared();await b.run({id:'part',type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:200_00,purchase:'dinner'})
  await assert.rejects(b.run(remove('dinner')),/reimbursement/)
  await b.run(remove('part'));await b.run(remove('dinner'));await b.restorable()
  await b.run({id:'loaned',type:'lend',day:'2026-12-12',person:'ann',account:'bank',amount:100_00});await b.run({type:'settle-in',day:'2026-12-13',person:'ann',account:'bank',amount:40_00})
  await assert.rejects(b.run(remove('loaned')),/already repaid/)
  await b.run({id:'phone',...spend(6000_00),day:'2026-12-02'});await b.run(emi('p','phone',6000_00,2,'2026-12-02'));await b.run({id:'conversion',type:'emi-convert',day:'2026-12-12',plan:'p'})
  await assert.rejects(b.run(remove('conversion')),/cannot be deleted/)
})
test('a wrong renewal amount can be corrected, and only the latest one moves the due date back',async()=>{
  const b=await shared(),sub=async()=>(await b.ledger.document<Subscription>('sub'))!
  await b.run({id:'nov',...spend(500_00),day:'2026-11-30',category:'tools',subscription:'sub',subscriptionDue:'2026-11-30'})
  await b.run({id:'dec',...spend(5000_00),day:'2026-12-12',category:'tools',subscription:'sub',subscriptionDue:'2026-12-30'})
  await b.run({id:'fix',type:'correct',day:'2026-12-20',entry:'dec',reason:'User corrected posting',replacement:{id:'fix:corrected',day:'2026-12-12',label:'Assistant',...spend(500_00),category:'tools',subscription:'sub',subscriptionDue:'2026-12-30'}})
  assert.deepEqual([(await sub()).next,(await sub()).lastPaid],['2027-01-30','2026-12-12']);assert.equal((await b.month()).spend,1500_00+500_00);await b.restorable()
  await b.run(remove('nov'));assert.equal((await sub()).next,'2027-01-30');await b.restorable()
  await b.run(restore('nov'));assert.equal((await sub()).next,'2027-01-30');await b.restorable()
  assert.equal((await b.ledger.document<Holding>('cover'))!.next,'2026-12-05')
})
test('corrections and same-day reversals are left out of money in and out',async()=>{
  for(const [first,second] of [
    [{type:'transfer',from:'bank',to:'fund',amount:100_00},{type:'transfer',from:'bank',to:'fund',amount:150_00}],
    [{type:'purchase',funding:[{account:'bank',amount:100_00}],category:'food',shares:[]},{type:'purchase',funding:[{account:'bank',amount:150_00}],category:'food',shares:[]}],
  ]){
    const b=new Book();await b.account('bank','bank',1000_00);await b.account('fund','investment')
    await b.run({id:'first',...first});await b.run({id:'fix',type:'correct',day:'2026-12-02',entry:'first',reason:'User corrected posting',replacement:{id:'fix:corrected',day:'2026-12-01',label:'Fixed',...second}})
    const flow=(r:{cashIn:number;cashOut:number})=>[r.cashIn,r.cashOut]
    assert.deepEqual(flow(await b.month()),[0,150_00])
    for(const filter of [{report:true},{report:true,accounts:['bank']}])assert.deepEqual(flow((await monthReports(b.ledger,filter)).at(-1)!),[0,150_00])
    assert.equal((await b.ledger.entry('first'))!.voided?.how,'corrected');assert.equal((await b.ledger.entry('fix:reversal'))!.amount,100_00);await b.restorable()
  }
})
test('a correction saved without a reason, or with spaces around it, still restores from a backup',async()=>{
  for(const [reason,kept] of [[undefined,'User corrected posting'],['','User corrected posting'],['   ','User corrected posting'],[' Wrong amount ','Wrong amount']]){
    const b=await cardBook();await b.run({id:'tea',...spend(100_00)})
    await b.run({id:'fix',type:'correct',day:'2026-12-02',entry:'tea',...(reason===undefined?{}:{reason}),replacement:{id:'fix:corrected',day:'2026-12-01',label:'Tea',...spend(150_00)}})
    assert.equal((await b.ledger.entry('fix:reversal'))!.note,kept);await b.restorable()
    // A reason that really differs is still caught.
    const audit=(b.adapter.records.get('documents')!.get('fix') as {reason:string});audit.reason='Something else';await assert.rejects(b.restorable(),/Correction audit record/)
  }
})
test('money that really came back on another day still counts as money in',async()=>{
  const b=await cardBook();await b.run({id:'rent',type:'purchase',day:'2026-12-01',funding:[{account:'bank',amount:100_00}],category:'home',shares:[]});await b.run({type:'reversal',day:'2026-12-05',entry:'rent'})
  assert.deepEqual([(await b.month()).cashIn,(await b.month()).cashOut],[100_00,100_00]);await b.restorable()
})
test('a month that counts a cancelled amount as money in, or hides money that came back, is refused and never corrected',async()=>{
  const rent={id:'rent',type:'purchase',day:'2026-12-01',funding:[{account:'bank',amount:100_00}],category:'home',shares:[]}
  for(const [undo,by,saved,wrong] of [
    [{id:'fix',type:'correct',day:'2026-12-02'},'fix:reversal',[0,0],[100_00,100_00]],
    [{id:'gone',type:'delete',day:'2026-12-02'},'gone:reversal',[0,0],[100_00,100_00]],
    [{id:'back',type:'reversal',day:'2026-12-05'},'back',[100_00,100_00],[0,0]],
  ] as const){
    const b=await cardBook();await b.run(rent);await b.run({...undo,entry:'rent'});await b.restorable()
    const month=b.adapter.records.get('months')!.get('2026-12') as Rollup,posting=b.adapter.records.get('entries')!.get(by) as Entry
    assert.deepEqual([month.cashIn,month.cashOut],saved);assert.deepEqual([posting.cashIn,posting.cashOut+0],[saved[0],saved[1]-100_00])
    // The posting and its month agree with each other, so only its date gives it away.
    Object.assign(month,{cashIn:wrong[0],cashOut:wrong[1]});Object.assign(posting,{cashIn:wrong[0],cashOut:wrong[1]-100_00})
    await assert.rejects(b.restorable(),/removes its cash movement/)
  }
})
test('trip totals count a linked advance and refund whatever their dates',async()=>{
  const b=await cardBook();await b.run({type:'save',record:{type:'project',id:'trip',name:'Trip',kind:'trip',start:'2026-12-10',color:'#777390',people:[],status:'open'}})
  await b.run({id:'advance',type:'purchase',day:'2026-11-20',funding:[{account:'bank',amount:200_00}],category:'travel',project:'trip',shares:[]});await b.run({type:'refund',day:'2026-12-12',account:'bank',purchase:'advance',amount:50_00})
  const slice=projectSlice(await monthReports(b.ledger,{project:'trip'}),'trip')
  assert.equal(slice.gross-slice.refunded,150_00);assert.equal(slice.own,150_00)
})
test('obligation totals agree after deleting the middle of several settlements',async()=>{
  const b=await shared();await b.run({type:'lend',day:'2026-12-03',person:'ann',account:'bank',amount:300_00})
  await b.run({id:'one',type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:400_00});await b.run({id:'two',type:'settle-in',day:'2026-12-13',person:'ann',account:'bank',amount:250_00})
  await b.run(remove('one'));await b.restorable()
  assert.equal(await b.balance('ann'),550_00);assert.equal((await b.ledger.list<Obligation>('obligation')).reduce((n,o)=>n+o.remaining,0),550_00)
})
test('a saved valuation or balance check knows what became of its posting',async()=>{
  const b=await cardBook();await b.account('fund','investment',2_80_000_00)
  const records=async(account:string)=>Object.fromEntries(await Promise.all((await b.ledger.related<Reconciliation>('reconciliation','account',account)).map(async x=>[x.id,x.entry?(await entryNow(b.ledger,x.entry))?.voided?.how??'counts':'no change'])))
  await b.run({id:'typo',type:'valuation',day:'2026-12-10',account:'fund',amount:28_00_000_00,absolute:true});await b.run(remove('typo'));assert.deepEqual(await records('fund'),{typo:'deleted'})
  await b.run({id:'wrong',type:'valuation',day:'2026-12-11',account:'fund',amount:3_00_000_00,absolute:true})
  await b.run({id:'fix',type:'correct',day:'2026-12-12',entry:'wrong',replacement:{id:'fix:corrected',type:'valuation',day:'2026-12-11',label:'Value',account:'fund',amount:2_90_000_00,absolute:true}})
  await b.run({id:'same',type:'valuation',day:'2026-12-12',account:'fund',amount:2_90_000_00,absolute:true});assert.deepEqual(await records('fund'),{typo:'deleted',wrong:'corrected','fix:corrected':'counts',same:'no change'})
  await b.run(restore('typo'));assert.equal((await records('fund')).typo,'counts','a restored valuation counts again')
  await b.run({id:'check',type:'reconcile',day:'2026-12-12',account:'bank',reported:90_000_00});await b.run({id:'undo',type:'reversal',day:'2026-12-12',entry:'check'});assert.deepEqual(await records('bank'),{check:'reversed'})
  await b.restorable()
})
