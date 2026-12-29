import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account } from '../../src/domain/model'
import { Ledger } from '../../src/data/repository'
import { createVault } from '../../src/data/vault'
import { hdfcFixture } from '../support/hdfc-fixture'
import { nav } from './navigation'

const phrase='fictional statement read verification only'
const printed=hdfcFixture('fictional-statement-read-retry','06/11/2026','30/11/2026','19/12/2026',[
  ['10/11/2026 12:01','PAYMENT RECEIVED','INR 400.07 CR'],
],'400.07','0.00','400.07',{previous:'800.14'})
type ReadFault='none'|'revision'|'payment'|'issuer'
interface StatementReadGate {fault:ReadFault;hits:number}
declare global { interface Window { statementReadGate:StatementReadGate } }
let archive:Buffer

test.beforeAll(async()=>{
  // Playwright may reuse this Node worker for a different encrypted fixture.
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const adapter=await createVault(phrase),ledger=new Ledger(adapter)
  try{
    async function open(id:string,name:string,kind:Account['kind'],day:string,opening:number){
      await ledger.command({type:'account',id:'open-'+id,label:'Open '+name,day,time:'10:00',
        account:{type:'account',id,name,kind,balance:0,...(kind==='card'?{limit:2_000_000,closingDayNextBill:false}:{})},opening})
    }
    await open('card','Fictional test card','card','2026-10-30',0)
    await open('bank','Fictional sending bank','bank','2026-10-30',200_000)
    await open('late','Fictional later bank','bank','2026-11-15',70_029)
    await ledger.command({type:'purchase',id:'fictional-first-charge',day:'2026-11-03',time:'12:00',label:'Fictional first charge',category:'food',funding:[{account:'card',amount:100_025}],shares:[]})
    await ledger.command({type:'card-payment',id:'fictional-first-payment',day:'2026-11-05',time:'12:00',label:'Fictional first payment',card:'card',funding:[{account:'bank',amount:20_011}]})
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
})

const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const review=(page:Page)=>page.getByRole('dialog',{name:'Saved statement import'})
const position=(page:Page)=>page.getByRole('region',{name:'Current card position'})
const scope=(page:Page)=>page.locator('section.statement-preferences').filter({has:page.getByRole('heading',{name:'Bill timing for this card'})})
const fault=(page:Page,fault:ReadFault)=>page.evaluate(value=>{window.statementReadGate.fault=value;window.statementReadGate.hits=0},fault)
const hit=(page:Page)=>expect.poll(()=>page.evaluate(()=>window.statementReadGate.hits)).toBeGreaterThan(0)
const retry=(scope:Locator)=>button(scope,'Try again').click()

test.beforeEach(async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
  await page.addInitScript(()=>{
    const gate:StatementReadGate={fault:'none',hits:0}
    window.statementReadGate=gate
    const get=IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get=function(key){
      if(gate.fault==='revision'&&this.name==='meta'&&key==='active'){
        const stack=new Error().stack??''
        // Only the review's standalone version check, not the snapshot or a write.
        if(stack.includes('statement-reconciliation-')&&stack.includes('.revision')&&!stack.includes('.snapshot')&&!stack.includes('.command')&&!stack.includes('.statementCandidates')){
          gate.hits++;throw new Error('Fictional revision read failed.')
        }
      }
      return get.call(this,key)
    }
    const cursor=IDBIndex.prototype.openCursor
    IDBIndex.prototype.openCursor=function(range,direction){
      if(this.name==='lookup'){
        if(gate.fault==='payment'&&this.objectStore.name==='entries'){
          gate.hits++;throw new Error('Fictional payment history read failed.')
        }
        if(gate.fault==='issuer'&&this.objectStore.name==='documents'){
          gate.hits++;throw new Error('Fictional statement issuer read failed.')
        }
      }
      return cursor.call(this,range,direction)
    }
  })
  await page.goto('./')
  await button(page,'Restore a backup').click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'fictional-statement-read.spendfolio',mimeType:'application/x-spendfolio',buffer:archive})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(phrase)
  await button(page,'Restore securely').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await nav(page,'Credit cards')
  await expect(position(page)).toContainText('₹800.14')
  await button(page,'Import PDF').click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(printed)
  await button(page,'Read PDF').click()
  const preview=page.getByRole('dialog',{name:'Review statement PDF'})
  await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(preview,'Save for review').click()
  await expect(button(review(page),'Review billing dates')).toBeEnabled()
})

