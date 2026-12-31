/** Exact 1f3e972 review, synthetic records only. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Plan } from '../../src/domain/core/model'
import type { ParsedStatement, StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementImportId } from '../../src/domain/statements/statement-import'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardBook, spend } from '../support/book'
import type { Book } from '../support/book'

const day='2026-12-24'
const nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
type Row=Pick<StatementImportRow,'day'|'description'|'amount'>&Partial<Omit<StatementImportRow,'id'|'day'|'description'|'amount'>>
let serial=21337
function source(rows:Row[],period:ReviewCycle=nov,extra:Partial<ParsedStatement>={}):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const debit=rows.reduce((x,r)=>x+(r.direction==='credit'?0:r.amount),0),credit=rows.reduce((x,r)=>x+(r.direction==='credit'?r.amount:0),0)
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],...extra,
    rows:rows.map((r,i)=>({id:'row:'+(i+1),direction:'charge',kind:'purchase',bucket:'transactions',page:1,...r})),
    printed:{previousBalance:0,totalDue:debit-credit,totalDebits:debit,totalCredits:credit,financeCharges:0,minimumDue:0,...extra.printed}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const confirm=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-session',day,expectedRevision,importId:s.id,action:a}))
const view=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const accepted=(p:Promise<string>)=>p.then(()=>true,(e)=>{console.error('rejected:',e.message);return false})
const terms={name:'Nova Electronics',booked:1_200_000,months:3,first:1,rateBps:0,fee:0,taxBps:1800}

test('loading the historical conversion cannot open a second existing HDFC issuer loan',async()=>{
  const b=await cardBook()
  const purchase=await b.run(spend(1_200_000,{day:'2026-11-03',time:'10:00',label:'Nova Electronics'}))
  const current=source([{day:'2026-12-16',description:'EMI PRIN NBR 90113 2/3',amount:400_000,kind:'emi',time:'00:00'}],dec)
  await stage(b,current)
  await confirm(b,current,{type:'adopt',terms:{...terms,booked:800_000,first:2},openingChecked:true,posting:{rows:[{row:'row:1',component:'principal'}],time:'00:00'}})
  const older=source([
    {day:'2026-11-05',description:'EMI CONVERSION NBR 90113',amount:1_200_000,direction:'credit',kind:'refund'},
    {day:'2026-11-25',description:'EMI PRIN NBR 90113 1/3',amount:400_000,kind:'emi',time:'00:00'},
  ],nov,{printed:{previousBalance:1_200_000,totalDue:400_000}})
  await stage(b,older)
  const prev=await b.adapter.revision()
  const ok=await accepted(confirm(b,older,{type:'convert',row:'row:1',purchase,terms,time:'00:30',timeFilled:true,posting:{rows:[{row:'row:2',component:'principal'}],time:'00:00'}}))
  const plans=(await b.ledger.list<Plan>('plan')).filter(x=>x.issuerLoan==='90113'&&!x.cancelled)
  console.error('conversion result',ok,'loan count',plans.length,'unbilled',await Promise.all(plans.map(x=>b.balance(x.emiAccount!))))
  if(ok) await b.restorable()
  assert.deepEqual({ok,planCount:plans.length,rev:await b.adapter.revision()},{ok:false,planCount:1,rev:prev})
})

test('bulk handles a standalone platform fee GST without rolling back other valid rows',async()=>{
  const b=await cardBook()
  const s=source([
    {day:'2026-11-09',description:'Regular store',amount:50_000,time:'09:10'},
    {day:'2026-11-10',description:'GST ON PLATFORM FEE',amount:1800,kind:'fees',time:'10:12'},
  ])
  await stage(b,s)
  const eligible=(await view(b,s)).validation?.items.filter(x=>x.status==='missing'&&x.autoKind&&x.row)??[]
  const batch=await accepted(confirm(b,s,{type:'add',includeMatches:true,rows:eligible.map(x=>({row:x.row!,name:x.preset!.name,time:'10:12',category:'other'}))}))
  assert.deepEqual({eligible:eligible.map(x=>x.row),batch,balance:await b.balance('card')},{eligible:['row:1','row:2'],batch:true,balance:-51_800})
})

test('a separately printed cash advance fee is recordable as fees without posting principal',async()=>{
  const b=await cardBook(),s=source([
    {day:'2026-11-07',description:'CASH ADVANCE ATM',amount:50_000,time:'10:12'},
    {day:'2026-11-07',description:'CASH ADVANCE FEE',amount:400,kind:'fees',time:'10:12'},
  ])
  await stage(b,s)
  const ok=await accepted(confirm(b,s,{type:'review',action:{type:'post',rows:[{row:'row:2'}],posting:{kind:'fees',day:'2026-11-07',time:'10:12',label:'Cash advance fee'}}}))
  assert.deepEqual({ok,card:await b.balance('card')},{ok:true,card:-400})
})

test('setting aside a possible source match does not prove the related entry belongs to the next bill',async()=>{
  const b=await cardBook(),entry=await b.run(spend(54_000,{day:'2026-11-06',time:'20:00',label:'Cafe'}))
  const s=source([{day:'2026-11-06',time:'10:00',description:'Cafe',amount:54_000}])
  await stage(b,s)
  assert.equal((await view(b,s)).validation?.items.find(x=>x.row==='row:1')?.status,'possible')
  await confirm(b,s,{type:'review',action:{type:'dismiss',row:'row:1',mode:'defer',reason:'Check which transaction this was'}})
  const earlier=(await view(b,s)).validation?.items.some(x=>x.status==='book-only'&&x.entry?.id===entry)
  const ok=await accepted(confirm(b,s,{type:'move-next',entry}))
  assert.deepEqual({ok,shownBookOnly:earlier,closing:(await view(b,s)).report.ledger?.closingSigned},
    {ok:false,shownBookOnly:false,closing:-54_000})
})

test('an attached unknown prior PDF cannot let a late next-cycle charge mutate a manually recorded prior bill',async()=>{
  const b=await cardBook()
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  const entry=await b.run(spend(50_000,{day:'2026-11-30',time:'09:00',label:'Old November charge'}))
  await b.run({type:'statement',day,statement:{id:'nov',name:'November',card:'card',total:50_000,minimum:0,rounding:false,...nov}})
  // A known same-day Next Bill override couldn't have been present in a bill
  // that counts this row in its close. Keep existing historical proof.
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:true})
  const s=source([{day:'2026-11-30',description:'Old November charge',amount:50_000,time:'09:00'}],dec,{printed:{previousBalance:0,totalDue:50_000}})
  await stage(b,s)
  const ok=await accepted(confirm(b,s,{type:'review',action:{type:'link',as:'purchase',entry,rows:[{row:'row:1'}]}}))
  const proof=await statementBillProof(b.ledger,await b.bill('nov'))
  assert.deepEqual({ok,closing:proof.closing},{ok:false,closing:-50_000})
})

test('a late Add missing credit-card charge must not silently invalidate a later verified zero-delta balance',async()=>{
  const b=await cardBook()
  await b.run(spend(12_000,{day:'2026-11-08',time:'20:00',label:'Other visible card movement'}))
  const check=await b.run({type:'reconcile',day:'2026-12-20',time:'12:00',label:'Confirmed card balance',account:'card',reported:-12_000})
  const s=source([{day:'2026-11-06',time:'10:00',description:'Cafe',amount:54_000}])
  await stage(b,s)
  const row=(await view(b,s)).validation?.items.find(x=>x.row==='row:1')
  const before=await b.adapter.revision()
  const ok=await accepted(confirm(b,s,{type:'add',includeMatches:false,rows:[{row:'row:1',name:'Cafe',time:'10:00',category:'food'}]}))
  console.error('checkpoint',await b.ledger.document(check),'validation',row?.status,'live card balance',await b.balance('card'))
  assert.deepEqual({ok,status:row?.status,balance:await b.balance('card'),rev:await b.adapter.revision()},{ok:false,status:'needs-you',balance:-12_000,rev:before})
})

test('an amount correction must stop before invalidating a later absolute reconciliation that had no new posting',async()=>{
  const b=await cardBook(),entry=await b.run(spend(45_000,{day:'2026-11-06',time:'10:00',label:'Cafe'}))
  const check=await b.run({type:'reconcile',day:'2026-12-20',time:'12:00',label:'Confirmed card balance',account:'card',reported:-45_000})
  const s=source([{day:'2026-11-06',time:'10:00',description:'Cafe',amount:54_000}])
  await stage(b,s)
  const row=(await view(b,s)).validation?.items.find(x=>x.row==='row:1')
  const before=await b.adapter.revision()
  const ok=await accepted(confirm(b,s,{type:'correct',row:'row:1',entry}))
  console.error('checkpoint',await b.ledger.document(check),'validation',row?.status,'live card balance',await b.balance('card'))
  assert.deepEqual({ok,balance:await b.balance('card'),rev:await b.adapter.revision()},{ok:false,balance:-45_000,rev:before})
})

test('book-only confirmed imports cannot erase a previous cycle by moving an unresolved amount discrepancy',async()=>{
  const b=await cardBook()
  const entry=await b.run(spend(45_000,{day:'2026-11-06',time:'10:00',label:'Cafe'}))
  const s=source([{day:'2026-11-06',time:'10:00',description:'Cafe',amount:54_000}])
  await stage(b,s)
  assert.equal((await view(b,s)).validation?.items.find(x=>x.row==='row:1')?.status,'possible')
  await confirm(b,s,{type:'review',action:{type:'dismiss',row:'row:1',mode:'skip',reason:'Statement has unclear amount'}})
  const ok=await accepted(confirm(b,s,{type:'move-next',entry}))
  assert.deepEqual({ok,closing:(await view(b,s)).report.ledger?.closingSigned},{ok:false,closing:-45_000})
})

test('identical old grouped EMI-interest GST is evidence against a later standalone duplicate',async()=>{
  const b=await cardBook()
  const tax:Row={day:'2026-11-30',description:'IGST NBR 90113',amount:3600,kind:'fees',time:'00:00'}
  const old=source([
    {day:'2026-11-30',description:'EMI PRIN NBR 90113 1/3',amount:400_000,kind:'emi',time:'00:00'},
    {day:'2026-11-30',description:'EMI INT NBR 90113 1/3',amount:20_000,kind:'fees',time:'00:00'},
    tax,
  ])
  await stage(b,old)
  const later=source([{...tax,postedDay:'2026-12-01'}],dec)
  await stage(b,later)
  const before=await b.adapter.revision()
  const ok=await accepted(confirm(b,later,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{
    kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'Issuer interest GST'}}}))
  assert.deepEqual({ok,balance:await b.balance('card'),rev:await b.adapter.revision()},{ok:false,balance:0,rev:before})
})

test('control: equally named verified processing-fee GST need not block a distinct next-bill interest GST',async()=>{
  const b=await cardBook()
  const tax:Row={day:'2026-11-30',description:'IGST NBR 90113',amount:3600,kind:'fees',time:'00:00'}
  const old=source([
    {day:'2026-11-30',description:'EMI PRIN NBR 90113 1/3',amount:400_000,kind:'emi',time:'00:00'},
    {day:'2026-11-30',description:'EMI PROCESSING FEE NBR 90113 1/3',amount:20_000,kind:'fees',time:'00:00'},
    tax,
  ])
  await stage(b,old)
  const later=source([{...tax,postedDay:'2026-12-01'}],dec)
  await stage(b,later)
  const ok=await accepted(confirm(b,later,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{
    kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'Issuer interest GST'}}}))
  assert.deepEqual({ok,balance:await b.balance('card')},{ok:true,balance:-3600})
})
