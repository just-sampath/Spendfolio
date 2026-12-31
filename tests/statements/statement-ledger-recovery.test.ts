import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import type { Account, Command, Plan, Statement } from '../../src/domain/core/model'
import { cardQuote } from '../../src/domain/cards/card-emi'
import { balanceAt } from '../../src/domain/ledger/rollup'
import { placedClosingLedger, placedMovements, sourcePlacements } from '../../src/domain/statements/statement-attribution'
import { billTotals } from '../../src/domain/statements/statements'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { reviewId } from '../../src/domain/statements/statement-reconciliation'
import type { ReviewCycle, StatementReconciliation } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { cardMovementSelection } from '../../src/data/cards/card-activity'
import { queryEvents } from '../../src/data/core/queries'
import { Ledger } from '../../src/data/core/repository'
import { createVault, restoreVault } from '../../src/data/core/vault'
import { cardBook, spend } from '../support/book'

const day='2026-12-24',nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec:ReviewCycle={start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'}
let nth=7100
const row=(n:number,day:string,description:string,extra:Partial<StatementImportRow>={}):Omit<StatementImportRow,'id'>=>({
  amount:n,day,description,kind:'purchase',direction:'charge',bucket:'transactions',page:1,...extra,
})
function source(rows:ReturnType<typeof row>[],cycle:ReviewCycle=nov,previousBalance=0):StatementImport{
  const sourceHash=(++nth).toString(16).padStart(64,'0')
  const debit=rows.filter(x=>x.direction==='charge').reduce((a,x)=>a+x.amount,0),credit=rows.filter(x=>x.direction==='credit').reduce((a,x)=>a+x.amount,0)
  return {type:'statement-import',id:statementImportId(sourceHash),sourceHash,stagedOn:day,card:'card',reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',period:{...cycle,statementDate:cycle.close},issues:[],pages:['text'],
    rows:rows.map((x,i)=>({...x,id:'row:'+(i+1)})),printed:{previousBalance,totalDebits:debit,totalCredits:credit,financeCharges:0,totalDue:previousBalance+debit-credit,minimumDue:0},
  }}
}
const meta=(label:string,date=day)=>({id:'ledger-recovery-'+ ++nth,day:date,label})
const run=(l:Ledger,c:Omit<Command,'id'|'day'|'label'>|Record<string,unknown>)=>l.command({...meta('Synthetic ledger test'),...c} as Command)
const stage=(l:Ledger,s:StatementImport)=>run(l,{type:'statement-import',staged:s})
async function change(l:Ledger,s:StatementImport,action:StatementSessionAction){
  return l.command({...meta('Synthetic statement session'),type:'statement-session',importId:s.id,expectedRevision:await l.adapter.revision(),action})
}
const add=(l:Ledger,s:StatementImport,...names:string[])=>change(l,s,{type:'add',includeMatches:true,rows:names.map((name,i)=>({row:'row:'+(i+1),name,time:'00:30',timeFilled:true,category:'other'}))})
const confirmBill=(l:Ledger,s:StatementImport)=>change(l,s,{type:'review',action:{type:'record-bill'}})
const liveBill=async(l:Ledger,s:StatementImport)=>(await l.document<Statement>((await l.document<StatementReconciliation>(reviewId(s.id)))!.bill!.id))!
async function issuerClose(l:Ledger,s:Statement){
  const {placement}=await sourcePlacements(l,s.card)
  const entries=await placedMovements(l,s.card,placement,s.start,s.close)
  const bills=new Map((await l.related<Statement>('statement','card',s.card)).map(x=>[x.id,x]))
  return placedClosingLedger(await balanceAt(l,(await l.book()).months,s.card,s.close),billTotals(s,entries),s,entries,bills,placement)
}

test('switching card rules never alters a confirmed close; newer billing projections agree with Activity',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:true})
  const id=await b.run(spend(7500,{day:nov.close,label:'Synthetic closing purchase'}))
  await b.run({type:'statement',statement:{id:'manual-nov',name:'November',card:'card',total:0,minimum:0,rounding:false,...nov}})
  const initial=await b.bill('manual-nov')
  assert.equal(initial.closingDayNextBill,true);assert.equal(await issuerClose(l,initial),0)
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  const pending=source([row(7500,nov.close,'Synthetic closing purchase')],dec)
  await stage(l,pending)
  assert.equal((await b.bill('manual-nov')).closingDayNextBill,true);assert.equal(await issuerClose(l,initial),0)
  const unbilled=cardMovementSelection('card',[initial],'unbilled','2026-12',day)
  assert.ok((await queryEvents(l,unbilled.filters)).items.some(e=>e.id===id))
  assert.deepEqual((await queryEvents(l,cardMovementSelection('card',[initial],initial.id,'2026-11',day).filters)).items,[])
  await b.restorable()
})

test('closing-day midnight payment binds one older settlement and whole undo leaves the original payment intact',async()=>{
  const b=await cardBook(),l=b.ledger
  const old=source([row(33000,'2026-11-19','Paper shop')]);await stage(l,old);await add(l,old,'Paper shop');await confirmBill(l,old)
  const original=await run(l,{type:'card-payment',day:nov.close,time:'23:58',label:'Bank repayment',card:'card',funding:[{account:'bank',amount:15000}],beforeClose:true})
  const s=source([row(15000,dec.start,'Bank repayment',{direction:'credit',kind:'payment',time:'00:02'})],dec,33000)
  await stage(l,s)
  assert.equal((await liveBill(l,old)).paid,0)
  await change(l,s,{type:'review',action:{type:'link',as:'payment',entry:original,rows:[{row:'row:1'}]}})
  const prior=await liveBill(l,old)
  assert.equal(prior.paid,15000);assert.equal(prior.total,33000);assert.equal(prior.ledger,-33000);assert.equal(await issuerClose(l,prior),-33000)
  assert.equal((await l.entry(original))?.statement,prior.id)
  await b.restorable()
  await change(l,s,{type:'undo'})
  assert.equal((await liveBill(l,old)).paid,0);assert.equal((await l.entry(original))?.statement,undefined)
  assert.equal((await l.entry(original))?.kind,'card-payment');assert.equal(await b.balance('card'),-18000)
  await b.restorable()
})

