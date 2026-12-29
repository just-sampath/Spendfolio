import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import 'fake-indexeddb/auto'
import { readFile } from 'node:fs/promises'
import { Ledger } from '../../src/data/repository'
import { createVault, restoreVault } from '../../src/data/vault'
import type { Account, Claim, ReceiptLink, Statement } from '../../src/domain/model'
import { nav } from './navigation'

const phrase='fictional entry read failures only'
const day='2026-12-21'
const purchase='fictional-shared-purchase'
const purchaseName='Fictional shared groceries'
const funding='fictional-cash'
const owner='fictional-friend-a'
const anotherOwner='fictional-friend-b'
const receiptIds=['fictional-receipt-a','fictional-receipt-b']
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X/9sAAAAASUVORK5CYII=','base64')
let archive:Buffer

test.beforeAll(async()=>{
  const adapter=await createVault(phrase),ledger=new Ledger(adapter)
  try{
    for(const [id,name,kind,opening] of [
      [funding,'Fictional cash','cash',100000],
      [owner,'Fictional friend Ada','person',0],
      [anotherOwner,'Fictional friend Bea','person',0],
    ] as const){
      const account:Account={type:'account',id,name,kind,balance:0}
      await ledger.command({type:'account',id:'add-'+id,day,label:name,account,opening})
    }
    await ledger.command({type:'purchase',id:purchase,day,time:'15:30',label:purchaseName,
      funding:[{account:funding,amount:30000}],category:'food',shares:[{person:owner,amount:7013},{person:anotherOwner,amount:4002}]})
    await ledger.command({type:'purchase',id:'fictional-removed-purchase',day,time:'09:00',label:'Fictional removed tea',funding:[{account:funding,amount:201}],category:'food',shares:[]})
    await ledger.command({type:'delete',id:'delete-fictional-tea',day,label:'Delete fictional tea',entry:'fictional-removed-purchase'})
    await ledger.command({type:'cashback',id:'fictional-cashback',day,time:'17:00',label:'Fictional shop cashback',account:funding,amount:575,purchase})
    for(const [index,id] of receiptIds.entries()){
      await ledger.command({type:'receipt-add',id:'attach-'+id,day,label:'Attach fictional receipt',entry:purchase,attachment:id,receipt:id},
        {id,name:'fictional-receipt-'+(index+1)+'.png',mime:'image/png',bytes:new Uint8Array(png)})
    }
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
})

type ReadTarget='documents'|'entries'|'links'
type Gate={target?:ReadTarget;afterRemove?:boolean;hits:number;hold?:boolean;sticky?:boolean;receiptRange?:string;failure?:()=>void;afterEntryCommit?:boolean;committedEntryKey?:string}
declare global { interface Window { entryReadFailureGate:Gate } }

test.use({timezoneId:'Asia/Kolkata'})

async function openVault(page:Page,backup=archive){
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00+05:30'))
  await page.addInitScript(()=>{
    const gate:Gate={hits:0}
    window.entryReadFailureGate=gate
    const get=IDBObjectStore.prototype.get,put=IDBObjectStore.prototype.put,deleteRow=IDBObjectStore.prototype.delete,cursor=IDBIndex.prototype.openCursor
    const requestFailure=()=>{
      const error=new DOMException('Fictional read failure.','UnknownError')
      const failed={error,onerror:undefined as (()=>void)|undefined}
      const fail=()=>failed.onerror?.()
      if(!gate.sticky)gate.target=undefined
      gate.hits++
      if(gate.hold)gate.failure=fail
      else setTimeout(fail,0)
      return failed
    }
    IDBObjectStore.prototype.put=function(value){
      const result=Reflect.apply(put,this,arguments) as IDBRequest<IDBValidKey>
      if(gate.afterEntryCommit&&this.name==='entries'&&String((value as {o:string}).o).endsWith(':restored')){
        gate.afterEntryCommit=false
        const entryKey=String((value as {pk:string}).pk)
        this.transaction.addEventListener('complete',()=>{gate.committedEntryKey=entryKey},{once:true})
      }
      return result
    }
    IDBObjectStore.prototype.get=function(key){
      if(this.name==='entries'&&gate.committedEntryKey===key){
        gate.committedEntryKey=undefined
        return requestFailure() as unknown as IDBRequest
      }
      if(!gate.afterRemove&&this.name===gate.target)return requestFailure() as unknown as IDBRequest
      return get.call(this,key)
    }
    IDBObjectStore.prototype.delete=function(key){
      if(this.name==='receipts')gate.afterRemove=false
      return deleteRow.call(this,key)
    }
    IDBIndex.prototype.openCursor=function(query,direction){
      const lookup=this.name==='lookup'&&this.objectStore.name==='documents'&&query instanceof IDBKeyRange
      if(lookup&&!gate.afterRemove&&gate.target==='links'&&String(query.lower)===gate.receiptRange){
        return requestFailure() as unknown as IDBRequest<IDBCursorWithValue|null>
      }
      const request=cursor.call(this,query,direction)
      // The receipt references are this fixture's only populated entry-detail
      // document lookup; recover its opaque query identity from that read.
      if(lookup)request.addEventListener('success',()=>{
        if(request.result&&!gate.receiptRange&&document.querySelector('.detail-modal'))gate.receiptRange=String(query.lower)
      })
      return request
    }
  })
  await page.goto('./')
  await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'fictional-entries.spendfolio',mimeType:'application/x-spendfolio',buffer:backup})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(phrase)
  await page.getByRole('button',{name:'Restore securely',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

const arm=(page:Page,target:ReadTarget,options:{afterRemove?:boolean;hold?:boolean;sticky?:boolean}={})=>page.evaluate(({target,options})=>{
  Object.assign(window.entryReadFailureGate,{target,afterRemove:false,hold:false,sticky:false,failure:undefined,...options})
},{target,options})

async function throughArchive(page:Page,verify:(ledger:Ledger)=>Promise<void>){
  await nav(page,'Vault')
  const downloaded=page.waitForEvent('download')
  await page.getByRole('button',{name:'Export encrypted backup',exact:true}).click()
  const path=await (await downloaded).path()
  const data=new Uint8Array(await readFile(path!))
  const restored=await restoreVault(new Blob([data]),phrase,true)
  try{await verify(new Ledger(restored))}finally{restored.lock(false)}
}

async function detail(page:Page,name=purchaseName){
  await nav(page,'Activity')
  await page.locator('.entry-row').filter({has:page.getByText(name,{exact:true})}).first().click()
  return page.getByRole('dialog',{name,exact:true})
}

test('a failed shared refund read cannot post by click or direct form submit; retry retains exact ownership',async({page})=>{
  await openVault(page)
  const original=await detail(page)
  await expect(original.getByText('Fictional shop cashback',{exact:false})).toBeVisible()
  await arm(page,'documents',{hold:true})
  await original.getByRole('button',{name:'Refund',exact:true}).click()
  const form=page.getByRole('dialog',{name:'New entry',exact:true})
  await form.getByLabel('Description').fill('Fictional owner-only refund')
  await form.getByLabel('Amount (₹)',{exact:true}).fill('50.99')
  await form.getByLabel('Credited to').selectOption(funding)
  const save=form.getByRole('button',{name:'Save ₹50.99',exact:true})
  await expect.poll(()=>page.evaluate(()=>window.entryReadFailureGate.hits)).toBe(1)
  await expect(save).toBeDisabled({timeout:2000})
  await page.evaluate(()=>window.entryReadFailureGate.failure?.())
  await expect(form.getByRole('alert')).toHaveText('Fictional read failure.')
  await expect(save).toBeDisabled()
  // A direct submit event must also fail closed; the ledger itself is not
  // failing, and default proportional allocation would reduce both debts.
  await form.locator('form').dispatchEvent('submit',{bubbles:true,cancelable:true})
  await expect(form).toBeVisible()
  await form.getByRole('button',{name:'Try again',exact:true}).click()
  await form.getByLabel('Allocate the credit to specific owners').check()
  await form.getByLabel(/Your refund/).fill('50.99')
  await save.click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('.entry-row').filter({hasText:'Fictional owner-only refund'})).toHaveCount(1)
  await throughArchive(page,async ledger=>{
    const claim=await ledger.document<Claim>(purchase)
    expect(claim?.ownRefunded).toBe(5099)
    expect(claim?.shares.map(share=>share.refunded)).toEqual([0,0])
    const balances=Object.fromEntries((await ledger.accounts()).map(account=>[account.id,account.balance]))
    expect(balances).toEqual({[funding]:75674,[owner]:7013,[anotherOwner]:4002})
  })
})

for(const failure of ['entries','links'] as const){
  test('receipt removal survives the '+failure+' refresh failure and allows a second removal',async({page})=>{
    await openVault(page)
    const dialog=await detail(page)
    await expect(dialog.getByText('fictional-receipt-1.png',{exact:false})).toBeVisible()
    await dialog.getByRole('button',{name:'View',exact:true}).first().click()
    await expect(dialog.getByAltText('Locally decrypted receipt preview')).toBeVisible()
    await dialog.getByRole('button',{name:'Remove receipt 1',exact:true}).click()
    if(failure==='links')await expect.poll(()=>page.evaluate(()=>Boolean(window.entryReadFailureGate.receiptRange))).toBe(true)
    await arm(page,failure,{afterRemove:true,sticky:true})
    await dialog.getByRole('button',{name:'Remove attachment permanently',exact:true}).click()
    await expect.poll(()=>page.evaluate(()=>window.entryReadFailureGate.hits)).toBeGreaterThan(0)
    await expect(dialog.getByRole('alert')).toHaveText('The receipt was removed, but this page could not refresh.',{timeout:2000})
    await page.evaluate(()=>{window.entryReadFailureGate.target=undefined})
    await expect(dialog.locator('.receipt-row')).toHaveCount(1)
    await expect(dialog.getByAltText('Locally decrypted receipt preview')).toHaveCount(0)
    await expect(dialog.getByRole('button',{name:'Remove attachment permanently',exact:true})).toHaveCount(0)
    await dialog.getByRole('button',{name:'Remove receipt 1',exact:true}).click()
    await dialog.getByRole('button',{name:'Remove attachment permanently',exact:true}).click()
    await expect(dialog.getByText('No active attachments.',{exact:true})).toBeVisible()
    await expect(dialog.getByText('Removed fictional-receipt-2.png',{exact:false})).toBeVisible()
    await page.keyboard.press('Escape')
    await throughArchive(page,async ledger=>{
      const entry=await ledger.entry(purchase)
      expect(entry?.receipts).toEqual([])
      expect(entry?.amount).toBe(30000)
      expect(entry?.own).toBe(18985)
      expect((await ledger.related<ReceiptLink>('receipt-link','entry',purchase)).map(link=>[link.receipt,Boolean(link.removed)]).sort())
        .toEqual(receiptIds.map(id=>[id,true]))
      for(const id of receiptIds)expect(await ledger.receipt(id)).toBeUndefined()
    })
  })
}

test('cashback reads, a linked entry, and recently deleted entries show failure and retry in place',async({page})=>{
  await openVault(page)
  await nav(page,'Activity')
  await arm(page,'documents')
  await page.locator('.entry-row').filter({has:page.getByText(purchaseName,{exact:true})}).first().click()
  const purchaseDialog=page.getByRole('dialog',{name:purchaseName,exact:true})
  const cashback=purchaseDialog.locator('section').filter({has:page.getByRole('heading',{name:'Cashback tracking',exact:true})})
  await expect(cashback.getByRole('alert')).toHaveText('Fictional read failure.',{timeout:2000})
  await expect(cashback.getByText('No actual cashback linked.',{exact:true})).toHaveCount(0)
  await cashback.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(cashback.getByRole('button',{name:/Fictional shop cashback/})).toContainText('₹5.75')
  await expect(purchaseDialog.getByText('fictional-receipt-1.png',{exact:false})).toBeVisible()
  await arm(page,'entries')
  await cashback.getByRole('button',{name:/Fictional shop cashback/}).click()
  await expect(purchaseDialog.getByRole('alert')).toHaveText('Fictional read failure.',{timeout:2000})
  await purchaseDialog.getByRole('button',{name:'Try again',exact:true}).click()
  const credit=page.getByRole('dialog',{name:'Fictional shop cashback',exact:true})
  await expect(credit.getByRole('button',{name:'View original purchase',exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await arm(page,'entries')
  const deleted=page.locator('.deleted-entries')
  await deleted.getByRole('button',{name:/Recently deleted/}).click()
  await expect(deleted.getByRole('alert')).toHaveText('Fictional read failure.',{timeout:2000})
  await deleted.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(deleted.getByText('Fictional removed tea',{exact:true})).toBeVisible()
})


test('restored credit survives a failed post-commit bill-credit read without reporting a failed restore',async({page})=>{
  const adapter=await restoreVault(new Blob([new Uint8Array(archive)]),phrase,true),ledger=new Ledger(adapter)
  let backup:Buffer
  try{
    await ledger.command({type:'account',id:'add-card',day:'2026-12-01',label:'Fictional card',
      account:{type:'account',id:'card',name:'Fictional card',kind:'card',balance:0,limit:100000},opening:0})
    await ledger.command({type:'purchase',id:'purchase',day:'2026-12-05',time:'09:30',label:'Fictional purchase',
      funding:[{account:'card',amount:20000}],category:'food',shares:[]})
    await ledger.command({type:'statement',id:'record-bill',day:'2026-12-11',label:'Fictional bill',
      statement:{id:'bill',name:'Fictional bill',card:'card',start:'2026-11-11',close:'2026-12-10',due:'2026-12-28',total:20000,minimum:0,rounding:false}})
    await ledger.command({type:'cashback',id:'credit',day:'2026-12-15',time:'09:30',label:'Fictional bill credit',
      account:'card',amount:3000,statementCredit:{id:'bill',amount:3000}})
    await ledger.command({type:'delete',id:'delete-credit',day:'2026-12-21',label:'Delete credit',entry:'credit'})
    expect((await ledger.entry('credit'))?.statementCredit).toEqual({id:'bill',amount:3000})
    backup=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
  await openVault(page,backup)
  await nav(page,'Activity')
  await page.getByRole('button',{name:/Recently deleted/}).click()
  await page.locator('.deleted-entry').filter({hasText:'Fictional bill credit'}).click()
  const dialog=page.getByRole('dialog',{name:'Fictional bill credit',exact:true})
  await page.evaluate(()=>{window.entryReadFailureGate.afterEntryCommit=true})
  await dialog.getByRole('button',{name:'Restore Fictional bill credit',exact:true}).click()
  await expect(page.locator('.app-save-status')).toContainText('Entry restored, but this view could not verify its bill credit.')
  await expect(dialog).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>window.entryReadFailureGate.hits)).toBe(1)
  await throughArchive(page,async ledger=>{
    const restored=(await ledger.page('2026-12')).items.filter(e=>e.id.endsWith(':restored'))
    expect(restored).toHaveLength(1)
    expect(restored[0].amount).toBe(3000)
    expect(restored[0].statementCredit).toEqual({id:'bill',amount:3000})
    expect((await ledger.document<Statement>('bill'))?.creditApplied).toBe(3000)
    expect((await ledger.document<Account>('card'))?.balance).toBe(-17000)
  })
})
