import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { estimateCardEmi } from '../../src/domain/card-emi'
import type { Account } from '../../src/domain/model'
import { Ledger } from '../../src/data/repository'
import { createVault } from '../../src/data/vault'
import { nav } from './navigation'

const phrase='fictional history verification vault'
const day='2026-12-21'
let archive:Buffer

test.beforeAll(async()=>{
  // Playwright may reuse this Node worker for a different encrypted fixture.
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const adapter=await createVault(phrase),ledger=new Ledger(adapter)
  try{
    const accounts:Record<string,{name:string;kind:Account['kind'];opening:number}>={
      'bank-a':{name:'Fictional River Bank',kind:'bank',opening:1_000_000},
      'bank-b':{name:'Fictional Lake Bank',kind:'bank',opening:2_000_000},
      'fund-a':{name:'Fictional Index Fund',kind:'investment',opening:300_000},
      'fund-b':{name:'Fictional Deposit',kind:'fd',opening:400_000},
      'test-card':{name:'Fictional card',kind:'card',opening:0},
    }
    for(const [account,{name,kind,opening}] of Object.entries(accounts)){
      await ledger.command({type:'account',id:'open-'+account,day,label:'Open '+name,account:{type:'account',id:account,name,kind,balance:0,...(kind==='card'?{limit:10_000_000}:{})},opening})
    }
    for(const [account,reported,label] of [['bank-a',1_000_107,'River balance witness'],['bank-b',2_000_219,'Lake balance witness']] as const){
      await ledger.command({type:'reconcile',id:'check-'+account,day,label,account,reported})
    }
    for(const [account,amount,label] of [['fund-a',312_345,'Index valuation witness'],['fund-b',412_789,'Deposit valuation witness']] as const){
      await ledger.command({type:'valuation',id:'value-'+account,day,label,account,amount,absolute:true})
    }
    for(const [planId,name,amount,originalRows] of [['monitor-plan','Fictional monitor',120_000,2],['phone-plan','Fictional phone',240_000,3]] as const){
      const quote=estimateCardEmi({offer:'zero',checkout:amount,payInFull:amount,down:0,booked:amount,aprBps:0,booking:day,basis:'monthly',gstBps:1800,feeExGst:0,offset:0},originalRows,'2027-01-21')
      const purchase='buy-'+planId
      await ledger.command({type:'purchase',id:purchase,day,label:name,funding:[{account:'test-card',amount}],category:'shopping',shares:[]})
      await ledger.command({type:'plan',id:'add-'+planId,day,label:name,plan:{type:'plan',id:planId,name,debt:'test-card',purchase,certainty:'exact',noCost:true,subsidy:0,installments:quote.installments,cardTerms:quote.terms}})
      const revised=estimateCardEmi(quote.terms,originalRows+1,'2027-01-21')
      await ledger.command({type:'requote',id:'revise-'+planId,day,label:'Revised '+name,plan:planId,certainty:'exact',installments:revised.installments})
    }
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
})

type GateResult='respond'|'fail'
interface ReadGate {
  next?:{name:string;key?:string}
  captured:Record<string,{finish:(result:GateResult)=>void}>
  lastKey?:string
}
declare global {
  interface Window { selectionReadGate:ReadGate }
}

async function openVault(page:Page){
  // Hold one genuine local index read after its cursor has collected the rows.
  // No synthetic result is injected, so a late response represents that old revision.
  await page.addInitScript(()=>{
    const control:ReadGate={captured:{}}
    window.selectionReadGate=control
    const open=IDBIndex.prototype.openCursor
    IDBIndex.prototype.openCursor=function(range,direction){
      const request=open.call(this,range,direction)
      if(this.name!=='lookup'||this.objectStore.name!=='documents'||!(range instanceof IDBKeyRange))return request
      const key=String(range.lower),next=control.next
      control.lastKey=key
      if(!next||(next.key!==undefined&&next.key!==key))return request
      control.next=undefined
      const delayed={
        result:null as IDBCursorWithValue|null,
        error:null as DOMException|null,
        onsuccess:undefined as (()=>void)|undefined,
        onerror:undefined as (()=>void)|undefined,
      }
      request.onsuccess=()=>{
        delayed.result=request.result
        if(request.result){delayed.onsuccess?.();return}
        control.captured[next.name]={finish(result){
          delete control.captured[next.name]
          if(result==='fail'){
            delayed.error=new DOMException('Fictional history read failed','UnknownError')
            delayed.onerror?.()
          }else delayed.onsuccess?.()
        }}
      }
      request.onerror=()=>{delayed.error=request.error;delayed.onerror?.()}
      return delayed as unknown as IDBRequest<IDBCursorWithValue|null>
    }
  })
  await page.goto('./')
  await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'fictional-history.spendfolio',mimeType:'application/x-spendfolio',buffer:archive})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(phrase)
  await page.getByRole('button',{name:'Restore securely',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

function arm(page:Page,name:string,key?:string){
  return page.evaluate(next=>{window.selectionReadGate.next=next},{name,key})
}
function captured(page:Page,name:string){
  return page.waitForFunction(name=>Boolean(window.selectionReadGate.captured[name]),name,{timeout:5_000})
}
async function release(page:Page,name:string,result:GateResult='respond'){
  await page.evaluate(async({name,result})=>{
    window.selectionReadGate.captured[name].finish(result)
    // Let the IndexedDB result and React's paint commit before checking the screen.
    await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  },{name,result})
}

async function exerciseSelection(
  page:Page,choose:(target:'a'|'b')=>Promise<unknown>,section:()=>Locator,rows:()=>Locator,
  first:string,second:string
){
  await choose('a')
  await expect(rows()).toContainText(first)
  await arm(page,'slow-second')
  await choose('b')
  await captured(page,'slow-second')
  await expect(section().getByText(first,{exact:false})).toHaveCount(0,{timeout:2000})
  await expect(section().getByRole('status')).toContainText(/reading/i)
  await release(page,'slow-second','fail')
  await expect(section().getByRole('alert')).toBeVisible()
  await expect(section().getByText(first,{exact:false})).toHaveCount(0)
  await section().getByRole('button',{name:'Try again',exact:true}).click()
  await expect(rows()).toContainText(second)
  await arm(page,'late-first')
  await choose('a')
  await captured(page,'late-first')
  await choose('b')
  await expect(rows()).toContainText(second)
  await release(page,'late-first')
  await expect(rows()).toContainText(second)
  await expect(section().getByText(first,{exact:false})).toHaveCount(0)
}

const panel=(page:Page,title:string|RegExp)=>page.locator('main .panel').filter({has:page.getByRole('heading',{name:title,exact:typeof title==='string'})})
const accountRow=(page:Page,name:string)=>page.locator('.record-list li').filter({has:page.getByText(name,{exact:true})})

test('reconciliation history belongs to the chosen account, even on failure or a late response',async({page})=>{
  await openVault(page)
  await nav(page,'Accounts')
  const history=()=>panel(page,'Reconciliation history')
  const choose=(target:'a'|'b')=>history().getByLabel('Account',{exact:true}).selectOption('bank-'+target)
  await exerciseSelection(page,choose,history,()=>history().locator('.simple-list'),'River balance witness','Lake balance witness')
  await expect(history().locator('.simple-list')).toContainText('₹20,002.19')
  await choose('a')
  await expect(history().locator('.simple-list')).toContainText('River balance witness')
  const exactKey=await page.evaluate(()=>window.selectionReadGate.lastKey)
  expect(exactKey).toBeTruthy()
  const bank=accountRow(page,'Fictional River Bank')
  const save=async(name:string,amount:string,note:string)=>{
    await bank.getByRole('button',{name:'Reconcile',exact:true}).click()
    const dialog=page.getByRole('dialog',{name:'Reconcile account'})
    await dialog.getByLabel('Confirmed balance (₹)').fill(amount)
    await dialog.getByLabel('Why or source of reconciliation').fill(note)
    await arm(page,name,exactKey)
    await dialog.getByRole('button',{name:'Confirm reconciliation'}).click()
    await expect(dialog).toHaveCount(0)
    await captured(page,name)
  }
  await save('save-one','10002.12','First committed check')
  await expect(history().getByRole('status')).toContainText(/updating/i)
  await expect(history().locator('.simple-list')).toContainText('River balance witness')
  await save('save-two','10003.35','Second committed check')
  await release(page,'save-one')
  await expect(history().getByRole('status')).toContainText(/updating/i)
  await expect(history().getByText('First committed check')).toHaveCount(0)
  await release(page,'save-two')
  await expect(history().locator('.simple-list')).toContainText('First committed check')
  await expect(history().locator('.simple-list')).toContainText('Second committed check')
  await expect(history().locator('.simple-list')).toContainText('₹10,003.35')
  await expect(bank.getByText('₹10,003.35',{exact:true})).toBeVisible()
})

test('valuation records do not follow the previous holding through a slow or failed read',async({page})=>{
  await openVault(page)
  await nav(page,'Holdings')
  const history=()=>panel(page,/Valuation records · Fictional/)
  const choose=(target:'a'|'b')=>accountRow(page,target==='a'?'Fictional Index Fund':'Fictional Deposit').getByRole('button',{name:'Valuation records',exact:true}).click()
  await exerciseSelection(page,choose,history,()=>history().locator('.simple-list'),'Index valuation witness','Deposit valuation witness')
  await expect(history().locator('.simple-list')).toContainText('₹4,127.89')
})

test('previous lender schedules stay with their card EMI through failure and retry',async({page})=>{
  await openVault(page)
  await page.setViewportSize({width:390,height:844})
  await nav(page,'Plans & EMIs')
  // The first plan is picked on entry. Start from the other plan so the useRead switches in both directions.
  const choose=(target:'a'|'b')=>page.locator('.switch-list').getByRole('button',{name:target==='a'?/Fictional monitor/:/Fictional phone/}).click()
  const history=()=>panel(page,'Installments')
  const rowHistory=()=>history().locator('.schedule-history')
  await exerciseSelection(page,choose,history,rowHistory,'2 prior rows','3 prior rows')
  await rowHistory().locator('summary').first().click()
  await rowHistory().locator('.schedule-history-item summary').click()
  await expect(rowHistory().locator('.simple-list')).toContainText('Principal ₹800.00')
})