test('a later zero-delta absolute checkpoint blocks import undo on the affected account',async()=>{
  const b=await cardBook(),l=b.ledger,s=source([row(54000,'2026-11-06','Checkpoint shop')])
  await stage(l,s);await add(l,s,'Checkpoint shop')
  await b.run({type:'adjustment',day:'2026-12-25',label:'Authoritative closing balance',account:'card',absolute:true,amount:-54000})
  const before=await b.adapter.revision()
  await assert.rejects(change(l,s,{type:'undo'}),/balance checkpoint/i)
  assert.equal(await b.adapter.revision(),before);assert.equal(await b.balance('card'),-54000);await b.restorable()
})

test('delayed HDFC GST uses the earlier expense month and later issuer bill through encrypted backup and undo',async()=>{
  const phrase='synthetic statement ledger recovery; no real data',a=await createVault(phrase)
  let current:Awaited<ReturnType<typeof createVault>>=a
  try{
    let l=new Ledger(a)
    await run(l,{type:'account',day:'2026-01-01',account:{type:'account',id:'card',name:'Synthetic HDFC card',kind:'card',balance:0,limit:10000000},opening:0})
    const s=source([row(402402,'2026-11-30','EMI PRIN NBR 10001 4/6',{kind:'emi',time:'00:00'}),
      row(20247,'2026-11-30','EML INT NBR 10001 4/6',{kind:'fees',time:'00:00'})])
    await stage(l,s)
    await change(l,s,{type:'adopt',openingChecked:true,terms:{name:'Synthetic installment',booked:1222358,months:6,first:4,rateBps:1500,fee:0,taxBps:1800},
      posting:{rows:[{row:'row:1',component:'principal'},{row:'row:2',component:'interest'}],time:'00:00'}})
    await confirmBill(l,s)
    const plan=(await l.list<Plan>('plan'))[0],oldBill=await liveBill(l,s)
    const late=source([row(3644,'2026-11-30','IGST NBR 10001',{kind:'fees',time:'00:00',postedDay:'2026-12-01'})],dec,422649)
    await stage(l,late)
    await change(l,late,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{
      kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'Synthetic November interest GST',plan:plan.id,installment:plan.installments[0].id,
    }}})
    await confirmBill(l,late)
    const posted=(await l.document<Plan>(plan.id))!,bill=await liveBill(l,late),taxId=posted.installments[0].actual!.laterTax!.entry
    assert.equal((await l.entry(taxId))?.day,'2026-11-30');assert.equal(await issuerClose(l,oldBill),-422649);assert.equal(await issuerClose(l,bill),-426293)
    assert.equal((await l.month('2026-11'))?.spend,23891);assert.equal((await l.month('2026-12'))?.spend??0,0)
    assert.equal((await l.document<Account>(plan.emiAccount!))?.balance,-819956)
    assert.equal(cardQuote(posted).billed,426293)
    const billing=cardMovementSelection('card',[oldBill,bill],bill.id,'2026-12',day)
    assert.ok((await queryEvents(l,billing.filters)).items.some(e=>e.id===taxId))
    current=await restoreVault(await current.backup(),phrase,true);l=new Ledger(current)
    assert.equal((await l.document<Plan>(plan.id))?.installments[0].actual?.laterTax?.entry,taxId)
    await change(l,late,{type:'undo'})
    assert.equal((await l.document<Plan>(plan.id))?.installments[0].actual?.laterTax,undefined)
    assert.equal((await l.document<Account>('card'))?.balance,-422649)
    assert.equal((await l.month('2026-11'))?.spend,20247);assert.equal((await l.entry(taxId))?.voided?.how,'reversed')
    const replay=await restoreVault(await current.backup(),phrase,true)
    assert.equal((await new Ledger(replay).entry(taxId))?.voided?.how,'reversed')
    replay.lock(false)
  }finally{current.lock(false);a.lock(false)}
})

test('whole undo removes a purchase and its conversion when both genuinely came from the same source',async()=>{
  const b=await cardBook(),l=b.ledger
  const s=source([row(1200000,'2026-11-03','Nova Electronics'),row(1200000,'2026-11-05','EMI CONVERSION NBR 90113',{kind:'refund',direction:'credit'}),
    row(400000,'2026-11-25','EMI PRIN NBR 90113 1/3',{kind:'emi',time:'00:00'})])
  await stage(l,s);await add(l,s,'Nova Electronics')
  const purchase=(await l.movements('card',nov.start,nov.close)).find(e=>e.kind==='purchase')!
  await change(l,s,{type:'convert',terms:{name:'Nova installment',booked:1200000,months:3,first:1,rateBps:0,fee:0,taxBps:1800},
    purchase:purchase.id,row:'row:2',time:'00:30',timeFilled:true,posting:{rows:[{row:'row:3',component:'principal'}],time:'00:00'}})
  assert.equal(await b.balance('card'),-400000);assert.equal((await b.month('2026-11')).spend,1200000)
  await b.restorable();await change(l,s,{type:'undo'});await b.restorable()
  assert.equal(await b.balance('card'),0);assert.equal((await b.month('2026-11')).spend,0)
  assert.ok((await l.entry(purchase.id))?.voided)
})
