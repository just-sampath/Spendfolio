import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, Command, Plan, Statement, Claim } from '../../src/domain/core/model'
import { Ledger, MemoryAdapter } from '../../src/data/core/repository'
import { estimateCardEmi, expectedRow } from '../../src/domain/cards/card-emi'
import { addMonths, principalLeft, sum, today } from '../../src/domain/core/math'
let seq=0
const m=(label='Review fixture',day='2026-03-10')=>({id:'review-'+ ++seq,day,label})
async function fixture(){
  const l=new Ledger(new MemoryAdapter())
  for(const [id,kind,n] of [['bank','bank',10000000],['card','card',0],['mira','person',0]] as const)
    await l.command({...m(id,'2026-01-01'),type:'account',account:{id,type:'account',kind,name:id,balance:0,limit:kind==='card'?10000000:undefined},opening:n})
  return l
}
const purchase=(f:Partial<Extract<Command,{type:'purchase'}>>={})=>({...m(),type:'purchase' as const,funding:[{account:'bank',amount:200000}],category:'food',shares:[{person:'mira',amount:170000}],...f})
const balance=async(l:Ledger,id:string)=>(await l.document<Account>(id))!.balance
test('a second card cycle cannot overlap or duplicate the same card and close date',async()=>{
  const l=await fixture();const s={id:'s1',name:'March',card:'card',start:'2026-02-11',close:'2026-03-10',due:'2026-03-29',total:0,minimum:0,rounding:false}
  await l.command({...m(),type:'statement',statement:s})
  await assert.rejects(l.command({...m(),type:'statement',statement:{...s,id:'s2'}}),/statement|cycle/i)
  await assert.rejects(l.command({...m(),type:'statement',statement:{...s,id:'s3',start:'2026-03-09',close:'2026-04-10',due:'2026-04-29'}}),/statement|cycle/i)
})
test('confirmed issuer rounding adds a balancing adjustment once, not a memo',async()=>{
  const l=await fixture();await l.command(purchase({day:'2026-03-09',funding:[{account:'card',amount:100009}],shares:[]}))
  const c={...m(),type:'statement' as const,statement:{id:'bill',name:'March',card:'card',start:'2026-02-11',close:'2026-03-10',due:'2026-03-29',total:100035,minimum:10000,rounding:true}}
  await l.command(c);await l.command(c)
  assert.equal(await balance(l,'card'),-100035)
  assert.equal((await l.document<Statement>('bill'))!.ledger,-100035)
  assert.equal((await l.month('2026-03'))!.spend,100009)
})
test('an unrelated borrowing cannot prevent a repayment of an open purchase share',async()=>{
  const l=await fixture();const p=purchase();await l.command(p)
  await l.command({...m(),type:'borrow',person:'mira',account:'bank',amount:200000})
  assert.equal(await balance(l,'mira'),-30000)
  await l.command({...m(),type:'settle-in',person:'mira',account:'bank',purchase:p.id,amount:50000})
  assert.equal(await balance(l,'mira'),-80000)
  assert.equal((await l.document<Claim>(p.id))!.shares[0].settled,50000)
  await assert.rejects(l.command({...m(),type:'settle-in',person:'mira',account:'bank',purchase:p.id,amount:120001}),/share|outstanding/i)
})
test('future actual income cannot increase today’s live balances',async()=>{
  const l=await fixture(),before=await balance(l,'bank')
  await assert.rejects(l.command({...m('Not yet received',addMonths(today(),1)),type:'income',account:'bank',amount:12345}),/future|actual/i)
  assert.equal(await balance(l,'bank'),before)
})
test('actual card EMI below scheduled principal rebalances all remaining principal and rejects direct EMI payments',async()=>{
  const l=await fixture()
  const q=estimateCardEmi({offer:'upfront',checkout:3500000,payInFull:3500000,down:0,booked:0,aprBps:1400,booking:'2026-03-10',basis:'30-day',firstDays:30,gstBps:1800,feeExGst:29900,offset:0},6,'2026-04-10')
  const buy=purchase({funding:[{account:'card',amount:q.terms.booked}],shares:[]});await l.command(buy)
  const p:Plan={type:'plan',id:'plan',name:'No cost',debt:'card',purchase:buy.id,certainty:'estimated',noCost:true,subsidy:q.terms.offset,installments:q.installments,cardTerms:q.terms}
  await l.command({...m(),type:'plan',plan:p});await l.command({...m(),type:'emi-convert',plan:p.id})
  await assert.rejects(l.command({...m('Incorrect route','2026-04-10'),type:'emi-payment',plan:p.id,installment:p.installments[0].id,funding:[{account:'bank',amount:100}]}),/statement|issuer/i)
  const actual={...expectedRow(p.installments[0]),principal:p.installments[0].principal-10000,day:'2026-04-10'}
  await l.command({...m('Actual row',actual.day),type:'emi-bill',plan:p.id,installment:p.installments[0].id,actual})
  const after=(await l.document<Plan>(p.id))!
  assert.equal(sum(after.installments.map(r=>r.actual?.principal??r.principal)),q.terms.booked)
  assert.equal(sum(after.installments.filter(r=>!r.actual).map(r=>r.principal)),principalLeft(after))
})
test('manual refund ownership and category allocation wins over proportional allocation',async()=>{
  const l=await fixture();const p=purchase();await l.command(p)
  await l.command({...m(),type:'refund',account:'bank',purchase:p.id,amount:10000,allocation:{own:10000,shares:[]},category:'other'} as unknown as Command)
  const c=(await l.document<Claim>(p.id))!
  assert.equal(c.ownRefunded,10000);assert.equal(c.shares[0].refunded,0)
  assert.equal((await l.month('2026-03'))?.categories.other,-10000)
})

