import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCardAnalytics } from '../../src/data/cards/card-analytics'
import { Ledger } from '../../src/data/core/repository'
import { analyticsMoney, calendarWindows, projectCardLeg, selectAnalyticsWindows, summarizeCardActivity } from '../../src/domain/cards/card-analytics'
import type { CardAnalyticsRequest, CardFilters, CycleChoice } from '../../src/domain/cards/card-analytics'
import type { Account, Entry, Plan, RewardProgram } from '../../src/domain/core/model'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewAction } from '../../src/domain/statements/statement-reconciliation'
import { Book, cardBook, emi, pay, posting, spend } from '../support/book'

const deviceDay='2026-12-22',period={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const baseRequest:CardAnalyticsRequest={month:'2026-11',today:deviceDay,mode:'calendar'}
const summary=(data:Awaited<ReturnType<typeof readCardAnalytics>>,filter:CardFilters={})=>summarizeCardActivity(data.current,filter,7)
const analyse=(b:Book,r:Partial<CardAnalyticsRequest>={})=>readCardAnalytics(b.ledger,{...baseRequest,...r})
const bill=(id:string,card:string,start:string,close:string,total:number)=>({
  type:'statement',day:deviceDay,statement:{id,card,name:id,total,minimum:Math.min(100,total),start,close,due:deviceDay,rounding:false},
})
const review=(b:Book,s:StatementImport,a:ReviewAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-review',day:deviceDay,importId:s.id,expectedRevision,action:a}))
const line=(n:number,amount:number,kind:StatementImportRow['kind']='purchase',day='2026-11-05'):StatementImportRow=>({
  id:'row:'+n,amount,day,kind,description:'Fictional '+kind,direction:['purchase','emi','fees','other-charge'].includes(kind)?'charge':'credit',page:1,bucket:'transactions',
})
function imported(rows:StatementImportRow[],total:number,known=true,card='card',serial=11):StatementImport{
  const hash=serial.toString(16).padStart(64,'0'),charges=rows.filter(x=>x.direction==='charge').reduce((n,x)=>n+x.amount,0)
  const credits=rows.filter(x=>x.direction==='credit').reduce((n,x)=>n+x.amount,0)
  return {type:'statement-import',id:statementImportId(hash),sourceHash:hash,card,stagedOn:deviceDay,reviewed:{},
    data:{version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:known?period:{statementDate:'2026-12-01',due:period.due},rows,
      printed:{previousBalance:0,totalDebits:charges,totalCredits:credits,totalDue:total,minimumDue:100,financeCharges:0},issues:[]}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',day:deviceDay,staged:s})
const link=(b:Book,s:StatementImport,n:number,entry:string)=>review(b,s,{type:'link',rows:[{row:'row:'+n}],entry,as:'purchase'})

test('calendar analytics compares equal elapsed days, respects leap month and never invents an actual window for the future',()=>{
  assert.deepEqual(calendarWindows('2026-12','2026-12-22'),{
    current:{start:'2026-12-01',end:'2026-12-31',through:'2026-12-22'},
    previous:{start:'2026-11-01',end:'2026-11-30',through:'2026-11-22'},
  })
  assert.deepEqual(calendarWindows('2026-11','2026-12-22').previous,{start:'2026-10-01',end:'2026-10-31',through:'2026-10-31'})
  assert.equal(calendarWindows('2028-03','2028-03-30').previous?.through,'2028-02-29')
  assert.equal(calendarWindows('2026-03','2026-03-30').previous?.through,'2026-02-28')
  assert.equal(calendarWindows('1900-01',deviceDay).previous,undefined)
  assert.equal(calendarWindows('2027-01',deviceDay).current.through,undefined)
  assert.equal(calendarWindows('2027-01',deviceDay).previous,undefined)
})

test('individual cycle choice, staggered portfolio close and previous window use confirmed dates, not schedule or missing dates',()=>{
  const cycles=[
    {id:'a-nov-1',card:'a',start:'2026-10-10',close:'2026-11-08',due:'2026-11-20'},
    {id:'a-nov-2',card:'a',start:'2026-11-09',close:'2026-11-27',due:'2026-12-14'},
    {id:'b-nov',card:'b',start:'2026-11-04',close:'2026-11-24',due:'2026-12-11'},
    {id:'b-oct',card:'b',start:'2026-10-01',close:'2026-10-27',due:'2026-11-14'},
  ] satisfies CycleChoice[]
  const all=selectAnalyticsWindows({...baseRequest,mode:'billing'},['a','b','c'],cycles)
  assert.deepEqual(all.current.map(w=>w.cycle?.id),['a-nov-2','b-nov'])
  assert.deepEqual(all.previous.map(w=>w.cycle?.id),['a-nov-1'])
  assert.equal(all.pairs[1].previous,undefined,'missing days cannot become an adjacent cycle')
  assert.equal(all.pairs[2].current,undefined)
  const a=selectAnalyticsWindows({...baseRequest,mode:'billing',card:'a',bill:'a-nov-1'},['a'],cycles)
  assert.equal(a.current[0].cycle?.id,'a-nov-1')
})

test('actual paise are assigned once across mixed funding, friends, original-merchant refund labels and bank reimbursements',async()=>{
  const b=await cardBook();await b.account('alt','card');await b.account('mira','person')
  await b.run({type:'save',day:'2026-10-04',record:{type:'project',id:'trip',name:'Fictional trip',kind:'trip',start:'2026-10-04',color:'#626262',people:['mira'],status:'open'}})
  const purchase=await b.run(spend(9000,{day:'2026-11-08',merchant:'Café Cedar',tags:['TEA'],project:'trip',
    funding:[{account:'card',amount:3001},{account:'alt',amount:2001},{account:'bank',amount:3998}],shares:[{person:'mira',amount:6300}]}))
  const one=await b.run(spend(1200,{day:'2026-11-09',category:'travel',merchant:'Fictional merchant',tags:['Rail'],shares:[{person:'mira',amount:400}]}))
  await b.run({type:'refund',day:'2026-11-10',account:'card',amount:501,purchase,allocation:{own:201,shares:[{person:'mira',amount:300}]}})
  await b.run(pay(601,'2026-11-18',{funding:[{account:'bank',amount:500},{account:'mira',amount:101}],purchase}))
  await b.run({type:'settle-in',day:'2026-11-21',account:'bank',person:'mira',amount:703,purchase})
  await b.run({type:'settle-in',day:'2026-11-21',account:'bank',person:'mira',amount:43,purchase:one})
  const all=await analyse(b),r=summary(all),only=summary(await analyse(b,{card:'card'})),alt=summary(await analyse(b,{card:'alt'}))
  assert.equal(r.totals.purchases,6202)
  assert.equal(r.totals.ownSpend,2099)
  assert.equal(r.totals.ownPurchases,2300)
  assert.equal(r.totals.ownRefunds,201)
  assert.equal(r.totals.financeSpend,0)
  assert.equal(r.totals.ownSpend,r.totals.ownPurchases-r.totals.ownRefunds+r.totals.financeSpend)
  assert.equal(r.totals.ownSpend,only.totals.ownSpend+alt.totals.ownSpend)
  assert.equal(r.totals.friendShares,3902)
  assert.equal(r.totals.friendRefunds,300)
  assert.equal(r.totals.payments,601)
  assert.equal(r.totals.friendPayments,101)
  assert.equal(r.totals.reimbursements,43)
  assert.equal(r.totals.mixedReimbursements,703)
  assert.equal(only.totals.mixedReimbursements,0)
  assert.equal(alt.totals.mixedReimbursements,0)
  const group=summary(all,{merchant:'CAFÉ CEDAR',person:'mira',tag:'tea',category:'food',project:'trip'})
  assert.equal(group.totals.ownSpend,1299)
  assert.equal(group.totals.refunds,501)
  assert.equal(group.totals.friendPayments,101)
  assert.equal(group.totals.mixedReimbursements,703)
  assert.deepEqual(group.groups.category,[{id:'food',amount:1299}])
  assert.deepEqual(group.groups.merchant,[{id:'café cedar',amount:1299}])
  assert.deepEqual(group.groups.project,[{id:'trip',amount:1299}])
  await b.restorable()
})

test('month-to-date cuts off later actuals while current settlement never rewrites the printed bill',async()=>{
  const b=await cardBook()
  await b.run(spend(8000,{day:'2026-11-04'}))
  await b.run(spend(9000,{day:'2026-11-27'}))
  await b.run(bill('nov','card','2026-11-01','2026-11-30',17000))
  await b.run(pay(3000,'2026-12-08',{statement:'nov'}))
  await b.run(spend(1200,{day:'2026-12-22'}))
  await b.run({type:'cashback',day:'2026-12-15',account:'card',amount:200,statementCredit:{id:'nov',amount:150}})
  await b.run(spend(10000,{day:'2026-12-23'}))
  const r=await analyse(b,{month:'2026-12'})
  const these=summary(r).totals,prior=summarizeCardActivity(r.previous,{},7).totals
  assert.equal(these.ownSpend,1200)
  assert.equal(prior.ownSpend,8000,'same elapsed calendar days')
  assert.equal(these.payments,3000)
  assert.equal(these.cashback,200)
  const known=r.positions[0]
  assert.equal(known.signed,-15000)
  assert.deepEqual([known.latest?.total,known.latest?.paid,known.latest?.credits,known.latest?.remaining],[17000,3000,150,13850])
  assert.deepEqual(known.unbilled,{start:'2026-12-01',charges:1200,credits:50,net:1150})
  const billed=await analyse(b,{mode:'billing'})
  assert.equal(summary(billed).totals.ownSpend,17000)
  assert.equal(summary(billed).totals.payments,0)
  assert.equal(summary(billed).totals.cashback,0)
  assert.equal(billed.positions[0].selected?.remaining,13850)
})

test('closing-day ordering, adjacent carried charges and cycle gaps do not duplicate an issuer movement',async()=>{
  const b=await cardBook()
  await b.run(spend(10000,{day:'2026-10-05'}))
  await b.run(bill('oct','card','2026-10-01','2026-10-30',10000))
  const moved=await b.run(spend(2501,{day:'2026-10-29',nextCycle:['card']}))
  const before=await b.run(pay(123,'2026-10-30',{beforeClose:true}))
  const after=await b.run(pay(135,'2026-10-30',{statement:'oct'}))
  await b.run(spend(8000,{day:'2026-11-09'}))
  await b.run(bill('nov','card','2026-10-31','2026-11-29',20243))
  const purchase=await b.run(spend(799,{day:'2026-11-13'}))
  await b.run(emi('moved-emi',purchase,799,1,'2026-11-13'))
  await b.run({type:'emi-convert',plan:'moved-emi',day:'2026-11-13'})
  const next=await b.run({type:'emi-bill',plan:'moved-emi',installment:'moved-emi:0',day:'2026-11-28',actual:posting('2026-11-28',799)})
  await b.run({type:'bill-link',day:deviceDay,entry:next,nextCycle:['card']})
  await b.run(bill('dec','card','2026-12-04','2026-12-19',21042))
  await b.run({type:'bill-link',day:deviceDay,entry:next,statement:'dec'})
  const nov=await analyse(b,{mode:'billing'}),dec=await analyse(b,{mode:'billing',month:'2026-12'})
  const octIDs=nov.previous.movement.map(e=>e.id),novIDs=nov.current.movement.map(e=>e.id)
  assert.ok(octIDs.includes(before))
  assert.ok(!octIDs.includes(moved)&&!octIDs.includes(after))
  assert.ok(novIDs.includes(moved)&&novIDs.includes(after)&&!novIDs.includes(before))
  assert.equal(summary(nov).trend.get(-1),2501,'carried charges never acquire an invented in-cycle activity date')
  assert.ok(!novIDs.includes(next))
  assert.ok(dec.current.movement.some(e=>e.id===next),'only an explicit bill link supports carrying across a gap')
  assert.equal(dec.scopes.previous.length,0)
  const cal=await analyse(b,{month:'2026-10'})
  assert.ok(cal.current.movement.some(e=>e.id===moved&&e.day==='2026-10-29'))
  assert.ok(cal.current.movement.some(e=>e.id===after&&e.day==='2026-10-30'))
})

test('checkout rewards on another tender or zero funding, statement points, and actual cashback stay distinct',async()=>{
  const b=await cardBook()
  const program:RewardProgram={type:'reward-program',id:'reward-program:card',card:'card',name:'Synthetic rewards',checkout:{points:1,value:100},statement:{points:1,value:100,minimumPoints:30}}
  await b.run({type:'reward-program',day:'2026-10-01',program})
  await b.run({type:'reward',day:'2026-10-01',card:'card',points:100,kind:'earn'})
  const onBank=await b.run(spend(500,{day:'2026-11-02',checkout:3500,redemption:{card:'card',points:30},funding:[{account:'bank',amount:500}]}))
  const full=await b.run(spend(0,{day:'2026-11-03',checkout:1000,redemption:{card:'card',points:10},funding:[]}))
  await b.run({type:'reversal',day:'2026-11-04',entry:full})
  const own=await b.run(spend(8000,{day:'2026-11-05'}))
  await b.run({type:'cashback-expectation',day:'2026-11-05',purchase:own,rateBps:500,amount:400})
  await b.run({type:'cashback',day:'2026-11-09',account:'card',amount:201})
  await b.run({type:'reward-credit',day:'2026-11-10',card:'card',points:30,amount:3000})
  const a=await analyse(b),t=summary(a).totals
  assert.equal(t.ownSpend,8000)
  assert.equal(t.checkoutValue,3000);assert.equal(t.checkoutPoints,30)
  assert.equal(t.statementReward,3000);assert.equal(t.statementPoints,30)
  assert.equal(t.cashback,201)
  assert.equal(t.payments,0)
  assert.equal(a.current.movement.filter(e=>!e.posting&&e.kind==='checkout-redemption').length,3,'including the point return after the purchase date')
  assert.ok(!a.current.movement.some(e=>e.id===onBank&&e.posting))
  assert.equal(summary(a,{reconciledOnly:true}).counts.records,0)
  await b.restorable()
})

test('staged totals, effective matches, reconciled rounding, and stale or detached bill facts have different provenance',async()=>{
  const b=await cardBook(),e=await b.run(spend(18025,{day:'2026-11-05'}))
  const s=imported([line(1,18025),line(2,1234,'purchase','2026-11-06')],19246,false)
  await stage(b,s)
  const rev=await b.adapter.revision(),staged=await analyse(b)
  assert.equal(staged.revision,rev);assert.equal(staged.sources[0].status,'staged');assert.equal(staged.sources[0].undated,true)
  assert.equal(staged.sources[0].figures.printed.totalDue,19246);assert.equal(staged.sources[0].period.close,undefined)
  assert.equal(summary(staged).totals.ownSpend,18025)
  assert.equal(await b.adapter.revision(),rev)
  assert.equal((await analyse(b,{mode:'billing'})).scopes.current.length,0,'generation date cannot create a cycle')
  await review(b,s,{type:'cycle',cycle:period});await link(b,s,1,e)
  const partial=await analyse(b)
  assert.equal(partial.sources[0].status,'needs-attention')
  assert.ok(partial.sources[0].flags.includes('unresolved-rows'))
  assert.equal(summary(partial).counts.matched,1)
  assert.equal(summary(partial,{reconciledOnly:true}).counts.postings,0)
  await review(b,s,{type:'post',rows:[{row:'row:2'}],posting:{kind:'purchase',day:'2026-11-06',time:'12:24',label:'Fictional second purchase',category:'other'}})
  await review(b,s,{type:'record-bill',rounding:-13})
  const settled=await analyse(b)
  assert.equal(settled.sources[0].status,'reconciled')
  assert.equal(settled.sources[0].figures.charges,19259)
  assert.equal(settled.sources[0].bill?.roundingApplied,-13)
  assert.equal(settled.sources[0].matched.movements,2)
  assert.equal(summary(settled,{reconciledOnly:true}).totals.ownSpend,19259,'issuer rounding is not purchase spend')
  assert.equal(summary(settled,{reconciledOnly:true}).totals.rounding,-13)
  assert.equal(summary(settled,{reconciledOnly:true}).counts.postings,3)
  const id=settled.sources[0].bill!.id
  await b.run({type:'statement-withdraw',day:deviceDay,statement:id})
  const changed=await analyse(b)
  assert.equal(changed.sources[0].status,'needs-attention')
  assert.equal(changed.sources[0].bill?.status,'withdrawn')
  assert.equal(changed.sources[0].bill?.remaining,undefined)
  assert.equal(changed.positions[0].latest,undefined)
  assert.equal(summary(changed,{reconciledOnly:true}).counts.postings,0)
  assert.equal(summary(changed).totals.ownSpend,19259)
  await b.restorable()
})

test('one actual EMI movement can cover several source rows; plan principal and schedules never post twice',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(10000,{day:'2026-10-05',merchant:'Fictional appliances'}))
  await b.run(emi('emi',purchase,10000,2,'2026-10-05'))
  await b.run({type:'emi-convert',plan:'emi',day:'2026-10-05'})
  const actual=posting('2026-11-05',5000,{interest:200,interestGst:36,fee:100,feeGst:18})
  const move=await b.run({type:'emi-bill',plan:'emi',installment:'emi:0',day:actual.day,actual})
  const s=imported([
    {...line(1,5000,'emi'),description:'EMI PRIN NBR 55001 1/2'},
    {...line(2,200,'fees'),description:'EML INT NBR 55001 1/2'},
    {...line(3,36,'fees'),description:'IGST ON EMI INTEREST NBR 55001 1/2'},
    {...line(4,100,'fees'),description:'EMI PROCESSING FEE NBR 55001 1/2'},
    {...line(5,18,'fees'),description:'IGST ON EMI PROCESSING FEE NBR 55001 1/2'},
  ],5354)
  await stage(b,s);await review(b,s,{type:'cycle',cycle:period})
  await review(b,s,{type:'link',rows:[{row:'row:1',component:'principal'},{row:'row:2',component:'interest'},{row:'row:3',component:'interestGst'},{row:'row:4',component:'fee'},{row:'row:5',component:'feeGst'}],entry:move,as:'emi'})
  await review(b,s,{type:'record-bill'})
  const result=await analyse(b,{mode:'billing'}),actuals=summary(result,{reconciledOnly:true})
  assert.deepEqual(result.sources[0].matched,{rows:5,movements:1,charges:5354,credits:0})
  assert.equal(actuals.counts.reconciled,1)
  assert.deepEqual([actuals.totals.ownSpend,actuals.totals.emiPrincipal,actuals.totals.emiActual,actuals.totals.emiInterest,actuals.totals.emiInterestGst,actuals.totals.emiFee,actuals.totals.emiFeeGst],[354,5000,5354,200,36,100,18])
  assert.equal(actuals.totals.purchases,0)
  assert.equal(actuals.planned.count,0)
  assert.equal(result.positions[0].emiPrincipal,5000)
  const dec=summary(await analyse(b,{month:'2026-12'}))
  assert.equal(dec.totals.emiActual,0);assert.equal(dec.totals.ownSpend,0)
  assert.equal(dec.planned.count,1);assert.equal(dec.planned.total,5000)
  await b.restorable()
})

test('cancelled same-date purchases are absent, later real reversals retain their own month and label',async()=>{
  const b=await cardBook()
  const x=await b.run(spend(3400,{day:'2026-10-15',merchant:'Fictional theatre',tags:['Evening']}))
  await b.run({type:'reversal',day:'2026-11-04',entry:x})
  const y=await b.run(spend(2200,{day:'2026-11-06'}))
  await b.run({type:'delete',day:'2026-11-22',entry:y})
  const r=await analyse(b)
  assert.equal(summary(r).counts.postings,1)
  assert.equal(summary(r).totals.ownSpend,-3400)
  assert.equal(summary(r).totals.purchaseReversals,3400)
  assert.equal(summary(r,{merchant:'fictional theatre',tag:'evening'}).totals.ownSpend,-3400)
  assert.equal(summarizeCardActivity(r.previous,{},7).totals.ownSpend,3400,'a later reversal does not rewrite prior month')
})

test('unitemised EMI costs remain observable without guessing an interest/GST/fee split',()=>{
  const e:Entry={id:'bill',day:'2026-11-11',kind:'emi-bill',label:'Fictional old charge',amount:6320,own:0,spend:320,income:0,cashIn:0,cashOut:0,cashback:0,refund:0,
    legs:[{account:'card',delta:-6320},{account:'emi:sample',delta:6000},{account:'@spend',delta:320}]}
  const f=projectCardLeg(e,'card','ledger')
  assert.equal(f?.impact.emiActual,6320)
  assert.equal(f?.impact.ownSpend,320)
  assert.equal(f?.impact.emiUnitemised,6320)
  assert.equal(f?.impact.emiInterest,undefined)
  assert.equal(f?.impact.emiPrincipal,undefined)
})

test('missing snapshots, archived cards and high-paise presentation do not imply zero liabilities or lose a cent',async()=>{
  const b=await cardBook();await b.account('archive','card')
  await b.run(spend(1001,{funding:[{account:'archive',amount:1001}],day:'2026-11-03'}))
  await b.run(pay(1001,'2026-12-02',{card:'archive'}))
  const a=await b.ledger.document<Account>('archive')
  await b.run({type:'account',day:deviceDay,account:{...a,archived:true},opening:0})
  const s=imported([line(1,9000,'purchase')],9000,true,'card',23)
  const incomplete:StatementImport={...s,data:{...s.data,printed:{},issues:[{code:'unsupported-section',page:1}]}}
  await stage(b,incomplete)
  const data=await analyse(b)
  assert.equal(summary(data).totals.ownSpend,1001)
  assert.equal(data.cards.find(c=>c.id==='archive')?.archived,true)
  assert.equal(data.positions.find(c=>c.card==='archive')?.signed,0)
  assert.equal(data.positions.find(c=>c.card==='archive')?.unbilled,undefined)
  assert.equal(data.sources[0].figures.printed.totalDue,undefined)
  assert.equal(data.sources[0].status,'staged')
  assert.ok(data.sources[0].flags.includes('source-gaps'))
  assert.equal(analyticsMoney(Number.MAX_SAFE_INTEGER),'₹9,00,71,99,25,47,409.91')
  assert.equal(analyticsMoney(-1),'−₹0.01')
  assert.throws(()=>analyticsMoney(Number.MAX_SAFE_INTEGER+1),/out of range/)
})

test('a realistically populated book reads indexed movements only for the two selected months',async()=>{
  const b=await cardBook()
  for(let month=1;month<=12;month++)for(let i=1;i<=14;i++){
    // 504 real journal postings across categories and accounts, less than a
    // typical 2/day household year. This test has no timing gate.
    const day='2026-'+String(month).padStart(2,'0')+'-'+String(i).padStart(2,'0')
    await b.run(spend(100,{day}));await b.run(spend(300,{day,funding:[{account:'bank',amount:300}]}))
    await b.run({type:'income',day,account:'bank',amount:400})
  }
  class MeasuredLedger extends Ledger {
    ranges:string[][]=[]
    override movements(id:string,from:string,to:string){this.ranges.push([id,from,to]);return super.movements(id,from,to)}
  }
  const l=new MeasuredLedger(b.adapter)
  const r=await readCardAnalytics(l,{...baseRequest,card:'card'})
  assert.deepEqual(l.ranges,[['card','2026-10-01','2026-11-30']])
  assert.equal(r.current.movement.length,14)
  assert.equal(r.previous.movement.length,14)
  assert.equal(summary(r).totals.purchases,1400)
})

test('analytics never treats tranche estimates, unconverted plans or stale quotes as actual card debits',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(9000,{day:'2026-10-05'}))
  await b.run(emi('plan',purchase,9000,3,'2026-10-05'))
  const r=summary(await analyse(b)),plan=await b.ledger.document<Plan>('plan')
  assert.equal(r.counts.postings,0);assert.equal(r.totals.emiActual,0)
  assert.equal(r.planned.total,3000);assert.equal(r.planned.pendingConversion,1)
  assert.equal(plan?.emiAccount,undefined)
})

