import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ledger,MemoryAdapter } from '../../src/data/core/repository'
import { monthReports,queryEvents } from '../../src/data/core/queries'
import { reportTotals } from '../../src/data/reports/report-scope'
import type { ReportMeasure } from '../../src/data/reports/report-scope'
import type { Command } from '../../src/domain/core/model'
import { cardBook, emi, spend } from '../support/book'

const day='2026-06-01'
const meta=(id:string)=>({id,label:id,day})
async function fixture(){
  const l=new Ledger(new MemoryAdapter())
  for(const [id,kind] of [['a','bank'],['b','bank'],['card','card'],['friend','person']] as const)await l.command({...meta('open-'+id),type:'account',account:{type:'account',id,name:id,kind,balance:0,...(kind==='card'?{limit:100000,cycleDay:10,dueDay:25}:{})},opening:kind==='bank'?100000:0})
  const run=(c:Command)=>l.command(c)
  await run({...meta('income'),type:'income',account:'a',amount:2000})
  await run({...meta('mixed'),type:'purchase',funding:[{account:'a',amount:301},{account:'b',amount:199},{account:'card',amount:500}],category:'food',shares:[{person:'friend',amount:301}],merchant:'Fresh Foods'})
  await run({...meta('refund'),type:'refund',account:'b',amount:101,purchase:'mixed',allocation:{own:70,shares:[{person:'friend',amount:31}]}})
  await run({...meta('reimbursement'),type:'settle-in',person:'friend',account:'a',amount:270,purchase:'mixed'})
  await run({...meta('lend'),type:'lend',person:'friend',account:'a',amount:123})
  await run({...meta('return-lend'),type:'settle-in',person:'friend',account:'a',amount:123})
  await run({...meta('repay-card'),type:'card-payment',card:'card',funding:[{account:'a',amount:400}]})
  await run({...meta('internal-transfer'),type:'transfer',from:'a',to:'b',amount:50})
  return l
}
test('report measures and mixed funding conserve exact personal paise; reimbursement not income or second discount',async()=>{
  const l=await fixture()
  const report=async(accounts?:string[]) => (await monthReports(l,{report:true,from:day,through:day,accounts}))[0]
  const all=await report(),a=await report(['a']),b=await report(['b']),card=await report(['card']),ab=await report(['b','a','a'])
  assert.equal(all.income,2000)
  assert.equal(all.spend,629)
  assert.equal(all.reimbursements,270)
  assert.equal(all.net,1371)
  assert.equal(a.spend+b.spend+card.spend,629)
  assert.equal(a.spend+b.spend,ab.spend)
  assert.equal(card.spend,350)
  assert.equal(a.reimbursements,270)
  assert.equal(ab.reimbursements,270)
  assert.equal(ab.cashIn-ab.cashOut,a.cashIn-a.cashOut+b.cashIn-b.cashOut)
  assert.equal(ab.entries,10)
})
test('cash flow and loan contributions are the same whichever measures are chosen',async()=>{
 const l=await fixture()
 await l.command({...meta('open-loan'),type:'account',account:{type:'account',id:'loan',name:'loan',kind:'loan',balance:0},opening:-5000})
 const row={id:'loan-1',due:'2026-07-01',principal:5000,interest:0,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}
 await l.command({...meta('loan-plan'),type:'plan',plan:{type:'plan',id:'loan-plan',name:'Loan',debt:'loan',certainty:'exact',noCost:false,subsidy:0,installments:[row]}})
 await l.command({...meta('share'),type:'loan-contribution',plan:'loan-plan',account:'a',amount:700})
 const money=async(measures?:ReportMeasure[],accounts?:string[])=>{
  const t=reportTotals(await monthReports(l,{report:true,from:day,through:day,measures,accounts}))
  return [t.cashIn,t.cashOut,t.cashFlow,t.loanContributions]
 }
 const choices:ReportMeasure[][]=[['income','reimbursements'],['income'],['spend'],['reimbursements'],[]]
 for(const accounts of [undefined,['a'],['card']]){
  const whole=await money(undefined,accounts)
  if(!accounts)assert.deepEqual(whole,[2000+101+270+123+700,500+123+400,2000+101+270+123+700-500-123-400,700])
  for(const measures of choices)assert.deepEqual(await money(measures,accounts),whole,measures.join())
 }
})
test('refunds, cashback and rewards go with personal spending, whatever else is left out',async()=>{
 const b=await cardBook()
 await b.account('friend','person')
 await b.run({type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Points',checkout:{points:1,value:100},statement:{points:1,value:100,minimumPoints:1}}})
 await b.run({type:'reward',card:'card',points:100,kind:'earn'})
 await b.run({...spend(500_00),id:'buy',shares:[{person:'friend',amount:200_00}]})
 const kinds:[Record<string,unknown>,Partial<ReturnType<typeof reportTotals>>][]=[
  [{type:'refund',account:'card',amount:50_00,purchase:'buy',allocation:{own:0,shares:[{person:'friend',amount:50_00}]}},{refund:50_00}],
  [{type:'cashback',account:'card',amount:25_00},{cashback:25_00}],
  [{type:'reward-credit',card:'card',points:10,amount:10_00},{rewardCredits:10_00}],
  [{...spend(0),funding:[],checkout:7_00,redemption:{card:'card',points:7}},{rewardSavings:7_00}],
 ]
 const totals=async(measures?:ReportMeasure[])=>reportTotals(await monthReports(b.ledger,{report:true,from:'2026-12-01',through:'2026-12-31',measures}))
 const extras=({refund,cashback,rewardCredits,rewardSavings}:ReturnType<typeof reportTotals>)=>({refund,cashback,rewardCredits,rewardSavings})
 let expected=extras(await totals())
 assert.deepEqual(expected,{refund:0,cashback:0,rewardCredits:0,rewardSavings:0})
 const offer=emi('offer','buy',500_00,5,'2026-12-01')
 Object.assign(offer.plan.cardTerms,{offer:'cashback',offset:30_00})
 await b.run(offer)
 kinds.push([{type:'emi-offset',plan:'offer',account:'card',amount:30_00,clawback:false},{cashback:55_00}],[{type:'emi-offset',plan:'offer',account:'card',amount:5_00,clawback:true},{cashback:50_00}])
 for(const [command,change] of kinds){
  await b.run(command);expected={...expected,...change}
  for(const measures of [undefined,['income','spend'],['spend','reimbursements'],['spend']] as (ReportMeasure[]|undefined)[])assert.deepEqual(extras(await totals(measures)),expected,command.type+' '+measures)
  assert.deepEqual(extras(await totals(['income','reimbursements'])),{refund:0,cashback:0,rewardCredits:0,rewardSavings:0})
 }
 const counted=async(measures?:ReportMeasure[])=>(await monthReports(b.ledger,{report:true,from:'2026-12-01',through:'2026-12-31',measures}))[0].entries
 assert.equal(await counted(['spend']),1+kinds.length)
})
test('measure selection and known merchant exact case-folded lookup',async()=>{
 const l=await fixture()
 const only=(await monthReports(l,{report:true,from:day,through:day,measures:['reimbursements']}))[0]
 assert.equal(only.entries,1)
 assert.equal(only.reimbursements,270)
 assert.equal(only.spend,0)
 assert.equal(only.income,0)
 assert.equal(only.net,0)
 const income=(await monthReports(l,{report:true,from:day,through:day,measures:['income']}))[0]
 assert.equal(income.net,2000)
 const merchant=(await monthReports(l,{report:true,merchant:'fresh foods'}))[0]
 assert.equal(merchant.spend,629,'the refund of 70 counts under its purchase’s merchant')
 assert.deepEqual((await queryEvents(l,{merchant:'Fresh Foods',accounts:['a','b']})).items.map(x=>x.id),['refund','mixed'])
})

test('cashpoints discount is not a funding source, mixed funding and full checkout remain exact',async()=>{
 const l=await fixture()
 const run=(c:Command)=>l.command(c)
 await run({...meta('configure-rewards'),type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Cashpoints',checkout:{points:1,value:100}}})
 await run({...meta('points'),type:'reward',card:'card',points:40,kind:'earn'})
 await run({...meta('points-mixed'),type:'purchase',funding:[{account:'a',amount:200},{account:'b',amount:200},{account:'card',amount:100}],checkout:3500,redemption:{card:'card',points:30},category:'food',shares:[],merchant:'Points mixed'})
 await run({...meta('points-full'),type:'purchase',funding:[],checkout:1000,redemption:{card:'card',points:10},category:'food',shares:[],merchant:'Points full'})
 const r=async(merchant:string,accounts?:string[])=>(await monthReports(l,{report:true,merchant,accounts}))[0]
 const mixed=await r('Points mixed'),bank=await r('Points mixed',['a','b']),card=await r('Points mixed',['card'])
 assert.equal(mixed.spend,500);assert.equal(bank.spend,400);assert.equal(card.spend,100)
 assert.equal(mixed.rewardSavings,3000);assert.equal(bank.rewardSavings!+card.rewardSavings!,3000)
 const free=await r('Points full');assert.equal(free.spend,0);assert.equal(free.rewardSavings,1000)
 assert.equal((await r('Points full',['card'])).entries,0)
})