test('older statement references cannot double count upcoming card debt and partial payments settle the latest snapshot',async()=>{
  const l=await fixture();await l.command(purchase({day:'2026-03-05',funding:[{account:'card',amount:200000}],shares:[]}))
  const older={id:'older',name:'March',card:'card',start:'2026-02-01',close:'2026-03-01',due:'2026-03-23',minimum:0,total:100000,rounding:false}
  const newer={...older,id:'newer',name:'April',start:'2026-03-02',close:'2026-04-01',due:'2026-04-23',total:200000}
  await l.command({...m('March','2026-03-01'),type:'statement',statement:older})
  await l.command({...m('April','2026-04-01'),type:'statement',statement:newer})
  await l.command({...m('Repay','2026-04-07'),type:'card-payment',card:'card',statement:older.id,funding:[{account:'bank',amount:50000}]})
  assert.equal((await l.document<Statement>('older'))!.paid,50000)
  assert.equal((await l.document<Statement>('newer'))!.paid,50000)
  assert.equal(await balance(l,'card'),-150000)
  assert.equal((await l.month('2026-04'))!.spend,0)
})
test('correction preserves original, reverses its month and records the corrected date/category atomically',async()=>{
  const l=await fixture(),original=purchase({shares:[]})
  await l.command(original)
  const correction={...m('Incorrect amount and date','2026-04-02'),type:'correct' as const,entry:original.id,reason:'Checked the receipt',replacement:{...m('Correct','2026-02-25'),id:'',type:'purchase' as const,funding:[{account:'bank',amount:125000}],category:'groceries',shares:[]}}
  correction.replacement.id=correction.id+':corrected'
  await Promise.all([l.command(correction),l.command(correction)])
  assert.equal((await l.month('2026-03'))!.spend,0)
  assert.equal((await l.month('2026-02'))!.categories.groceries,125000)
  assert.equal(await balance(l,'bank'),10000000-125000)
  assert.equal((await l.entry(original.id))!.amount,200000)
  assert.equal((await l.entry(correction.id+':reversal'))!.linked,original.id)
  for(let i=0;i<2;i++)await assert.rejects(l.command({...correction,id:'another'+i,replacement:undefined}),/already been reversed/)
})
test('dependent purchase correction is prohibited without changing any source records',async()=>{
  const l=await fixture(),original=purchase();await l.command(original)
  await l.command({...m(),type:'settle-in',person:'mira',account:'bank',purchase:original.id,amount:10000})
  const before=await balance(l,'bank')
  for(let i=0;i<2;i++)await assert.rejects(l.command({...m(),type:'correct',entry:original.id,reason:'Mistake'}),/linked schedule|reimbursement/)
  assert.equal(await balance(l,'bank'),before);assert.equal((await l.document<Claim>(original.id))!.reversed,undefined)
})
test('batch validates everything before commit and child retries cannot duplicate postings',async()=>{
  const l=await fixture(),id='atomic-batch'
  const first={...m('Tea'),id:id+':0',type:'purchase' as const,funding:[{account:'bank',amount:5000}],shares:[],category:'food'}
  const second={...m('Error'),id:id+':1',type:'transfer' as const,amount:7000,from:'bank',to:'bank'}
  const base={...m(),id,type:'batch' as const}
  for(let i=0;i<2;i++)await assert.rejects(l.command({...base,postings:[first,second]}),/different/)
  assert.equal(await l.entry(first.id),undefined)
  const valid={...m('Income'),id:id+':1',type:'income' as const,account:'bank',amount:7000}
  const batch={...base,postings:[first,valid]}
  await Promise.all([l.command(batch),l.command(batch)])
  await l.command(first);await l.command(valid)
  assert.equal(await balance(l,'bank'),10002000)
  await assert.rejects(l.command({...valid,amount:1}),/retry identifier/)
})
test('absolute valuation, zero reconciliation and actual insurance premiums remain audited and do not auto-post',async()=>{
  const l=await fixture()
  await l.command({...m('Fixed deposit','2026-01-01'),type:'account',opening:100000,account:{id:'fd',type:'account',kind:'fd',name:'FD',balance:0}})
  await l.command({...m('FD actual'),type:'valuation',account:'fd',amount:123456,absolute:true})
  assert.equal(await balance(l,'fd'),123456)
  await assert.rejects(l.command({...m('Past snapshot','2026-01-02'),type:'valuation',account:'fd',amount:90000,absolute:true}),/effective date/)
  const audit={...m('Bank checked'),type:'reconcile' as const,account:'bank',reported:10000000}
  await l.command(audit);assert.equal(await l.entry(audit.id),undefined)
  assert.equal((await l.document(audit.id))?.type,'reconciliation')
  await l.command({...m('Policy'),type:'account',opening:0,account:{id:'policy',type:'account',kind:'insurance',name:'Policy',balance:0}})
  await l.command({...m(),type:'save',record:{type:'holding',id:'policy-renew',name:'Term insurance',account:'policy',invested:0,expected:45000,next:'2026-04-08',cadence:'yearly'}})
  const premium={...m('Premium','2026-04-08'),type:'purchase' as const,funding:[{account:'bank',amount:45000}],shares:[],category:'other',holding:'policy-renew',holdingDue:'2026-04-08'}
  await l.command(premium)
  await assert.rejects(l.command({...premium,id:'duplicate-premium'}),/occurrence/)
  assert.equal((await l.document<import('../../src/domain/core/model').Holding>('policy-renew'))!.next,'2027-04-08')
  assert.equal(await balance(l,'bank'),9955000)
})

