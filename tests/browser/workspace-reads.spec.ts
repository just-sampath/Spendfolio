import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav, entryDescription } from './navigation'

type GateMode='normal'|'fail'|'pause'
declare global {
  interface Window { workspaceMonthReadGate: {mode:GateMode;started:number;waiting:Array<()=>void>} }
}
const testDay=new Date('2026-12-22T12:00:00+05:30')
const passphrase='fictional workspace read tests only'
const funding='Workspace test cash'
const month=(page:Page)=>page.getByLabel('Select month',{exact:true})
const figure=(page:Page)=>page.locator('.today-metrics .summary-rail').getByText('Personal spending',{exact:true}).locator('..').locator('strong')
const activity=(page:Page)=>page.locator('.today-view .ledger-panel')

test.use({timezoneId:'Asia/Kolkata'})

async function createBook(page:Page){
  await page.clock.setFixedTime(testDay)
  await page.addInitScript(()=>{
    const gate:Window['workspaceMonthReadGate']={mode:'normal',started:0,waiting:[]}
    window.workspaceMonthReadGate=gate
    const actualGet=IDBObjectStore.prototype.get
    const observe=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess')!
    IDBObjectStore.prototype.get=function(key){
      if(this.name!=='months'||gate.mode==='normal')return actualGet.call(this,key)
      gate.started++
      if(gate.mode==='fail')throw new Error('Synthetic monthly read failed.')
      const request=actualGet.call(this,key)
      // Delay completion, not IndexedDB writes, so a real entry can commit while
      // the older display read is waiting.
      Object.defineProperty(request,'onsuccess',{set(handler:(event:Event)=>void){
        observe.set!.call(request,(event:Event)=>{
          gate.waiting.push(()=>handler.call(request,event))
        })
      }})
      return request
    }
  })
  await page.goto('./')
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByLabel('Confirm passphrase').fill(passphrase)
  await page.getByRole('button',{name:'Create private vault'}).click()
  await page.getByRole('button',{name:'Add an account'}).click()
  const account=page.getByRole('dialog',{name:'Account'})
  await account.getByLabel('Name',{exact:true}).fill(funding)
  await account.getByLabel('Account type').selectOption('cash')
  await account.getByLabel('Opening balance (₹)').fill('500.00')
  await account.getByRole('button',{name:'Save',exact:true}).click()
  await expect(page.getByRole('region',{name:'Live balance summary'}).locator('.net')).toHaveText('₹500.00')
}
async function record(page:Page,name:string,amount:string,day?:string){
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().click()
  const form=page.getByRole('dialog',{name:'New entry'})
  await (await entryDescription(form)).fill(name)
  if(day)await form.getByLabel('Date',{exact:true}).fill(day)
  await form.getByLabel('Full amount (₹)').fill(amount)
  await form.getByLabel('Category',{exact:true}).selectOption('food')
  await form.getByLabel('Funding account').selectOption({label:funding+' · Cash'})
  await form.getByRole('button',{name:'Save ₹'+amount,exact:true}).click()
  await expect(form).toHaveCount(0)
}
async function seed(page:Page){
  await createBook(page)
  await record(page,'November test entry','21.07','2026-11-27')
  await expect(page.getByRole('region',{name:'Live balance summary'}).locator('.net')).toHaveText('₹478.93')
  await record(page,'December test entry','95.53')
  await expect(activity(page).getByText('December test entry',{exact:true})).toBeVisible()
  await expect(figure(page)).toHaveText('₹95.53')
}
const setGate=(page:Page,mode:GateMode)=>page.evaluate(mode=>{window.workspaceMonthReadGate.mode=mode},mode)