test('posted no-cost EMI offsets and cash-account clawbacks are not direct cashback, statement redemptions or forecast',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(12000,{day:'2026-10-05'}))
  const command=emi('cash-plan',purchase,12000,3,'2026-10-05')
  await b.run({...command,plan:{...command.plan,noCost:true,subsidy:990,cardTerms:{...command.plan.cardTerms,offer:'cashback',offset:990}}})
  await b.run({type:'emi-convert',plan:'cash-plan',day:'2026-10-05'})
  await b.run({type:'emi-offset',plan:'cash-plan',account:'bank',amount:990,clawback:false,day:'2026-11-09'})
  await b.run({type:'emi-offset',plan:'cash-plan',account:'bank',amount:200,clawback:true,day:'2026-11-11'})
  await b.run({type:'emi-offset',plan:'cash-plan',account:'card',amount:350,clawback:false,day:'2026-11-16'})
  await b.run(bill('nov','card','2026-11-01','2026-11-30',0))
  const calendar=summary(await analyse(b,{card:'card'})).totals
  assert.equal(calendar.bankEmiOffset,790)
  assert.equal(calendar.emiOffset,350)
  assert.equal(calendar.cashback,0)
  assert.equal(calendar.statementReward,0)
  assert.equal(calendar.ownSpend,0)
  const issuer=summary(await analyse(b,{card:'card',mode:'billing'})).totals
  assert.equal(issuer.bankEmiOffset,0,'bank offset cannot be assigned to an issuer bill')
  assert.equal(issuer.emiOffset,350)
})

