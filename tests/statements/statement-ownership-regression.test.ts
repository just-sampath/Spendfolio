import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementImportId } from '../../src/domain/statements/statement-import'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardBook, spend } from '../support/book'
import type { Book } from '../support/book'

const day='2026-12-24', nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}, dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
let serial=68921
function source(name:string,period:ReviewCycle,previous=0,occurrence=nov.close,time='22:15',postedDay?:string):StatementImport {
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const row:StatementImportRow={id:'row:1',day:occurrence,time,description:name,direction:'charge',kind:'purchase',bucket:'transactions',page:1,amount:50000,...(postedDay?{postedDay}:{})}
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],rows:[row],
    printed:{previousBalance:previous,totalDue:previous+50000,totalDebits:50000,totalCredits:0,financeCharges:0,minimumDue:0}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const act=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-session',day,expectedRevision,importId:s.id,action:a}))
const read=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const link=(b:Book,s:StatementImport,entry:string)=>act(b,s,{type:'review',action:{type:'link',as:'purchase',entry,rows:[{row:'row:1'}]}})
const add=(b:Book,s:StatementImport)=>act(b,s,{type:'add',includeMatches:false,rows:[{row:'row:1',name:s.data.rows[0].description,category:'other',time:s.data.rows[0].time!}]})
const record=(b:Book,s:StatementImport)=>act(b,s,{type:'review',action:{type:'record-bill'}})

test('explicit midnight link cannot take a charge from a no-PDF bill; actual independently deferred charge can match',async()=>{
  for(const deferred of [false,true]){
    const b=await cardBook(); await b.run({type:'card-closing-preference',card:'card',day,nextBill:deferred})
    const purchase=await b.run(spend(50000,{day:nov.close,time:'23:58',label:'Cedar store'}))
    await b.run({type:'statement',day,statement:{id:'nov',name:'November',card:'card',total:deferred?0:50000,minimum:0,rounding:false,...nov}})
    const s=source('Cedar store',dec,0,dec.start,'00:02');await stage(b,s)
    const prior=await statementBillProof(b.ledger,await b.bill('nov')),rev=await b.adapter.revision()
    if(deferred){assert.equal((await read(b,s)).validation!.items[0].status,'matched');await link(b,s,purchase)}
    else{assert.equal((await read(b,s)).validation!.items[0].status,'needs-you');await assert.rejects(link(b,s,purchase),/older recorded bill has no PDF/);assert.equal(await b.adapter.revision(),rev)}
    assert.deepEqual(await statementBillProof(b.ledger,await b.bill('nov')),prior)
    await b.restorable()
  }
})

test('distinct new printed charge adds separately after prior source Clear; original can be re-linked without being borrowed',async()=>{
  const b=await cardBook(),old=source('Cedar store',nov)
  await stage(b,old);await add(b,old);await record(b,old)
  const original=(await read(b,old)).report.rows[0].movement!.entry,bill=(await read(b,old)).report.bill!.id
  await act(b,old,{type:'review',action:{type:'clear',row:'row:1'}})
  const prior=await statementBillProof(b.ledger,await b.bill(bill))
  const later=source('Birch pharmacy',dec,50000,nov.close,'22:15',dec.start)
  await stage(b,later)
  assert.equal((await read(b,later)).validation!.items.find(x=>x.row==='row:1')!.status,'missing')
  await assert.rejects(link(b,later,original),/already used by a different source/)
  await link(b,old,original);await add(b,later);await record(b,later)
  assert.equal(await b.balance('card'),-100000)
  assert.deepEqual(await statementBillProof(b.ledger,await b.bill(bill)),prior)
  await b.restorable()
})

test('the original source can reconfirm its own cleared origin even if a later staged PDF repeats it',async()=>{
  const b=await cardBook(),old=source('Cedar store',nov)
  await stage(b,old);await add(b,old);await record(b,old)
  const original=(await read(b,old)).report.rows[0].movement!.entry
  await act(b,old,{type:'review',action:{type:'clear',row:'row:1'}})
  const later=source('Cedar store',dec,50000,nov.close,'22:15',dec.start)
  await stage(b,later)
  assert.equal((await read(b,later)).validation!.items.find(x=>x.row==='row:1')!.status,'needs-you')
  await link(b,old,original)
  assert.equal(await b.balance('card'),-50000)
  await b.restorable()
})

test('manual recorded provenance after Clear supports own relink and separate late Add, never owning manual money',async()=>{
  const b=await cardBook(),old=source('Cedar store',nov)
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  const original=await b.run(spend(50000,{day:nov.close,time:'22:15',label:'Cedar store'}))
  await stage(b,old);await link(b,old,original);await record(b,old)
  const bill=(await read(b,old)).report.bill!.id,prior=await statementBillProof(b.ledger,await b.bill(bill))
  await act(b,old,{type:'review',action:{type:'clear',row:'row:1'}})
  assert.equal((await read(b,old)).validation!.items.find(x=>x.row==='row:1')!.status,'needs-you')
  await assert.rejects(add(b,old),/safe to add/)
  await assert.rejects(act(b,old,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{kind:'purchase',category:'other',day:nov.close,time:'22:15',label:'Cedar store'}}}),/previously verified|existing card movement/)
  await b.restorable()
  const later=source('Birch pharmacy',dec,50000,nov.close,'22:15',dec.start);await stage(b,later)
  assert.equal((await read(b,later)).validation!.items.find(x=>x.row==='row:1')!.status,'missing')
  await link(b,old,original);await add(b,later);await record(b,later)
  assert.deepEqual(await statementBillProof(b.ledger,await b.bill(bill)),prior)
  await b.restorable();await act(b,later,{type:'undo'});await act(b,old,{type:'undo'})
  assert.equal(await b.balance('card'),-50000)
  const e=await b.ledger.entry(original);assert.ok(e&&!e.voided)
  await b.restorable()
})

test('a later review with a confirmed unrelated row does not veto an earlier merely overlapping staged row',async()=>{
  const b=await cardBook(),older=source('Cedar store',nov),later=source('Cedar store',dec,50000,nov.close,'22:15',dec.start)
  // Staged later has another current-cycle item, which can be safely confirmed.
  const otherRow:StatementImportRow={id:'row:2',day:dec.start,time:'10:22',description:'Independent coffee',direction:'charge',kind:'purchase',bucket:'transactions',page:1,amount:12500}
  later.data.rows.push(otherRow)
  later.data.printed.totalDue=112500;later.data.printed.totalDebits=62500
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  const original=await b.run(spend(50000,{day:nov.close,time:'22:15',label:'Cedar store'}))
  await stage(b,older);await stage(b,later)
  await act(b,later,{type:'add',includeMatches:false,rows:[{row:'row:2',name:'Independent coffee',category:'other',time:'10:22'}]})
  assert.equal((await read(b,older)).validation!.items.find(x=>x.row==='row:1')!.status,'matched')
  await link(b,older,original)
  assert.equal((await read(b,later)).validation!.items.find(x=>x.row==='row:1')!.status,'needs-you')
  assert.equal(await b.balance('card'),-62500);await b.restorable()
})
