import {expect,test} from '@playwright/test'
import type {Page} from '@playwright/test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { Ledger } from '../../src/data/repository'
import { createVault } from '../../src/data/vault'
import { estimatedSchedule } from '../../src/domain/math'
import type { Account,Statement } from '../../src/domain/model'
import {nav} from './navigation'

const passphrase='synthetic screen read recovery only'
const day='2026-12-21'
let archive:Buffer

test.beforeAll(async()=>{
  // Playwright may reuse this Node worker for a different encrypted fixture.
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const adapter=await createVault(passphrase),ledger=new Ledger(adapter)
  try{
    const accounts:[string,string,Account['kind'],number][]=[
      ['cash','Fictional Cash','cash',100_000],['card','Fictional Test Card','card',0],
      ['loan','Fictional Loan','loan',-3003],['maple','Avery Maple','person',0],['cedar','Zara Cedar','person',0],
    ]
    for(const [account,name,kind,opening] of accounts)await ledger.command({type:'account',id:'open-'+account,day:'2026-12-01',label:'Open '+name,account:{type:'account',id:account,name,kind,balance:0,...(kind==='card'?{limit:500_000}:{})},opening})
    for(let index=1;index<=43;index++){
      const suffix=String(index).padStart(2,'0')
      await ledger.command({type:'lend',id:'lend-maple-'+suffix,day,label:'Maple advance '+suffix,person:'maple',account:'cash',amount:100+index})
    }
    await ledger.command({type:'lend',id:'lend-cedar',day,label:'Cedar advance',person:'cedar',account:'cash',amount:999})
    await ledger.command({type:'purchase',id:'first-card-charge',day:'2026-12-03',label:'Initial card charge',funding:[{account:'card',amount:51027}],category:'shopping',shares:[]})
    await ledger.command({type:'statement',id:'add-card-bill',day,label:'Record the fictional statement',statement:{id:'card-bill',name:'Fictional December statement',card:'card',start:'2026-12-01',close:'2026-12-20',due:'2027-01-10',total:51027,minimum:2500,rounding:false}})
    await ledger.command({type:'purchase',id:'late-card-charge',day:'2026-12-12',label:'Late recorded card charge',funding:[{account:'card',amount:1703}],category:'shopping',shares:[]})
    expect((await ledger.document<Statement>('card-bill'))?.ledger).toBe(-51027)
    expect((await ledger.document<Account>('card'))?.balance).toBe(-52730)
    await ledger.command({type:'plan',id:'open-loan-plan',day,label:'Fictional Loan Schedule',plan:{type:'plan',id:'loan-plan',name:'Fictional Loan Schedule',debt:'loan',certainty:'estimated',noCost:false,subsidy:0,installments:estimatedSchedule(3,'2027-01-20',3003,6,0)}})
    await ledger.command({type:'loan-revise',id:'revise-loan',day,label:'Fictional revised rate',plan:'loan-plan',terms:{aprBps:900,emi:1500,months:3,first:'2027-01-20',mode:'tenure',effective:day}})
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
})

type GateTarget='documents'|'months'
type GateMode='fail'|'count'
declare global{
  interface Window{ screenReadFault?:{target:GateTarget;mode:GateMode;hits:number} }
}
test.use({timezoneId:'Asia/Kolkata'})

async function restore(page:Page){
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
  await page.addInitScript(()=>{
    const gate=(target:GateTarget)=>{
      const fault=window.screenReadFault
      if(fault?.target!==target)return
      if(++fault.hits===1&&fault.mode==='fail')throw new Error('Synthetic '+target+' read failed.')
    }
    const openCursor=IDBIndex.prototype.openCursor
    IDBIndex.prototype.openCursor=function(range,direction){
      if(this.name==='lookup'&&this.objectStore.name==='documents')gate('documents')
      return openCursor.call(this,range,direction)
    }
    const get=IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get=function(key){
      if(this.name==='months')gate('months')
      return get.call(this,key)
    }
  })
  await page.goto('./')
  await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'synthetic-read-recovery.spendfolio',mimeType:'application/x-spendfolio',buffer:archive})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(passphrase)
  await page.getByRole('button',{name:'Restore securely',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
const arm=(page:Page,target:GateTarget,mode:GateMode='fail')=>page.evaluate(({target,mode})=>{window.screenReadFault={target,mode,hits:0}},{target,mode})
const readAttempt=(page:Page)=>expect.poll(()=>page.evaluate(()=>window.screenReadFault?.hits??0)).toBeGreaterThan(0)
const retry=(page:Page)=>page.getByRole('button',{name:'Try again',exact:true})
const obligations=(page:Page)=>page.locator('.obligation-list li')
const friendsOwe=(page:Page)=>page.locator('.number-band > div').filter({hasText:'Friends owe you'})
const more=(page:Page)=>page.getByRole('button',{name:'More obligations',exact:true})
async function expectMapleRows(page:Page,count:number){
  await expect(obligations(page)).toHaveCount(count)
  const labels=await obligations(page).locator('strong').allTextContents()
  const amounts=await obligations(page).locator('.money').allTextContents()
  const expected=Array.from({length:43},(_,index)=>({
    label:'Maple advance '+String(index+1).padStart(2,'0'),amount:'₹'+((101+index)/100).toFixed(2),
  })).filter(row=>labels.includes(row.label))
  // The vault pages documents by opaque keyed ID, so the first 40 can be
  // any 40 of the 43. The screen sorts the loaded rows by date and label.
  // Compare exact distinct labels and paired amounts, not a fixed first page.
  expect(labels).toEqual(expected.map(row=>row.label))
  expect(amounts).toEqual(expected.map(row=>row.amount))
  return labels
}

test('failed friend obligations show retry without hiding the debt totals',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await restore(page)
  await arm(page,'documents')
  await nav(page,'Shared money')
  await readAttempt(page)
  await expect(friendsOwe(page)).toContainText('₹62.45')
  await expect(page.getByRole('alert').filter({hasText:'Synthetic documents read failed.'})).toBeVisible({timeout:2500})
  await retry(page).click()
  await expectMapleRows(page,40)
  await more(page).click()
  await expectMapleRows(page,43)
  await expect(more(page)).toHaveCount(0)
  await expect(friendsOwe(page)).toContainText('₹62.45')
  await page.getByRole('button',{name:/Zara Cedar/}).click()
  await expect(obligations(page)).toHaveCount(1)
  await expect(obligations(page).first()).toContainText('Cedar advance')
  await expect(obligations(page).first()).toContainText('₹9.99')
})

test('failed more obligations retries the same cursor once, with all original amounts',async({page})=>{
  const errors:Error[]=[]
  page.on('pageerror',error=>errors.push(error))
  await restore(page)
  await nav(page,'Shared money')
  const firstPage=await expectMapleRows(page,40)
  await arm(page,'documents')
  await more(page).click()
  await readAttempt(page)
  await expect(page.getByRole('alert').filter({hasText:'Synthetic documents read failed.'})).toBeVisible({timeout:2500})
  expect(await expectMapleRows(page,40)).toEqual(firstPage)
  await arm(page,'documents','count')
  await retry(page).evaluate(button=>{if(button instanceof HTMLButtonElement){button.click();button.click()}})
  await expectMapleRows(page,43)
  expect(await page.evaluate(()=>window.screenReadFault?.hits)).toBe(1)
  await expect(more(page)).toHaveCount(0)
  await expect(friendsOwe(page)).toContainText('₹62.45')
  expect(errors).toEqual([])
})

test('statement history identifies its saved fallback and retries the exact live closing balance',async({page})=>{
  await restore(page)
  await arm(page,'months')
  await nav(page,'Credit cards')
  await readAttempt(page)
  const statement=page.locator('.statement-list:not(.import-staged-list) li').filter({hasText:'Fictional December statement'})
  await expect(page.getByRole('alert').filter({hasText:'Synthetic months read failed.'})).toBeVisible({timeout:2500})
  await expect(statement).toContainText('Saved on close: ₹510.27')
  await expect(statement).toContainText('Saved balance matches')
  await retry(page).click()
  await expect(statement).toContainText('Recorded on close: ₹527.30')
  await expect(statement).toContainText('₹17.03 difference')
  await expect(statement).toContainText('₹510.27 left')
  await expect(page.getByRole('alert').filter({hasText:'Synthetic months read failed.'})).toHaveCount(0)
})

test('previous loan schedules retry without changing the current principal or old schedule',async({page})=>{
  await restore(page)
  await arm(page,'documents')
  await nav(page,'Plans & EMIs')
  await readAttempt(page)
  await expect(page.getByText('Principal left',{exact:true}).locator('..')).toContainText('₹30.03')
  await expect(page.getByRole('alert').filter({hasText:'Synthetic documents read failed.'})).toBeVisible({timeout:2500})
  await expect(page.getByText('Previous loan schedules (1)',{exact:true})).toHaveCount(0)
  await retry(page).click()
  await page.getByText('Previous loan schedules (1)',{exact:true}).click()
  await page.getByText(/Prior manual schedule · 3 rows/).click()
  const rows=page.locator('.schedule-history-item li')
  await expect(rows).toHaveCount(3)
  for(const row of await rows.all())await expect(row).toContainText('Principal ₹10.01 · Interest ₹0.02 · Fees ₹0.00 · Paid ₹0.00')
  await expect(page.getByText('Principal left',{exact:true}).locator('..')).toContainText('₹30.03')
})