test('a concurrent write cannot publish mixed balances and movement revisions',async()=>{
  const b=await cardBook()
  await b.run(spend(199,{day:'2026-11-02'}))
  class RacingLedger extends Ledger {
    raced=false
    override async movements(id:string,from:string,to:string){
      if(!this.raced){this.raced=true;await b.run(spend(301,{day:'2026-11-03'}))}
      return super.movements(id,from,to)
    }
  }
  const l=new RacingLedger(b.adapter),r=await readCardAnalytics(l,{...baseRequest,card:'card'})
  assert.equal(r.revision,await b.adapter.revision())
  assert.equal(r.positions[0].signed,-500);assert.equal(summary(r).totals.ownSpend,500)
})

test('a Scapia subtotal mismatch cannot silently become issuer rounding or fully reconciled spend',async()=>{
  const b=await cardBook(),e=await b.run(spend(1000,{day:'2026-11-05'}))
  const seed=imported([line(1,1000)],1001,true,'card',31)
  const s:StatementImport={...seed,data:{...seed.data,issuer:'scapia',printed:{
    totalDebits:1001,totalCredits:0,previousBalance:0,totalDue:1001,minimumDue:100,cashWithdrawal:0,feesAndInterest:0,
  }}}
  await stage(b,s);await review(b,s,{type:'cycle',cycle:period});await link(b,s,1,e)
  const r=await analyse(b)
  assert.equal(r.sources[0].status,'needs-attention')
  assert.ok(r.sources[0].flags.includes('source-difference'))
  assert.equal(r.sources[0].figures.roundingCandidate,undefined)
  assert.equal(r.sources[0].figures.printed.totalDebits,1001)
  assert.equal(summary(r).totals.ownSpend,1000)
  assert.equal(summary(r,{reconciledOnly:true}).counts.records,0)
})

