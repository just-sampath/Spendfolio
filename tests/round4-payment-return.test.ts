import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCardAnalytics } from '../src/data/card-analytics'
import { parseStatementPages } from '../src/data/statement-pdf/layout'
import type { StatementPage } from '../src/data/statement-pdf/layout'
import { summarizeCardActivity } from '../src/domain/card-analytics'
import { assessStatementImport, displayedStatementKind, statementImportId, unsupportedStatementType } from '../src/domain/statement-import'
import type { StatementImport, StatementImportRow } from '../src/domain/statement-import'
import { inlineKinds, possibleEmiRow } from '../src/domain/statement-reconciliation'
import type { ReviewAction } from '../src/domain/statement-reconciliation'
import { cardBook, spend } from './support/book'

const cycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const day='2026-12-22'
const movementDay='2026-11-05'
const returned=[
  'AUTO-DEBIT RETURN','AUTO DEBIT RETURNED','AUTODEBIT-REVERSAL',
  'DIRECT DEBIT RETURN','RETURN OF DIRECT-DEBIT','DIRECT DEBIT PAYMENT RETURNED',
  'AUTO PAYMENT FAILED','AUTOPAY BOUNCED','Automatic Payment Reversed',
  'REPAYMENT RETURNED','REPAYMENT DISHONOURED','RETURN OF CARD REPAYMENT',
  'NACH DEBIT RETURNED','ECS PAYMENT FAILED','STANDING INSTRUCTION PAYMENT REVERSAL',
]
const rows=(descriptions:readonly [string,string][]):StatementPage=>{
  const lines:[string,number][][]=[
    [['HDFC Bank fictional',20]],[['Statement period: 01/11/2026 to 30/11/2026',20]],[['Payment due date: 19/12/2026',20]],
    [['Domestic Transactions',32]],[['DATE & TIME',32],['TRANSACTION DESCRIPTION',154],['REWARDS',380],['AMOUNT',465],['PI',574]],
    ...descriptions.map(([description,amount],i):[string,number][]=>[[String(i+1).padStart(2,'0')+'/11/2026 12:00',32],[description,154],[amount,455]]),
  ]
  return {width:600,height:842,method:'text',words:lines.flatMap((l,i)=>l.flatMap(([s,x])=>
    [...s.matchAll(/\S+/g)].map(m=>({t:m[0],x0:x+m.index*4,x1:x+(m.index+m[0].length)*4,y:18+i*15,h:10}))))}
}

test('repayment return methods retain their exact printed signs and no suggested purchase, while merchant returns retain their refund type',()=>{
  const cases=returned.map((label,i):[string,string]=>[label,'INR '+(i+1)+'.17 DR'])
  const controls:[string,string][]=[
    ['UPI PAYMENT REFUND','INR 25.25 CR'],['MERCHANT RETURN REFUND','INR 34.00 CR'],
    ['RETURN GIFT STORE','INR 15.00 DR'],['AUTO PARTS STORE','INR 50.00 DR'],
    ['PAYMENT RECEIVED','INR 400.00 CR'],['DIRECT DEBIT RETURNED','INR 73.00 CR'],
  ]
  const parsed=parseStatementPages([rows([...cases,...controls])])
  assert.equal(parsed.rows.length,cases.length+controls.length)
  assert.deepEqual(parsed.issues,[])
  for(const [i,r] of parsed.rows.slice(0,cases.length).entries()){
    assert.deepEqual([r.description,r.direction,r.kind,r.amount],[returned[i],'charge','other-charge',(i+1)*100+17])
    assert.equal(unsupportedStatementType(r),'payment-return')
    assert.deepEqual(inlineKinds(r),[])
    assert.equal(possibleEmiRow(r),false)
  }
  assert.deepEqual(parsed.rows.slice(cases.length).map(r=>[r.kind,r.direction,r.amount]),[
    ['refund','credit',2525],['refund','credit',3400],['purchase','charge',1500],['purchase','charge',5000],
    ['payment','credit',40000],['other-credit','credit',7300],
  ])
  assert.equal(unsupportedStatementType(parsed.rows.at(-1)!),'payment-return')
  for(const r of parsed.rows.slice(cases.length,-1))assert.equal(unsupportedStatementType(r),undefined)
  assert.deepEqual(inlineKinds(parsed.rows[cases.length]),['refund'])
  assert.deepEqual(inlineKinds(parsed.rows[cases.length+2]),['purchase'])
  assert.equal(unsupportedStatementType({description:'DIRECT DEBIT'}),undefined)
  assert.equal(unsupportedStatementType({description:'UNCLASSIFIED FICTIONAL DEBIT'}),undefined)
})