test('a failed month read never relabels another month and can be retried',async({page})=>{
  await seed(page)
  await setGate(page,'fail')
  await month(page).fill('2026-11')
  await expect(page.getByRole('alert')).toContainText('Synthetic monthly read failed.')
  await expect(activity(page)).not.toContainText('December test entry',{timeout:2000})
  await expect(figure(page)).toHaveText('—')
  await nav(page,'Budgets & reserves')
  await expect(page.getByText('No budgets this month',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Try again',exact:true})).toBeVisible()
  await setGate(page,'normal')
  await page.getByRole('button',{name:'Try again',exact:true}).click()
  // The valid, completed empty budget list can now be shown.
  await expect(page.getByText('No budgets this month',{exact:true})).toBeVisible()
  await nav(page,'Today')
  await expect(activity(page).getByText('November test entry',{exact:true})).toBeVisible()
  await expect(figure(page)).toHaveText('₹21.07')
  await expect(activity(page)).not.toContainText('December test entry')
  await expect(page.getByRole('region',{name:'Live balance summary'}).locator('.net')).toHaveText('₹383.40')
})

test('a delayed month read cannot replace a newer selection and posting',async({page})=>{
  await seed(page)
  await setGate(page,'pause')
  await month(page).fill('2026-11')
  await expect.poll(()=>page.evaluate(()=>window.workspaceMonthReadGate.waiting.length)).toBeGreaterThan(0)
  await expect(page.getByText('Working out totals…',{exact:true})).toBeVisible({timeout:2000})
  await expect(figure(page)).toHaveText('—')
  await expect(activity(page)).not.toContainText('December test entry')
  await setGate(page,'normal')
  await month(page).fill('2026-12')
  await expect(figure(page)).toHaveText('₹95.53')
  await record(page,'December while an older read waits','10.01')
  await expect(figure(page)).toHaveText('₹105.54')
  await page.evaluate(()=>window.workspaceMonthReadGate.waiting.splice(0).forEach(release=>release()))
  await expect(activity(page).getByText('December while an older read waits',{exact:true})).toBeVisible()
  await expect(activity(page)).not.toContainText('November test entry')
  await expect(figure(page)).toHaveText('₹105.54')
  await expect(page.getByRole('region',{name:'Live balance summary'}).locator('.net')).toHaveText('₹373.39')
})

test('a refresh failure never hides a native dialog while it blocks retry',async({page})=>{
  await createBook(page)
  await nav(page,'Credit cards')
  await page.getByRole('button',{name:'New card',exact:true}).click()
  const account=page.getByRole('dialog',{name:'Account'})
  await account.getByLabel('Name',{exact:true}).fill('Workspace test card')
  await account.getByLabel('Credit limit (₹)',{exact:true}).fill('20000')
  await account.getByRole('button',{name:'Save',exact:true}).click()
  await expect(account).toHaveCount(0)
  await page.getByRole('button',{name:'Import PDF',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Import credit card PDF',exact:true})
  const scan=dialog.getByLabel('Read pages as scans instead of using embedded text')
  await scan.check()
  await setGate(page,'fail')
  // Ask the vault's normal cross-tab listener to refresh, without writing
  // anything to the journal or touching the already open import dialog.
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const request=indexedDB.open('spendfolio-money-book')
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)
    })
    try {
      const generation=await new Promise<string>((resolve,reject)=>{
        const request=db.transaction('meta').objectStore('meta').get('active')
        request.onsuccess=()=>resolve(request.result.generation);request.onerror=()=>reject(request.error)
      })
      const channel=new BroadcastChannel('spendfolio-changes-v1')
      channel.postMessage({action:'update',generation});channel.close()
    } finally {db.close()}
  })
  await expect(page.locator('.content > .notice.error')).toContainText('Synthetic monthly read failed.')
  await expect(dialog).toBeVisible()
  await expect(scan).toBeChecked()
  await dialog.locator('.form-actions').getByRole('button',{name:'Close',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'Cards',exact:true})).not.toBeVisible()
  await setGate(page,'normal')
  await page.locator('.content > .notice.error').getByRole('button',{name:'Try again',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Cards',exact:true})).toBeVisible()
})
