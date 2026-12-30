import { entryDescription } from './navigation'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

test.use({ serviceWorkers:'block' })
const formsChunk=/\/assets\/forms-[\w-]+\.js$/
const newEntry=(page:Page)=>page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first()

async function openSample(page:Page){
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

test('cold editor shows a cancellable loading dialog and then records exact money',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844})
  // Keep the browser idle callback pending so this exercises a genuine cold click.
  await page.addInitScript(()=>{
    window.requestIdleCallback=()=>1
    window.cancelIdleCallback=()=>undefined
  })
  let requests=0
  let release=()=>undefined as void
  const heldChunk=new Promise<void>(resolve=>{release=resolve})
  await page.route(formsChunk,async route=>{
    requests++
    await heldChunk
    await route.continue()
  })
  try{
    await openSample(page)
    expect(requests).toBe(0)
    await newEntry(page).click()
    await expect.poll(()=>requests).toBe(1)
    const loading=page.getByRole('dialog',{name:'Opening the form…',exact:true})
    await expect(loading).toBeVisible({timeout:3000})
    await expect(loading.getByRole('status')).toHaveText('Loading the editor…')
    await expect(loading.getByRole('button',{name:'Close dialog'})).toBeFocused()
    if(process.env.SPENDFOLIO_CAPTURE_EDITOR_LOADING==='1'){
      await page.screenshot({path:testInfo.outputPath('new-entry-loading-phone.jpg'),type:'jpeg',quality:88,animations:'disabled'})
    }
    await page.evaluate(()=>history.back())
    await expect(loading).toHaveCount(0)
    await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.spendfolioForm))).toBe(false)

    await newEntry(page).click()
    await expect(loading).toBeVisible()
    release()
    const form=page.getByRole('dialog',{name:'New entry',exact:true})
    await expect(loading).toHaveCount(0)
    await (await entryDescription(form)).fill('Synthetic first entry')
    await form.getByLabel('Full amount (₹)').fill('95.07')
    await form.getByLabel('Category',{exact:true}).selectOption('food')
    await form.locator('select[name=fund-account]').selectOption('main')
    await form.getByRole('button',{name:'Save ₹95.07',exact:true}).click()
    await expect(form).toHaveCount(0)
    const row=page.locator('.entry-row').filter({hasText:'Synthetic first entry'})
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('₹95.07')
    expect(requests).toBe(1)
  }finally{release()}
})

test('Today warms the editor only at idle; the first open shares the warmed module',async({page})=>{
  await page.addInitScript(()=>{
    let pending:IdleRequestCallback|undefined
    window.requestIdleCallback=callback=>{
      pending=callback
      document.documentElement.setAttribute('data-editor-idle','queued')
      return 1
    }
    window.cancelIdleCallback=()=>{
      pending=undefined
      document.documentElement.removeAttribute('data-editor-idle')
    }
    document.addEventListener('run-editor-idle',()=>{
      const callback=pending
      pending=undefined
      callback?.({didTimeout:false,timeRemaining:()=>50})
    })
  })
  let requests=0
  page.on('request',request=>{if(formsChunk.test(new URL(request.url()).pathname))requests++})
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-editor-idle','queued')
  expect(requests).toBe(0)
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-editor-idle','queued')
  expect(requests).toBe(0)

  const warmed=page.waitForResponse(response=>formsChunk.test(new URL(response.url()).pathname))
  await page.evaluate(()=>document.dispatchEvent(new Event('run-editor-idle')))
  expect((await warmed).ok()).toBe(true)
  await newEntry(page).click()
  await expect(page.getByRole('dialog',{name:'New entry',exact:true})).toBeVisible()
  expect(requests).toBe(1)
})

test('without an idle API Today uses a deferred warmup and cleans up a rejected speculative load',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'requestIdleCallback',{value:undefined}))
  const unhandled:string[]=[]
  page.on('pageerror',error=>unhandled.push(error.message))
  let attempts=0
  await page.route(formsChunk,async route=>{attempts++;await route.abort('failed')})
  await page.goto('./')
  await expect(page.getByRole('button',{name:'Explore with sample data'})).toBeVisible()
  expect(attempts).toBe(0)
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await expect.poll(()=>attempts).toBe(1)
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await expect(page.getByRole('region',{name:'This editor couldn’t open'})).toHaveCount(0)
  expect(unhandled).toEqual([])
  await newEntry(page).click()
  const failure=page.getByRole('region',{name:'This editor couldn’t open'})
  await expect(failure).toContainText('Unsaved text will be lost')
  await failure.getByRole('button',{name:'Close editor'}).click()
  await expect(failure).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.spendfolioForm))).toBe(false)
})
