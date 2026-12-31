import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { Ledger } from '../../src/data/repository'
import { createVault } from '../../src/data/vault'
import type { Account } from '../../src/domain/model'
import { nav, entryDescription } from './navigation'

const phrase='synthetic activity list only'
const river='synthetic-river', lake='synthetic-lake', riverName='Synthetic River', lakeName='Synthetic Lake'
const coffee='Synthetic River coffee', otherCoffee='Synthetic Lake coffee', november='Synthetic November River lunch'
let archive:Buffer

test.use({timezoneId:'Asia/Kolkata'})
test.beforeAll(async()=>{
  // Playwright may reuse this Node worker for a different encrypted fixture.
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const adapter=await createVault(phrase),ledger=new Ledger(adapter)
  try{
    const add=async(id:string,name:string)=>{
      const account:Account={type:'account',id,name,kind:'bank',balance:0}
      await ledger.command({type:'account',id:'add-'+id,day:'2026-11-01',label:name,account,opening:100000})
    }
    await add(river,riverName)
    await add(lake,lakeName)
    const buy=(id:string,label:string,account:string,day:string,time:string,amount:number)=>ledger.command({type:'purchase',id,day,time,label,category:'food',funding:[{account,amount}],shares:[]})
    await buy('november-river',november,river,'2026-11-17','12:00',705)
    await buy('december-lake',otherCoffee,lake,'2026-12-22','09:30',2031)
    for(let index=0;index<113;index++){
      const day='2026-12-'+String(2+Math.floor(index/6)).padStart(2,'0')
      const serial=String(index+1).padStart(3,'0')
      await buy('december-river-'+serial,index===112?coffee:'Synthetic River meal '+serial,river,day,`${10+index%6}:15`,index===112?1107:101)
    }
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
})

type Query={kind:'events'|'rollups';filters:{search?:string;account?:string};cursor?:unknown;limit?:number}
type Request={query:Query;send:()=>void;fail:()=>void}
type TestWindow=Window & { activityReads:{hold:boolean;requests:Request[];sent:Query[]} }
const rows=(page:Page)=>page.locator('.filter-panel .entry-row')
const totals=(page:Page)=>page.locator('.matched-summary').filter({hasText:'matched entries'})

async function openVault(page:Page){
  await page.setViewportSize({width:1100,height:800})
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
  await page.addInitScript(()=>{
    const reads={hold:false,requests:[] as Request[],sent:[] as Query[]}
    ;(window as unknown as TestWindow).activityReads=reads
    const BrowserWorker=window.Worker
    window.Worker=class extends BrowserWorker{
      override postMessage(message:unknown,transferOrOptions?:Transferable[]|StructuredSerializeOptions){
        const send=()=>Array.isArray(transferOrOptions)?super.postMessage(message,transferOrOptions):super.postMessage(message,transferOrOptions)
        const query=message as Query
        if(query.kind!=='events'&&query.kind!=='rollups'){send();return}
        reads.sent.push(query)
        // Retain the real local worker request; synthetic errors exercise the
        // real UI retry path without changing decryption or financial arithmetic.
        if(reads.hold)reads.requests.push({query,send,fail:()=>this.dispatchEvent(new MessageEvent('message',{data:{error:'Synthetic Activity read failed.'}}))})
        else send()
      }
    }
  })
  await page.goto('./')
  await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'synthetic-activity.spendfolio',mimeType:'application/x-spendfolio',buffer:archive})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(phrase)
  await page.getByRole('button',{name:'Restore securely',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
async function selectRiver(page:Page){
  await nav(page,'Activity')
  await page.getByLabel('Filter account').selectOption(river)
  await page.getByLabel('Entry type').selectOption('purchase')
  await expect(rows(page)).toHaveCount(50)
  await expect(rows(page).first()).toContainText(coffee)
}
async function hold(page:Page){
  await page.evaluate(()=>{
    const reads=(window as unknown as TestWindow).activityReads
    reads.hold=true;reads.requests=[];reads.sent=[]
  })
}
async function finish(page:Page,result:'send'|'fail'){
  await page.evaluate(result=>{
    const reads=(window as unknown as TestWindow).activityReads
    reads.hold=false;reads.requests.splice(0).forEach(request=>request[result]())
  },result)
}
const requests=(page:Page)=>page.evaluate(()=>(window as unknown as TestWindow).activityReads.sent)

test('header movement updates an account-history Activity range without changing its account',async({page})=>{
  await openVault(page)
  await nav(page,'Accounts')
  await page.locator('.record-list li').filter({has:page.getByText(riverName,{exact:true})}).getByRole('button',{name:'History',exact:true}).click()
  await expect(page.getByLabel('Filter account')).toHaveValue(river)
  await expect(page.getByLabel('All months')).toBeChecked()
  await expect(rows(page).first()).toContainText(coffee)
  await page.getByRole('button',{name:'Previous month',exact:true}).filter({visible:true}).click()
  await expect(page.getByLabel('All months')).not.toBeChecked({timeout:3000})
  await expect(page.getByLabel('Filter account')).toHaveValue(river)
  await page.getByText('Merchant, tag, dates and report scope',{exact:true}).click()
  await expect(page.getByLabel('From',{exact:true})).toHaveValue('2026-11-01')
  await expect(page.getByLabel('Through',{exact:true})).toHaveValue('2026-11-30')
  await expect(rows(page).filter({hasText:november})).toHaveCount(1)
  await expect(rows(page).filter({hasText:coffee})).toHaveCount(0)
  await expect(totals(page)).toContainText('Own spending ₹7.05')
})

test('typing keeps rows and launches one rows-and-totals pair; changing account clears old scope immediately',async({page})=>{
  await openVault(page)
  await selectRiver(page)
  await page.getByLabel('Full matching totals').check()
  await expect(totals(page)).toContainText('Own spending ₹124.19')
  await hold(page)
  const search=page.getByLabel('Search entries')
  await search.pressSequentially('coff',{delay:25})
  await expect(rows(page)).toHaveCount(50,{timeout:2500})
  await expect(page.getByText('Updating entries…',{exact:true})).toBeVisible()
  await expect.poll(async()=>(await requests(page)).map(query=>[query.kind,query.filters.search]).sort()).toEqual([['events','coff'],['rollups','coff']])
  await page.getByLabel('Filter account').selectOption(lake)
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByText('Reading the ledger…',{exact:true})).toBeVisible()
  await expect.poll(async()=>(await requests(page)).filter(query=>query.filters.account===lake).map(query=>query.kind).sort()).toEqual(['events','rollups'])
  await finish(page,'send')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(otherCoffee)
  await expect(totals(page)).toContainText('Own spending ₹20.31')
})

test('failed Load more retries its own page; saving with 113 visible maintains the window and fresh cursor',async({page})=>{
  await openVault(page)
  await selectRiver(page)
  const more=page.getByRole('button',{name:'Load more',exact:true})
  await hold(page)
  await more.click()
  await expect.poll(async()=>(await requests(page)).length).toBe(1)
  const [failed]=await requests(page)
  expect(failed.cursor).toBeTruthy()
  await finish(page,'fail')
  await expect(page.getByText('Synthetic Activity read failed.',{exact:true})).toBeVisible()
  await expect(rows(page)).toHaveCount(50)
  await more.click()
  await expect(rows(page)).toHaveCount(100,{timeout:3500})
  expect((await requests(page)).at(-1)?.cursor).toEqual(failed.cursor)
  await more.click()
  await expect(rows(page)).toHaveCount(113)
  await expect(more).toHaveCount(0)
  await hold(page)
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().click()
  const entry=page.getByRole('dialog',{name:'New entry',exact:true})
  await (await entryDescription(entry)).fill('Synthetic newest River expense')
  await entry.getByLabel('Full amount (₹)').fill('2.09')
  await entry.getByLabel('Category',{exact:true}).selectOption('food')
  await entry.getByLabel('Funding account').selectOption(river)
  await entry.getByRole('button',{name:'Save ₹2.09',exact:true}).click()
  await expect(entry).toHaveCount(0)
  await expect(rows(page)).toHaveCount(113)
  await expect(page.getByText('Updating entries…',{exact:true})).toBeVisible()
  await expect.poll(async()=>(await requests(page)).map(query=>[query.kind,query.limit,Boolean(query.cursor)]).slice(-1)).toEqual([['events',113,false]])
  const anchor=rows(page).filter({hasText:'Synthetic River meal 025'})
  await anchor.scrollIntoViewIfNeeded()
  await expect(anchor).toBeInViewport()
  await finish(page,'send')
  await expect(rows(page).first()).toContainText('Synthetic newest River expense')
  await expect(rows(page)).toHaveCount(113)
  await expect(anchor).toBeInViewport()
  await more.click()
  await expect(rows(page)).toHaveCount(114)
  const names=await rows(page).locator('.row-title strong').allTextContents()
  expect(new Set(names).size).toBe(114)
  expect(names.at(-1)).toBe('Synthetic River meal 001')
  await page.getByLabel('Full matching totals').check()
  await expect(totals(page)).toContainText('Own spending ₹126.28')
})

test('Back restores the earlier visit and its loaded rows, not another visit to the same screen',async({page})=>{
  await openVault(page)
  await selectRiver(page)
  const more=page.getByRole('button',{name:'Load more',exact:true})
  await more.click()
  await expect(rows(page)).toHaveCount(100)
  const anchor=rows(page).filter({hasText:'Synthetic River meal 025'})
  await anchor.scrollIntoViewIfNeeded()
  await expect(anchor).toBeInViewport()
  const oldScroll=await page.evaluate(()=>window.scrollY)
  await nav(page,'Accounts')
  await nav(page,'Activity')
  await page.getByLabel('Filter account').selectOption(lake)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(otherCoffee)
  await page.evaluate(()=>history.back())
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeVisible()
  await page.evaluate(()=>history.back())
  await expect(page.getByLabel('Filter account')).toHaveValue(river)
  await expect(rows(page)).toHaveCount(100)
  await expect(anchor).toBeInViewport()
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(oldScroll)
  expect(await page.evaluate(()=>history.state)).toEqual({spendfolioScreen:'activity'})
  await page.evaluate(()=>history.forward())
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeVisible()
  await page.evaluate(()=>history.forward())
  await expect(page.getByLabel('Filter account')).toHaveValue(lake)
  await expect(rows(page).first()).toContainText(otherCoffee)
})
