import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoBook, DEMO_DATE } from '../../src/data/demo/demo'
import type { Ledger } from '../../src/data/core/repository'
import { importStatus } from '../../src/data/statements/statement-import-status'
import { billPosition } from '../../src/domain/statements/bill-position'
import { monthTarget } from '../../src/domain/planning/budgets'
import { cardUse, closingBalances, latestBillLeft, liveStatementBills, settlementPercent } from '../../src/domain/cards/card-balance'
import { remainingBill } from '../../src/domain/core/math'
import type { Entry, Statement, Subscription } from '../../src/domain/core/model'
import { bulkDefaults, previousPayer, purchasesToLink, sameShop } from '../../src/domain/statements/statement-choices'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { defaultStatementPreferences } from '../../src/domain/statements/statement-validation'
import { monthlyCost } from '../../src/domain/planning/subscriptions'
import { changeInPercent, upcoming } from '../../src/domain/planning/upcoming'

const ledger = await demoBook()
const accounts = await ledger.accounts()
const card = accounts.find(account => account.id === 'card')!
const bill = (await ledger.document<Statement>('dec-hdfc'))!
const purchase = (await ledger.entry('homestay'))!

test('the live closing ledger matches the sample bill and an absent limit gives zero percent', async () => {
  const balances = await closingBalances(ledger, (await ledger.book()).months, card, [bill])
  assert.equal(balances[bill.id], bill.ledger)
  assert.equal(cardUse({...card, limit: undefined}, []).percent, 0)
  assert.equal(latestBillLeft([bill, {...bill, close: '2026-11-12', paid: 0}], card.id), remainingBill(bill))
})

test('the card screen shares the eight live-bill bound and counts cash plus issuer credit exactly',()=>{
  const bills=Array.from({length:12},(_,index)=>({...bill,id:'test-bill-'+index}))
  assert.deepEqual(liveStatementBills(bills).map(x=>x.id),bills.slice(0,8).map(x=>x.id))
  assert.equal(bills.length,12)
  assert.equal(settlementPercent({total:10000,paid:2500,creditApplied:1250}),37.5)
  assert.equal(settlementPercent({total:10000,paid:9000,creditApplied:1000}),100)
  assert.equal(settlementPercent({total:0,paid:0,creditApplied:0}),100)
  assert.equal(settlementPercent({total:10000,paid:12000}),100)
  assert.deepEqual(cardUse({...card,balance:-12345,limit:50000},[]),{owed:12345,unbilled:0,limit:50000,available:37655,percent:25})
  assert.equal(cardUse({...card,limit:undefined},[]).available,0)
})

test('upcoming items sort by day and name, and a missing comparison stays unavailable', async () => {
  const subscription = (await ledger.list<Subscription>('subscription'))[0]
  const subscriptions = ['Zoo','Tea','Art'].map((name, index) => ({...subscription, name, next: index === 1 ? '2026-12-24':'2026-12-25'}))
  assert.deepEqual(upcoming({accounts,subscriptions,plans:[],holdings:[],statements:[]}, DEMO_DATE).map(item => item.label), ['Tea','Art','Zoo'])
  assert.equal(changeInPercent(15,undefined),null)
  assert.equal(changeInPercent(15,0),null)
  assert.equal(changeInPercent(15,10),50)
})

test('bill position keeps payment counting, credit application and charge placement separate', () => {
  const payment: Entry = {...purchase, kind:'card-payment', day:bill.close, legs:[{account:card.id,delta:200}], statementAllocations:undefined}
  const position = (entry:Entry) => billPosition(entry, accounts, [bill])
  assert.deepEqual(position(payment),{kind:'payment',closing:bill,counted:undefined})
  assert.deepEqual(position({...payment,statementAllocations:[{id:bill.id,amount:200}]}),{kind:'payment',closing:bill,counted:true})
  assert.equal(position({...payment,day:'2026-12-13'}),undefined)
  const credit: Entry = {...payment, kind:'refund'}
  assert.deepEqual(position(credit),{kind:'credit',current:undefined,open:[bill]})
  assert.deepEqual(position({...credit,statementCredit:{id:bill.id,amount:200}}),{kind:'credit',current:bill,open:[bill]})
  const charge: Entry = {...purchase,day:bill.close,legs:[{account:card.id,delta:-200}],nextCycle:undefined}
  const first = position(charge)
  assert.ok(first?.kind==='charge' && first.charges[0].nextCycle[0]===card.id && !first.charges[0].link)
  const issuer = position({...charge,kind:'emi-bill',statement:bill.id})
  assert.ok(issuer?.kind==='charge' && issuer.charges[0].link?.covering===bill && issuer.charges[0].link.current===bill)
  const moved = position({...charge,kind:'emi-bill',day:'2026-11-12',nextCycle:[card.id]})
  assert.ok(moved?.kind==='charge' && moved.charges[0].moved && moved.charges[0].link?.covering===bill)
  assert.equal(position({...charge,kind:'transfer'}),undefined)
})

test('statement choices put the same shop first, newest first, and retain the last single payer', async () => {
  const items = ['Tea','Coffee','Tea'].map((merchant,index)=>({...purchase,id:String(index),merchant,day:'2026-12-0'+(3-index)}))
  assert.deepEqual(purchasesToLink(items,'TEA').map(entry=>entry.id),['0','2','1'])
  assert.equal(previousPayer(items.map(entry=>({...entry,kind:'card-payment',split:[{account:entry.id,amount:100}]}))), '0')
  const rows = items.map(entry => ({autoKind:'purchase' as const,row:{id:entry.id,description:entry.merchant,day:entry.day,amount:100,kind:'purchase',direction:'charge',page:1,bucket:'transactions'} as StatementImportRow}))
  assert.deepEqual(sameShop(rows,rows[0].row), ['0','2'])
  const {defaults} = bulkDefaults(rows,{} as StatementImport,await ledger.book(),true,defaultStatementPreferences)
  assert.equal(defaults['0'].checked,false)
  assert.equal(defaults['0'].time,defaultStatementPreferences.missingTime)
})

test('staged import status distinguishes discarded, undone, reconciled and missing', async () => {
  const item = {id:'sample'} as StatementImport
  const bills = async () => [bill]
  const fake = (undone:boolean, status:string) => ({
    document: async()=>undone?{decisions:[],origins:[],undone:true}:undefined,
    recorded: async()=>undefined,
    statementReview: async()=>({report:{status},validation:{counts:{missing:2}}}),
  }) as unknown as Ledger
  assert.equal((await importStatus(ledger,{...item,discarded:{operation:'discard',day:DEMO_DATE}},bills)).label,'Discarded')
  assert.equal((await importStatus(fake(true,''),item,bills)).label,'Undone')
  assert.equal((await importStatus(fake(false,'reconciled'),item,bills)).label,'Reconciled')
  assert.equal((await importStatus(fake(false,'open'),item,bills)).label,'2 missing')
})

test('monthly costs include each cadence and overall budgets take precedence', () => {
  assert.equal(monthlyCost([{amount:100,cadence:'monthly'},{amount:600,cadence:'quarterly'},{amount:3600,cadence:'yearly'}]),600)
  const rows=[{category:'food',amount:100},{category:'tools',amount:200}]
  assert.equal(monthTarget(rows),300)
  assert.equal(monthTarget([...rows,{category:'all',amount:400}]),400)
})
