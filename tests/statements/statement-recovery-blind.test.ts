/** Exact 0c6bc4b review, synthetic records only. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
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
let serial=39779
function source(rows:Row[],period=nov,previous=0):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const debit=rows.reduce((x,r)=>x+(r.direction==='credit'?0:r.amount),0),credit=rows.reduce((x,r)=>x+(r.direction==='credit'?r.amount:0),0)
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],
    rows:rows.map((r,i)=>({id:'row:'+(i+1),direction:'charge',kind:'purchase',bucket:'transactions',page:1,...r})),
    printed:{previousBalance:previous,totalDue:previous+debit-credit,totalDebits:debit,totalCredits:credit,financeCharges:0,minimumDue:0}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const confirm=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-session',day,expectedRevision,importId:s.id,action:a}))
const view=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const accepted=(p:Promise<string>)=>p.then(()=>true,e=>{console.error('rejected:',e.message);return false})
const post=(b:Book,s:StatementImport,row='row:1')=>confirm(b,s,{type:'review',action:{type:'post',rows:[{row}],posting:{
  kind:'purchase',category:'other',day:s.data.rows[0].day,time:s.data.rows[0].time??'00:30',label:s.data.rows[0].description}}})

test('a close-date midnight match must not remove a purchase from an older no-PDF saved bill',async()=>{
  const b=await cardBook()
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  const charge=await b.run(spend(50000,{day:nov.close,time:'23:58',label:'Cedar store'}))
  await b.run({type:'statement',day,statement:{id:'nov',name:'November',card:'card',total:50000,minimum:0,rounding:false,...nov}})
  const s=source([{day:dec.start,description:'Cedar store',amount:50000,time:'00:02'}],dec)
  await stage(b,s)
  const before=await statementBillProof(b.ledger,await b.bill('nov'))
  const compare=(await view(b,s)).validation?.items.find(x=>x.row==='row:1')
  const rev=await b.adapter.revision()
  const ok=await accepted(confirm(b,s,{type:'add',includeMatches:true,rows:[]}))
  const after=await statementBillProof(b.ledger,await b.bill('nov'))
  console.error('midnight source candidate',compare?.status,compare?.entry?.id,charge,'old close',before.closing,after.closing)
  if(ok) await b.restorable()
  assert.deepEqual({ok,closing:after.closing,revision:await b.adapter.revision()},{ok:false,closing:before.closing,revision:rev})
})

test('importing an older PDF second must not let the same printed purchase be posted twice',async()=>{
  const b=await cardBook()
  const row:Row={day:nov.close,description:'Cedar store',amount:50000,time:'22:15'}
  const late=source([{...row,postedDay:dec.start}],dec)
  await stage(b,late);await post(b,late)
  await confirm(b,late,{type:'review',action:{type:'record-bill'}})
  const older=source([row])
  await stage(b,older)
  const before=await b.balance('card'),rev=await b.adapter.revision()
  const ok=await accepted(post(b,older))
  console.error('older imported after later; entry status', (await view(b,older)).validation?.items.find(x=>x.row==='row:1')?.status,'card was',before,'now',await b.balance('card'))
  if(ok) await b.restorable()
  assert.deepEqual({ok,card:await b.balance('card'),revision:await b.adapter.revision()},{ok:false,card:before,revision:rev})
})
