import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Book, cardBook, emi, posting, spend } from '../support/book'
import type { Budget } from '../../src/domain/core/model'
import { budgetLeft } from '../../src/domain/planning/budgets'

const unbilled=async(b:Book)=>(await b.plan('p')).emiAccount!
async function converted(){
  const b=await cardBook();await b.account('loan','loan',-50_000_00);await b.account('ann','person')
  await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run(emi('p','phone',6000_00,2));await b.run({type:'emi-convert',day:'2026-11-06',plan:'p'})
  return b
}
test('an unbilled EMI account cannot fund, receive or be adjusted, so the backup always restores',async()=>{
  const b=await converted(),account=await unbilled(b),refused=/cannot be used|unbilled|issuer/i
  for(const command of [
    {type:'purchase',funding:[{account,amount:100_00}],category:'food',shares:[]},
    {type:'transfer',from:'bank',to:account,amount:100_00},{type:'transfer',from:account,to:'bank',amount:100_00},
    {type:'income',account,amount:100_00},{type:'adjustment',account,target:0,reason:'Test'},
    {type:'refund',account,purchase:'phone',amount:100_00},{type:'lend',person:'ann',account,amount:100_00},
    {type:'loan-draw',loan:'loan',account,amount:100_00},{type:'loan-draw',loan:account,account:'bank',amount:100_00},
  ])await assert.rejects(b.run(command),refused,JSON.stringify(command))
  assert.equal(await b.balance(account),-6000_00)
  await b.run({type:'emi-bill',day:'2026-12-05',plan:'p',installment:'p:0',actual:posting('2026-12-05',3000_00)});await b.restorable()
})
test('a corrected, reversed or deleted purchase cannot become an EMI',async()=>{
  for(const undo of [{type:'reversal',entry:'phone'},{type:'delete',entry:'phone'},{type:'correct',entry:'phone',reason:'User corrected posting'}]){
    const b=await cardBook();await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run({day:'2026-11-05',...undo})
    await assert.rejects(b.run(emi('p','phone',6000_00,2)),/corrected|reversed|deleted/i,undo.type);await b.restorable()
  }
})
test('a card EMI quote can gain or lose instalments, or be cancelled, before it is converted',async()=>{
  const b=await cardBook();await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run(emi('p','phone',6000_00,2))
  const three=emi('p','phone',6000_00,3).plan
  await b.run({type:'requote',day:'2026-11-05',plan:'p',certainty:'exact',installments:three.installments});assert.equal((await b.plan('p')).installments.length,3);await b.restorable()
  await b.run({type:'plan-cancel',day:'2026-11-06',plan:'p'});assert.equal((await b.plan('p')).cancelled,'2026-11-06');assert.equal(await b.balance('card'),-6000_00)
  await assert.rejects(b.run({type:'emi-convert',day:'2026-11-06',plan:'p'}),/not eligible/);await b.restorable()
  // The purchase is free again: a new quote, or an undo, may follow.
  await b.run(emi('q','phone',6000_00,2));await b.run({type:'plan-cancel',day:'2026-11-06',plan:'q'});await b.run({type:'delete',day:'2026-11-06',entry:'phone'});await b.restorable()
})
test('a converted EMI cannot be cancelled as a quote, and no instalment is dated before the conversion',async()=>{
  const b=await cardBook();await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run(emi('p','phone',6000_00,2));await b.run({type:'emi-convert',day:'2026-12-08',plan:'p'})
  await assert.rejects(b.run({type:'plan-cancel',day:'2026-12-08',plan:'p'}),/real postings/)
  await assert.rejects(b.run({type:'emi-bill',day:'2026-12-05',plan:'p',installment:'p:0',actual:posting('2026-12-05',3000_00)}),/before/)
  await b.run({type:'emi-bill',day:'2026-12-10',plan:'p',installment:'p:0',actual:posting('2026-12-10',3000_00)});await b.restorable()
})
test('a budget can be moved to another category or removed',async()=>{
  const b=await cardBook(),budgets=async()=>(await b.ledger.list<Budget>('budget')).map(x=>[x.category,x.amount])
  const save=(category:string,amount:number,replaces?:string)=>({type:'save',record:{type:'budget',id:'2026-12:'+category,month:'2026-12',category,amount},...(replaces?{replaces}:{})})
  await b.run(save('food',5000_00));await b.run(save('travel',2000_00));await b.run(save('home',5000_00,'2026-12:food'));assert.deepEqual((await budgets()).sort(),[['home',5000_00],['travel',2000_00]])
  await b.run({type:'remove-budget',budget:'2026-12:travel'});assert.deepEqual(await budgets(),[['home',5000_00]])
  await assert.rejects(b.run({type:'remove-budget',budget:'2026-12:travel'}),/no longer/);await b.run({type:'remove-budget',budget:'2026-12:home'})
  await b.run(save('food',10_00));assert.deepEqual(await budgets(),[['food',10_00]]);await b.restorable()
})
test('what is left of a budget goes below zero once the spending is over it',()=>{
  const roll={spend:9275_50,categories:{food:3000_00,travel:-200_00}},left=(category:string,amount:number)=>budgetLeft({category,amount},roll)
  assert.equal(left('food',8500_00),5500_00)
  assert.equal(left('food',3000_00),0)
  assert.equal(left('food',2999_99),-1)
  assert.equal(left('all',8500_00),-775_50)
  // Refunds larger than the spending leave more than the budget itself.
  assert.equal(left('travel',1000_00),1200_00)
  assert.equal(left('home',1000_00),1000_00)
  assert.equal(budgetLeft({category:'food',amount:1000_00},undefined),1000_00)
})
