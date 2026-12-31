import {expect,test} from '@playwright/test'
import type {Page} from '@playwright/test'
import { nav, entryDescription } from './navigation'

interface ReadGates {
  rollups:boolean
  months:boolean
  reports:{send:()=>void;fail:()=>void}[]
  histories:{fail:()=>void}[]
}
type TestWindow=Window & { readGates:ReadGates }
const cash='Synthetic totals cash'
const project='Synthetic trip'
const paused='2026-12-22T10:00:00+05:30'
const spending=(page:Page)=>page.locator('.number-band > div').filter({has:page.getByText('Personal spending',{exact:true})})
const totals=(page:Page)=>page.locator('.matched-summary')
const projectTotal=(page:Page)=>page.locator('.project-banner-amount')
const budgetHistory=(page:Page)=>page.locator('.panel').filter({has:page.getByRole('heading',{name:'Budget history',exact:true})})

async function start(page:Page){
  await page.clock.setFixedTime(new Date(paused))
  await page.addInitScript(()=>{
    const gates:ReadGates={rollups:false,months:false,reports:[],histories:[]}
    ;(window as unknown as TestWindow).readGates=gates
    // Delay the real worker request, not its arithmetic. A released request reads
    // the actual encrypted synthetic journal and goes through its revision check.
    const BrowserWorker=window.Worker
    window.Worker=class extends BrowserWorker {
      override postMessage(message:unknown,transferOrOptions?:Transferable[]|StructuredSerializeOptions){
        const send=()=>Array.isArray(transferOrOptions)?super.postMessage(message,transferOrOptions):super.postMessage(message,transferOrOptions)
        if(gates.rollups&&typeof message==='object'&&message!==null&&'kind' in message&&message.kind==='rollups'){
          gates.reports.push({send,fail:()=>{this.dispatchEvent(new MessageEvent('message',{data:{error:'Synthetic rollups read failed.'}}))}})
        }else send()
      }
    }
    const nativeGet=IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get=function(key:IDBValidKey|IDBKeyRange){
      if(this.name!=='months'||!gates.months)return nativeGet.call(this,key)
      // Fail only the local month-summary read after opening Budget history.
      const request={onerror:null as (()=>void)|null,error:new DOMException('Synthetic budget history read failed.','UnknownError')}
      gates.histories.push({fail:()=>request.onerror?.()})
      return request as unknown as IDBRequest
    }
  })
  await page.goto('./')
  await page.getByLabel('Vault passphrase',{exact:true}).fill('synthetic totals test passphrase')
  await page.getByLabel('Confirm passphrase').fill('synthetic totals test passphrase')
  await page.getByRole('button',{name:'Create private vault'}).click()
  await page.getByRole('button',{name:'Add an account'}).click()
  const account=page.getByRole('dialog',{name:'Account'})
  await account.getByLabel('Name',{exact:true}).fill(cash)
  await account.getByLabel('Account type').selectOption('cash')
  await account.getByLabel('Opening balance (₹)').fill('500')
  await account.getByRole('button',{name:'Save',exact:true}).click()
  await expect(page.getByRole('region',{name:'Live balance summary'}).locator('.net')).toHaveText('₹500.00')
}
async function postExpense(page:Page,label:string,amount:string,projectEntry=false){
  await page.getByRole('button',{name:projectEntry?'Add project expense':'New entry',exact:true}).filter({visible:true}).first().click()
  const entry=page.getByRole('dialog',{name:'New entry'})
  await (await entryDescription(entry)).fill(label)
  await entry.getByLabel('Full amount (₹)').fill(amount)
  await entry.getByLabel('Category',{exact:true}).selectOption('food')
  await entry.getByLabel('Funding account').selectOption({label:cash+' · Cash'})
  await entry.getByRole('button',{name:'Save ₹'+amount,exact:true}).click()
  await expect(entry).toHaveCount(0)
}
async function hold(page:Page,kind:'rollups'|'months'='rollups'){
  await page.evaluate(kind=>{(window as unknown as TestWindow).readGates[kind]=true},kind)
}
async function waiting(page:Page,kind:'reports'|'histories'='reports'){
  await page.waitForFunction(kind=>(window as unknown as TestWindow).readGates[kind].length>0,kind)
}
async function finish(page:Page,result:'send'|'fail',kind:'reports'|'histories'='reports'){
  await page.evaluate(({result,kind})=>{
    const gates=(window as unknown as TestWindow).readGates
    gates[kind==='reports'?'rollups':'months']=false
    if(kind==='reports')gates.reports.splice(0).forEach(request=>request[result]())
    else gates.histories.splice(0).forEach(request=>request.fail())
  },{result,kind})
}

