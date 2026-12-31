import assert from 'node:assert/strict'
import {test} from 'node:test'
import {remainingBill,roundingAccepted} from '../../src/domain/core/math'
import {cardDelta,closingLedger} from '../../src/domain/statements/statements'
import { balanceAt } from '../../src/domain/ledger/rollup'
import {bill,cardBook,pay,spend,Book} from '../support/book'
import type {Entry,Rollup,Statement} from '../../src/domain/core/model'

test('same-close rounding edits cap net rounding against the unrounded balance and cancel stale postings',async()=>{
  const b=await cardBook()
  await b.run(spend(100_00))
  await b.run(bill(100_90,{rounding:true}))
  assert.deepEqual([await b.balance('card'),(await b.bill()).roundingDelta,roundingAccepted(await b.bill())],[-100_90,90,true])
  await b.run(bill(101_70,{rounding:true}))
  assert.deepEqual([await b.balance('card'),(await b.bill()).total,(await b.bill()).roundingDelta,roundingAccepted(await b.bill())],[-100_00,101_70,undefined,false])
  assert.equal((await b.bill()).roundingEntry,undefined)
  await b.run(bill(100_00));assert.equal(await b.balance('card'),-100_00)
  // Both extremes are individually valid. A correction can move ₹2 without
  // claiming ₹2 issuer rounding, since the source postings net to just ₹1.
  await b.run(bill(101_00,{rounding:true}))
  await b.run(bill(99_00,{rounding:true}))
  assert.equal(await b.balance('card'),-99_00)
  const current=await b.bill()
  assert.equal(current.roundingDelta,-100);assert.ok(roundingAccepted(current))
  const revision=await b.ledger.entry(current.roundingEntry!)
  assert.equal(revision?.roundingRevision,true);assert.equal(revision?.amount,200)
  await b.restorable()
  await b.run(bill(100_00))
  const rows=(await b.ledger.movements('card','2026-12-10','2026-12-10')).filter(e=>e.kind==='statement-rounding')
  assert.equal(rows.length,5);assert.equal(rows.reduce((n,e)=>n+cardDelta(e,'card'),0),0)
  assert.equal(await b.balance('card'),-100_00);assert.equal((await b.bill()).roundingEntry,undefined)
  await b.restorable()
})