test('a Slice combined credit without a confirmed type remains source evidence; it is not automatically split into payments or refunds',async()=>{
  const b=await cardBook(),seed=imported([line(1,1000),line(2,200,'other-credit')],800,true,'card',32)
  const s:StatementImport={...seed,data:{...seed.data,issuer:'slice',rows:[
    {...seed.data.rows[0],bucket:'spends'},{...seed.data.rows[1],bucket:'combinedCredits'},
  ],printed:{spends:1000,combinedCredits:200,cashback:0,emi:0,interest:0,surcharge:0,totalDue:800}}}
  await stage(b,s)
  const r=await analyse(b),f=r.sources[0]
  assert.equal(f.status,'staged')
  assert.ok(f.flags.includes('source-unverified'),'issuer arithmetic cannot replace the missing printed minimum')
  assert.equal(f.figures.printed.combinedCredits,200)
  assert.equal(f.figures.printed.minimumDue,undefined)
  assert.equal(summary(r).totals.payments,0)
  assert.equal(summary(r).totals.refunds,0)
  assert.equal(summary(r).counts.postings,0)
})

test('relocating a rounding posting away and back does not turn old corrections into proof-backed issuer movements',async()=>{
  const b=await cardBook(),entry=await b.run(spend(10000,{day:'2026-11-05'}))
  const s=imported([line(1,10000)],9987,true,'card',33)
  await stage(b,s);await review(b,s,{type:'cycle',cycle:period});await link(b,s,1,entry)
  await review(b,s,{type:'record-bill',rounding:-13})
  const id=(await analyse(b)).sources[0].bill!.id
  const move=(close:string,total=9987)=>b.run({type:'statement',day:deviceDay,
    statement:{...period,close,id,card:'card',name:'Edited fictional bill',total,minimum:100,rounding:true}})
  await move('2026-11-29')
  const moved=await analyse(b)
  assert.equal(moved.sources[0].bill?.status,'changed')
  assert.equal(summary(moved).totals.rounding,0)
  assert.equal(summary(moved).counts.postings,1,'the same-date adjustment and its undo net out')
  await move('2026-11-30')
  // Subsequent differences on the same closing day can add real journal
  // adjustment rows without creating additional issuer movement.
  await move('2026-11-30',9980)
  await move('2026-11-30',9987)
  const r=await analyse(b,{mode:'billing'}),t=summary(r,{reconciledOnly:true})
  assert.equal(r.sources[0].status,'reconciled')
  assert.equal(r.sources[0].bill?.roundingApplied,-13)
  assert.equal(r.sources[0].matched.movements,1)
  assert.equal(t.counts.reconciled,2,'one purchase plus one effective rounding adjustment')
  assert.equal(t.totals.rounding,-13)
  assert.equal(t.totals.debits,10000)
  assert.equal(t.totals.credits,13)
  assert.equal(t.totals.ownSpend,10000)
  await b.restorable()
})