test('a failed freshness read blocks confirmation until a successful retry',async({page})=>{
  await button(review(page),'Done').click()
  await fault(page,'revision')
  await button(page,'Review import').click()
  await hit(page)
  const dialog=review(page)
  const freshness=dialog.getByRole('group',{name:'Statement review freshness'})
  await expect(freshness.getByRole('alert')).toHaveText('Fictional revision read failed.',{timeout:2000})
  await expect(button(dialog,'Review billing dates')).toBeDisabled()
  await expect(dialog.locator('.review-meters')).toContainText('₹400.07')
  await fault(page,'none')
  await retry(freshness)
  await button(dialog,'Review billing dates').click()
  await dialog.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(dialog,'Confirm cycle').click()
  await expect(dialog.getByText('Billing cycle confirmed',{exact:true})).toBeVisible()
  await button(dialog,'Done').click()
  await expect(position(page)).toContainText('₹800.14')
})

test('payment evidence reads can retry without losing the draft or posting the credit twice',async({page})=>{
  const dialog=review(page)
  await button(dialog,'Review billing dates').click()
  await dialog.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(dialog,'Confirm cycle').click()
  const row=dialog.getByRole('button',{name:/^Review row 1:.*PAYMENT RECEIVED/})
  await row.click()
  await button(dialog,'Record new').click()
  await fault(page,'payment')
  await dialog.getByLabel('Posting type').selectOption('payment')
  await hit(page)
  const payer=dialog.getByRole('group',{name:'Previous payment source'})
  const openings=dialog.getByRole('group',{name:'Accounts opened after payment'})
  await expect(payer.getByRole('alert')).toHaveText('Fictional payment history read failed.',{timeout:2000})
  await expect(openings.getByRole('alert')).toHaveText('Fictional payment history read failed.')
  const confirmation=dialog.getByLabel('I checked the type, date, time and amount.',{exact:false})
  await expect(confirmation).toBeDisabled()
  await expect(button(dialog,'Post ₹400.07')).toBeDisabled()
  await dialog.getByLabel('Ledger description').fill('Fictional verified payment')
  await fault(page,'none')
  await retry(payer);await retry(openings)
  await expect(dialog.getByText(/Used for the previous card payment/)).toBeVisible()
  await expect(dialog.getByText(/Added after this payment: Fictional later bank/)).toBeVisible()
  await expect(dialog.getByLabel('Ledger description')).toHaveValue('Fictional verified payment')
  await confirmation.check()
  await button(dialog,'Post ₹400.07').click()
  await expect(row).toContainText('Posted')
  await button(dialog,'Done').click()
  await expect(position(page)).toContainText('₹400.07')
  await nav(page,'Accounts')
  await expect(page.getByRole('listitem').filter({hasText:'Fictional sending bank'})).toContainText('₹1,399.82')
  await expect(page.getByRole('listitem').filter({hasText:'Fictional later bank'})).toContainText('₹700.29')
})

test('the bill-timing panel does not report a guessed issuer default after failure',async({page})=>{
  await button(review(page),'Done').click()
  await nav(page,'Today')
  await fault(page,'issuer')
  await nav(page,'Credit cards')
  await hit(page)
  const preference=scope(page)
  await expect(preference.getByRole('alert')).toHaveText('Fictional statement issuer read failed.',{timeout:2000})
  await expect(preference.getByText(/The card’s default is/)).toHaveCount(0)
  const choice=preference.getByLabel('Purchases made on the closing date')
  const save=button(preference,'Save bill timing')
  await choice.selectOption('default')
  await expect(save).toBeDisabled()
  await fault(page,'none')
  await retry(preference)
  await expect(preference.getByText(/The card’s default is the next bill/)).toBeVisible()
  await expect(choice).toHaveValue('default')
  await save.click()
  await expect(page.getByText('Closing date preference saved. Recorded bills are unchanged.')).toBeVisible()
  await expect(position(page)).toContainText('₹800.14')
})