test('Insights waits for the selected report, shows failed reads and retries real amounts',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await start(page)
  await postExpense(page,'Synthetic report meal','95.53')
  await hold(page)
  await nav(page,'Insights')
  await waiting(page)
  const exportTotals=page.getByRole('button',{name:'Export totals CSV'})
  await page.getByRole('button',{name:'Spending',exact:true}).click()
  await expect(page.getByText('Preparing report on this device…')).toBeVisible({timeout:1800})
  await expect(spending(page)).toHaveCount(0)
  await expect(page.getByText('No category spending here')).toHaveCount(0)
  await expect(exportTotals).toBeDisabled()
  await page.getByRole('button',{name:'Cash flow',exact:true}).click()
  await expect(page.getByLabel('Net liquid cash flow',{exact:true})).toHaveCount(0)
  await expect(page.locator('.bar[title]')).toHaveCount(0)
  await finish(page,'fail')
  await expect(page.getByText('Synthetic rollups read failed.')).toBeVisible()
  await expect(page.getByLabel('Net liquid cash flow',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(page.getByLabel('Net liquid cash flow',{exact:true})).toContainText('₹95.53')
  await page.getByRole('button',{name:'Spending',exact:true}).click()
  await expect(spending(page)).toContainText('₹95.53')
  await expect(exportTotals).toBeEnabled()
  await page.getByRole('button',{name:'Report builder',exact:true}).click()
  await hold(page)
  await page.getByLabel('From',{exact:true}).fill('2026-12-23')
  await page.getByLabel('Through',{exact:true}).fill('2026-12-24')
  await waiting(page)
  await expect(spending(page)).toHaveCount(0)
  await expect(exportTotals).toBeDisabled()
  await finish(page,'send')
  await expect(spending(page)).toContainText('₹0.00')
  await expect(page.getByText('No category spending here')).toBeVisible()
})

test('Activity totals retain only a same-filter result on a save, with explicit refresh and retry',async({page})=>{
  await start(page)
  await postExpense(page,'Synthetic first meal','95.53')
  await nav(page,'Activity')
  await hold(page)
  await page.getByLabel('Full matching totals').check()
  await waiting(page)
  await expect(page.getByText('Working out totals…')).toBeVisible({timeout:1800})
  await expect(totals(page)).toHaveCount(0)
  await finish(page,'send')
  await expect(totals(page)).toContainText('Own spending ₹95.53')
  await hold(page)
  await postExpense(page,'Synthetic second meal','17.17')
  await waiting(page)
  await expect(page.getByText('Updating totals…')).toBeVisible()
  await expect(totals(page)).toContainText('Own spending ₹95.53')
  await finish(page,'send')
  await expect(totals(page)).toContainText('Own spending ₹112.70')
  await hold(page)
  await page.getByLabel('Search entries').fill('Synthetic second')
  await waiting(page)
  await expect(totals(page)).toHaveCount(0)
  await finish(page,'fail')
  await expect(page.getByText('Synthetic rollups read failed.')).toBeVisible()
  await expect(totals(page)).toHaveCount(0)
  await page.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(totals(page)).toContainText('1 matched entries')
  await expect(totals(page)).toContainText('Own spending ₹17.17')
})

test('Project totals hide missing amounts and retry against the actual linked postings',async({page})=>{
  await start(page)
  await nav(page,'Trips & projects')
  await page.getByRole('button',{name:'New trip or project'}).click()
  const dialog=page.getByRole('dialog',{name:'Trip or project'})
  await dialog.getByLabel('Name',{exact:true}).fill(project)
  await hold(page)
  await dialog.getByRole('button',{name:'Save',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await waiting(page)
  await expect(projectTotal(page)).not.toContainText('₹0.00',{timeout:1800})
  await expect(page.getByText('Working out totals…')).toBeVisible()
  await finish(page,'fail')
  await expect(page.getByText('Synthetic rollups read failed.')).toBeVisible()
  await expect(projectTotal(page)).not.toContainText('₹0.00')
  await page.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(projectTotal(page)).toContainText('₹0.00')
  await postExpense(page,'Synthetic trip snack','36.27',true)
  await expect(projectTotal(page)).toContainText('₹36.27')
})

test('Budget history reports pending and failure without showing unverified spending',async({page})=>{
  await start(page)
  await postExpense(page,'Synthetic budget meal','95.53')
  await nav(page,'Budgets & reserves')
  await page.getByRole('button',{name:'New budget'}).click()
  const dialog=page.getByRole('dialog',{name:'Monthly budget'})
  await dialog.getByLabel('Budget scope').selectOption('all')
  await dialog.getByLabel('Spending target (₹)').fill('200')
  await dialog.getByRole('button',{name:'Save',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.budget-row')).toContainText('₹95.53 of ₹200.00')
  await hold(page,'months')
  await page.getByRole('button',{name:'Show history'}).click()
  await waiting(page,'histories')
  await expect(budgetHistory(page)).not.toContainText('Spent ₹0.00',{timeout:1800})
  await expect(budgetHistory(page).getByText('Working out totals…')).toBeVisible()
  await finish(page,'fail','histories')
  await expect(budgetHistory(page).getByText('Synthetic budget history read failed.')).toBeVisible()
  await expect(budgetHistory(page)).not.toContainText('Spent ₹0.00')
  await budgetHistory(page).getByRole('button',{name:'Try again',exact:true}).click()
  await expect(budgetHistory(page)).toContainText('Spent ₹95.53 · Target ₹200.00')
})
