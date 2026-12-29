import { expect, test } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { nav } from './navigation'

test.use({ serviceWorkers:'block' })
const privateFault='Synthetic private crash detail'
const screenTitle='This screen couldn’t open'
const editorTitle='This editor couldn’t open'

async function sample(page:Page,width=390){
  await page.setViewportSize({width,height:900})
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
async function capture(page:Page,testInfo:TestInfo,name:string){
  if(process.env.SPENDFOLIO_CAPTURE_RECOVERY!=='1')return
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:testInfo.outputPath(name+'.jpg'),type:'jpeg',quality:90,animations:'disabled'})
}
const recovery=(page:Page,title:string)=>page.getByRole('region',{name:title,exact:true})
const newEntry=(page:Page)=>page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first()

test('a throwing analytics view retries only its screen; navigation and exact money stay intact',async({page},testInfo)=>{
  let instrumented=false
  const disclosed:string[]=[]
  page.on('console',message=>{if(message.text().includes(privateFault))disclosed.push(message.text())})
  page.on('pageerror',error=>{if(error.message.includes(privateFault))disclosed.push(error.message)})
  await page.route(/\/assets\/card-analytics-[\w-]+\.js$/,async route=>{
    const response=await route.fetch()
    const body=await response.text()
    // Replace only the default component inside Vite's module namespace,
    // not the independently packaged read-only analytics data module.
    const replacement=body.replace(/default:([$\w]+)\},Symbol\.toStringTag,\{value:"Module"\}/,(_match,view:string)=>
      'default:function(props){if(document.documentElement.dataset.failAnalytics==="yes")throw new Error('+JSON.stringify(privateFault)+');return '+view+'(props)}},Symbol.toStringTag,{value:"Module"}')
    instrumented ||= replacement!==body
    await route.fulfill({response,body:replacement})
  })
  await sample(page,1440)
  await page.evaluate(()=>{document.documentElement.dataset.failAnalytics='yes'})
  await nav(page,'Card analytics')
  const failure=recovery(page,screenTitle)
  await expect(failure).toBeVisible({timeout:4000})
  expect(instrumented).toBe(true)
  await expect(failure).not.toContainText(privateFault)
  await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible()
  await capture(page,testInfo,'screen-recovery-desktop')
  await page.evaluate(()=>{delete document.documentElement.dataset.failAnalytics})
  await failure.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Card analytics',exact:true})).toBeVisible()
  await expect(failure).toHaveCount(0)
  await nav(page,'Activity')
  await expect(page.locator('.entry-row').filter({hasText:'Farmers’ market'})).toContainText('₹1,245.00')
  // Navigation resets a failed screen's boundary rather than retaining its error.
  await page.evaluate(()=>{document.documentElement.dataset.failAnalytics='yes'})
  await nav(page,'Card analytics')
  await expect(failure).toBeVisible()
  await failure.getByRole('button',{name:'Go to Today',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Exit sample workspace'}).click()
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
  expect(disclosed).toEqual([])
})

test('a failed analytics chunk warns before explicit reload or leaves the screen without reloading',async({page})=>{
  let blocked=0,documents=0
  let fail=true
  page.on('request',request=>{if(request.resourceType()==='document')documents++})
  await page.route(/\/assets\/card-analytics-[\w-]+\.js$/,async route=>{
    if(fail){blocked++;await route.abort('failed')}
    else await route.continue()
  })
  await sample(page)
  await nav(page,'Card analytics')
  const failure=recovery(page,screenTitle)
  await expect(failure).toBeVisible({timeout:4000})
  expect(blocked).toBeGreaterThan(0)
  await expect(failure).toContainText('Unsaved text will be lost')
  await expect(page.getByRole('navigation',{name:'Quick navigation'})).toBeVisible()
  await failure.getByRole('button',{name:'Go to Today',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  expect(documents).toBe(1)
  await nav(page,'Card analytics')
  await expect(failure).toBeVisible()
  fail=false
  await failure.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
  expect(documents).toBe(2)
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Card analytics')
  await expect(page.getByRole('heading',{name:'Card analytics',exact:true})).toBeVisible()
})

test('a failed form chunk leaves the phone menu usable and closing clears the form history',async({page},testInfo)=>{
  let blocked=0
  await page.route(/\/assets\/forms-[\w-]+\.js$/,async route=>{blocked++;await route.abort('failed')})
  await sample(page)
  await newEntry(page).click()
  const failure=recovery(page,editorTitle)
  await expect(failure).toBeVisible({timeout:4000})
  expect(blocked).toBeGreaterThan(0)
  await expect(failure).toContainText('Unsaved text will be lost')
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await capture(page,testInfo,'form-recovery-phone')
  await failure.getByRole('button',{name:'Close editor',exact:true}).click()
  await expect(failure).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>!!history.state?.spendfolioForm)).toBe(false)
  await nav(page,'Activity')
  await expect(page.locator('.entry-row').filter({hasText:'Farmers’ market'})).toContainText('₹1,245.00')
  await page.getByRole('button',{name:'More sections',exact:true}).filter({visible:true}).click()
  await page.getByRole('dialog',{name:'All tools'}).getByRole('button',{name:'Exit sample',exact:true}).click()
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
})

test('a detail render failure closes safely or remounts exactly the same entry',async({page})=>{
  await page.addInitScript(privateFault=>{
    const show=HTMLDialogElement.prototype.showModal
    HTMLDialogElement.prototype.showModal=function(){
      if(this.classList.contains('detail-modal')&&document.documentElement.dataset.failDetail==='yes')throw new Error(privateFault)
      show.call(this)
    }
  },privateFault)
  await sample(page)
  await nav(page,'Activity')
  const row=page.locator('.entry-row').filter({hasText:'Farmers’ market'})
  await expect(row).toContainText('₹1,245.00')
  await page.evaluate(()=>{document.documentElement.dataset.failDetail='yes'})
  await row.click()
  const failure=recovery(page,editorTitle)
  await expect(failure).toBeVisible({timeout:4000})
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.evaluate(()=>{delete document.documentElement.dataset.failDetail})
  await failure.getByRole('button',{name:'Try again',exact:true}).click()
  const detail=page.getByRole('dialog',{name:'Farmers’ market'})
  await expect(detail).toContainText('₹1,245.00')
  await detail.getByRole('button',{name:'Close dialog'}).click()
  await expect(detail).toHaveCount(0)
  await expect(row).toContainText('₹1,245.00')
})

test('a failed Vault screen preserves the actual Lock action on a synthetic private vault',async({page})=>{
  await page.addInitScript(privateFault=>{
    const match=window.matchMedia.bind(window)
    window.matchMedia=query=>{
      if(query.startsWith('(display-mode:')&&document.documentElement.dataset.failVault==='yes')throw new Error(privateFault)
      return match(query)
    }
  },privateFault)
  await page.setViewportSize({width:1440,height:900})
  await page.goto('./')
  const passphrase='a completely synthetic crash test phrase'
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByLabel('Confirm passphrase',{exact:true}).fill(passphrase)
  await page.getByRole('button',{name:'Create private vault',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await page.evaluate(()=>{document.documentElement.dataset.failVault='yes'})
  await nav(page,'Vault')
  await expect(recovery(page,screenTitle)).toBeVisible({timeout:4000})
  await page.getByRole('button',{name:'Lock vault',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Spendfolio is locked'})).toBeVisible()
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByRole('button',{name:'Unlock vault',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
})

test('root crash offers a local reload while hiding private exception details',async({page})=>{
  await page.addInitScript(privateFault=>{
    if(!sessionStorage.getItem('synthetic-root-fault-seen')){
      sessionStorage.setItem('synthetic-root-fault-seen','yes')
      Object.defineProperty(window,'visualViewport',{configurable:true,get(){throw new Error(privateFault)}})
    }
  },privateFault)
  await page.goto('./')
  const failure=recovery(page,'Spendfolio couldn’t open')
  await expect(failure).toBeVisible({timeout:4000})
  await expect(failure).not.toContainText(privateFault)
  await expect(failure).toContainText('Unsaved text will be lost')
  await failure.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
})