const repayment=async(b:Book)=>{
  await b.run(spend(1000_00));await b.run(bill(1000_00))
  await b.run({type:'plan',day:'2026-12-02',plan:{type:'plan',id:'direct',name:'Direct repayment',debt:'card',certainty:'exact',noCost:false,subsidy:0,
    installments:[{id:'first',due:'2026-12-10',principal:500_00,interest:80_00,fee:20_00,paidPrincipal:0,paidInterest:0,paidFee:0},
      {id:'second',due:'2026-12-12',principal:100_00,interest:10_00,fee:20_00,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
}
test('direct card schedules only credit actual principal, including on close and fee-only after close',async()=>{
  for(const day of ['2026-12-10','2026-12-11']){
    const b=await cardBook();await repayment(b)
    const payment=await b.run({type:'emi-payment',day,plan:'direct',installment:'first',statement:'bill',funding:[{account:'bank',amount:600_00}]})
    assert.equal(await b.balance('card'),-500_00)
    assert.equal((await b.bill()).paid,500_00)
    assert.equal(remainingBill(await b.bill()),500_00)
    assert.equal((await b.ledger.entry(payment))?.spend,100_00)
    assert.equal((await b.ledger.entry(payment))?.statementAllocations?.[0].amount,500_00)
    const fee=await b.run({type:'emi-payment',day:'2026-12-12',plan:'direct',installment:'second',statement:'bill',funding:[{account:'bank',amount:30_00}]})
    assert.equal((await b.ledger.entry(fee))?.statementAllocations,undefined)
    assert.equal(await b.balance('card'),-500_00)
    assert.equal(remainingBill(await b.bill()),500_00)
    assert.equal((await b.month()).cardPayments?.card[day],500_00)
    assert.equal((await b.month()).cardPayments?.card['2026-12-12'],0)
    assert.equal((await b.month()).spend,1130_00);assert.equal(await b.balance('bank'),100_000_00-630_00)
    await b.run(bill(1000_00))
    assert.equal((await b.bill()).ledger,-1000_00);assert.equal(remainingBill(await b.bill()),500_00)
    await b.restorable()
  }
})

test('a fee-only payment on the confirmed closing day never reduces card debt',async()=>{
  const b=await cardBook();await repayment(b)
  await b.run({type:'emi-payment',day:'2026-12-10',plan:'direct',installment:'first',statement:'bill',funding:[{account:'bank',amount:100_00}]})
  assert.equal((await b.bill()).paid,0)
  assert.equal((await b.bill()).sameDayPayment,undefined)
  await b.run(bill(1000_00));assert.equal((await b.bill()).ledger,-1000_00)
  assert.equal(await b.balance('card'),-1000_00);assert.equal((await b.month()).cardPayments?.card['2026-12-10'],0)
  await b.restorable()
})

test('current principal-only EMI rollups validate; obsolete saved gross debt and tampered rollups fail',async()=>{
  const b=await cardBook();await repayment(b)
  const id=await b.run({type:'emi-payment',day:'2026-12-10',plan:'direct',installment:'first',statement:'bill',funding:[{account:'bank',amount:600_00}]})
  await b.run({type:'emi-payment',day:'2026-12-12',plan:'direct',installment:'second',funding:[{account:'bank',amount:30_00}]})
  await b.restorable()
  const correct=await b.bill()
  assert.deepEqual([correct.ledger,correct.paid,correct.sameDayPayment,remainingBill(correct)],[-1000_00,500_00,500_00,500_00])
  assert.equal((await b.month()).cardPayments?.card['2026-12-10'],500_00)
  assert.equal((await b.month()).cardPayments?.card['2026-12-12'],0)
  assert.equal((await b.ledger.entry(id))?.statementAllocations?.[0].amount,500_00)
  const docs=b.adapter.records.get('documents')!,months=b.adapter.records.get('months')!,entries=b.adapter.records.get('entries')!
  const statement=docs.get('bill') as Statement,roll=months.get('2026-12') as Rollup,event=entries.get(id) as Entry
  // A stale live aggregate must not bypass exact comparison of the saved
  // snapshot and cause restore to rewrite that historical ledger afterwards.
  statement.paid=0
  await assert.rejects(b.restorable(),/Statement repayments disagree/)
  statement.paid=correct.paid
  Object.assign(statement,{sameDayPayment:600_00,paid:630_00})
  await assert.rejects(b.restorable(),/Statement repayments disagree/)
  assert.equal(statement.ledger,correct.ledger)
  // Recreate the exact authenticated derived records the earlier implementation
  // wrote from these same immutable bank/card posting legs and command history.
  Object.assign(statement,{sameDayPayment:600_00,paid:630_00,ledger:-1100_00})
  Object.assign(roll.cardPayments!.card,{'2026-12-10':600_00,'2026-12-12':30_00})
  event.statementAllocations![0].amount=600_00
  // Even an internally coherent old gross projection is not the recorded
  // closing snapshot. Reject it rather than silently rewrite the history.
  await assert.rejects(b.restorable(),/Invalid linked bill payment/)
  assert.deepEqual(await b.bill(),correct)
  assert.equal(await b.balance('card'),-500_00)
  Object.assign(statement,correct)
  // Each wrong figure is refused on its own too.
  await assert.rejects(b.restorable(),/Invalid linked bill payment/)
  event.statementAllocations![0].amount=500_00
  await assert.rejects(b.restorable(),/Monthly summary differs/)
  Object.assign(roll.cardPayments!.card,{'2026-12-10':500_01,'2026-12-12':0})
  await assert.rejects(b.restorable(),/Monthly summary differs/)
})

test('an EMI payment is either in the printed bill or paid towards it, and a loan has no closing day',async()=>{
  const b=await cardBook();await repayment(b)
  const emi=(extra:Record<string,unknown>)=>b.run({type:'emi-payment',day:'2026-12-10',plan:'direct',installment:'first',funding:[{account:'bank',amount:600_00}],...extra})
  await assert.rejects(emi({beforeClose:true,statement:'bill'}),/before-close payment cannot also/)
  assert.equal((await b.bill()).paid,0);assert.equal(await b.balance('card'),-1000_00)
  await emi({beforeClose:true});assert.equal((await b.bill()).paid,0);assert.equal(await b.balance('card'),-500_00)
  await b.account('loan','loan',-100_00)
  await b.run({type:'plan',day:'2026-12-02',plan:{type:'plan',id:'loan-plan',name:'Loan',debt:'loan',certainty:'exact',noCost:false,subsidy:0,installments:[{id:'loan-1',due:'2026-12-10',principal:100_00,interest:0,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
  const loan=(extra:Record<string,unknown>)=>b.run({type:'emi-payment',day:'2026-12-10',plan:'loan-plan',installment:'loan-1',funding:[{account:'bank',amount:100_00}],...extra})
  await assert.rejects(loan({beforeClose:true}),/Only card EMIs/);await loan({})
  await b.restorable()
})

test('a closing-day payment said to be in the printed bill stays there, earlier bills settle, explicit same-day link pays the bill',async()=>{
  const b=await cardBook()
  await b.run(spend(100_00,{day:'2026-11-01'}))
  await b.run(bill(100_00,{id:'old-bill',name:'November',start:'2026-10-11',close:'2026-11-10',due:'2026-11-28'}))
  await b.run(spend(100_00));await b.run(bill(150_00))
  const id=await b.run(pay(50_00,'2026-12-10',{manual:true,time:'10:00',beforeClose:true}))
  assert.equal((await b.ledger.entry(id))?.statement,'old-bill')
  assert.equal((await b.bill()).paid,0);assert.equal(remainingBill(await b.bill()),150_00)
  assert.equal((await b.bill('old-bill')).paid,50_00)
  const s=await b.bill(),dated=await balanceAt(b.ledger,['2026-11','2026-12'],'card',s.close)
  assert.equal(closingLedger(dated,s),-150_00)
  await b.run(bill(150_00));assert.equal((await b.bill()).ledger,-150_00)
  await b.run(pay(20_00,'2026-12-10',{manual:true,time:'21:00',statement:'bill'}))
  assert.equal(remainingBill(await b.bill()),130_00);assert.equal((await b.bill()).sameDayPayment,20_00)
  await b.run(pay(10_00,'2026-12-12',{manual:true,time:'10:00',beforeClose:true}))
  assert.equal(remainingBill(await b.bill()),120_00)
  await b.run(pay(5_00,'2026-12-10',{manual:true,time:'11:00',statement:'old-bill'}))
  assert.equal(remainingBill(await b.bill()),120_00,'explicit older bill is not an after-close allocation to current bill')
  assert.equal((await b.bill()).sameDayPayment,20_00)
  await b.run({type:'delete',day:'2026-12-20',entry:id})
  assert.equal(remainingBill(await b.bill()),120_00)
  assert.equal((await b.bill('old-bill')).paid,35_00)
  await b.run({type:'restore',day:'2026-12-20',entry:id})
  assert.equal(remainingBill(await b.bill()),120_00);assert.equal((await b.bill('old-bill')).paid,85_00)
  await b.restorable()
})
test('a closing-day payment with nothing said counts towards the bill that closed, as an installment payment does',async()=>{
  const b=await cardBook();await b.run(spend(100_00));await b.run(bill(100_00))
  await b.run(pay(100_00,'2026-12-10',{manual:true,time:'21:00'}))
  assert.equal(remainingBill(await b.bill()),0);assert.equal((await b.bill()).paid,100_00)
  await b.restorable()
})