test('a confirmed closing-date card payment settles that snapshot without creating a reconciliation difference',async()=>{
  const l=await fixture()
  await l.command(purchase({day:'2026-03-09',funding:[{account:'card',amount:100000}],shares:[]}))
  const statement={id:'same-day-bill',name:'March',card:'card',start:'2026-02-11',close:'2026-03-10',due:'2026-03-29',total:100000,minimum:10000,rounding:false}
  await l.command({...m(),type:'statement',statement})
  await l.command({...m(),type:'card-payment',card:'card',funding:[{account:'bank',amount:25000}]})
  const saved=(await l.document<Statement>(statement.id))!
  assert.equal(saved.paid,25000);assert.equal(saved.sameDayPayment,25000)
  await l.command({...m(),type:'statement',statement})
  assert.equal((await l.document<Statement>(statement.id))!.ledger,-100000)
})
test('one multi-claim incoming payment distributes recovery to each original trip independently',async()=>{
  const l=await fixture()
  for(const id of ['trip-a','trip-b'])await l.command({...m(id),type:'save',record:{id,type:'project',name:id,kind:'trip',start:'2026-03-01',color:'#555555',status:'open',people:['mira']}})
  for(const id of ['trip-a','trip-b'])await l.command(purchase({project:id,shares:[{person:'mira',amount:1000}],funding:[{account:'bank',amount:2000}]}))
  const settle={...m(),type:'settle-in' as const,person:'mira',account:'bank',amount:1500};await l.command(settle)
  const roll=(await l.month('2026-03'))!
  assert.equal(roll.projects['trip-a'].recovered+roll.projects['trip-b'].recovered,1500)
  assert.equal((await l.entry(settle.id))!.projectSettlements?.length,2)
})