test('previously staged auto-debit returns never become purchase evidence, even when a matching purchase already exists',async()=>{
  const b=await cardBook()
  const hash='5'.repeat(64)
  const row=(n:number,description:string,amount:number,kind:StatementImportRow['kind'],direction:StatementImportRow['direction']):StatementImportRow=>({
    id:'row:'+n,description,amount,kind,direction,day:movementDay,time:'12:00',bucket:'transactions',page:1,
  })
  // A historical parser mistakenly stored the repayment return as a purchase.
  const source:StatementImport={type:'statement-import',id:statementImportId(hash),sourceHash:hash,card:'card',stagedOn:day,reviewed:{},
    data:{version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:cycle,issues:[],rows:[
      row(1,'FICTIONAL REAL PURCHASE',1000_00,'purchase','charge'),
      row(2,'PAYMENT RECEIVED',400_00,'payment','credit'),
      row(3,'AUTO-DEBIT RETURN',400_00,'purchase','charge'),
    ],printed:{previousBalance:0,totalDebits:1400_00,totalCredits:400_00,financeCharges:0,totalDue:1000_00,minimumDue:100_00}}}
  const purchase=await b.run(spend(1000_00,{day:movementDay,label:'FICTIONAL REAL PURCHASE'}))
  const paid=await b.run({type:'card-payment',day:movementDay,card:'card',funding:[{account:'bank',amount:400_00}]})
  const manual=await b.run(spend(400_00,{day:movementDay,label:'FICTIONAL INDEPENDENT PURCHASE'}))
  await b.run({type:'statement-import',day,staged:source})
  const act=async(action:ReviewAction)=>b.run({type:'statement-review',day,importId:source.id,expectedRevision:await b.adapter.revision(),action})
  await act({type:'cycle',cycle})
  await act({type:'link',rows:[{row:'row:1'}],as:'purchase',entry:purchase})
  await act({type:'link',rows:[{row:'row:2'}],as:'payment',entry:paid})
  assert.equal(assessStatementImport(source.data).status,'figures-match')
  const returned=source.data.rows[2],refs=[{row:'row:3'}],revision=await b.adapter.revision()
  assert.equal(displayedStatementKind(returned),'other-charge')
  assert.deepEqual((await b.ledger.statementCandidates(source.id,revision,refs)).items,[])
  assert.deepEqual(inlineKinds(returned),[])
  const before=[await b.balance('card'),await b.balance('bank'),await b.month('2026-11')]
  await assert.rejects(act({type:'link',rows:refs,as:'purchase',entry:manual}),/reversed card payment/)
  await assert.rejects(act({type:'post',rows:refs,posting:{kind:'purchase',day:movementDay,time:'12:00',label:'AUTO-DEBIT RETURN',category:'food'}}),/reversed card payment/)
  const v=await b.ledger.statementReview(source.id)
  assert.equal(v.report.matched.rows,2)
  assert.ok(v.report.flags.includes('unresolved-rows'))
  assert.notEqual(v.report.status,'reconciled')
  assert.equal(await b.adapter.revision(),revision)
  assert.deepEqual([await b.balance('card'),await b.balance('bank'),await b.month('2026-11')],before)
  const a=await readCardAnalytics(b.ledger,{mode:'calendar',month:'2026-11',card:'card',today:day})
  assert.equal(summarizeCardActivity(a.current,{reconciledOnly:true},7).totals.ownSpend,0)
  await b.restorable()
})
