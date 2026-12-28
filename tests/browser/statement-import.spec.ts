import { test,expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { nav } from './navigation'

const fixture=(name:string)=>fileURLToPath(new URL('../fixtures/statement-pdf/'+name+'.pdf',import.meta.url))
const upload=(page:Page,name:string)=>page.getByLabel('Credit card statement PDF').setInputFiles(fixture(name))
async function cards(page:Page){
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Credit cards')
  await expect(page.getByRole('heading',{name:'Statement imports'})).toBeVisible()
}
const open=async(page:Page,name:string)=>{
  await page.getByRole('button',{name:'Import PDF',exact:true}).click()
  await upload(page,name)
  await page.getByRole('button',{name:'Read PDF',exact:true}).click()
}
const preview=(page:Page)=>page.getByRole('dialog',{name:'Review statement PDF'})

test('reviewing, staging and reopening a PDF leaves the card and statement ledger unchanged',async({page})=>{
  await page.setViewportSize({width:360,height:800});await cards(page)
  const before=await page.getByRole('article',{name:'Latest card bill'}).innerText()
  await open(page,'native')
  const d=preview(page)
  await expect(d.getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await expect(d.getByRole('cell',{name:'Credit ₹20.00',exact:true})).toBeVisible()
  await expect(d.getByText('5 Nov 2026',{exact:false})).toContainText('12:15')
  await expect(d.locator('.import-summary > div').filter({hasText:'Printed total due'})).toContainText('₹102.29')
  await expect(d.getByText('19 Dec 2026',{exact:true})).toBeVisible()
  await expect(d.getByText('No independently printed movement totals were detected.')).toHaveCount(0)
  await expect(d.getByRole('button',{name:'Save for review'})).toBeDisabled()
  await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await d.getByRole('button',{name:'Save for review'}).click()
  await expect(page.getByRole('dialog',{name:'Saved statement import'})).toBeVisible()
  await page.getByRole('button',{name:'Done',exact:true}).click()
  await expect.poll(()=>page.getByRole('article',{name:'Latest card bill'}).innerText()).toBe(before)
  await expect(page.getByRole('button',{name:'Review import'})).toHaveCount(1)
  await open(page,'native');await expect(page.getByRole('dialog',{name:'Saved statement import'})).toBeVisible()
  await page.getByRole('button',{name:'Done',exact:true}).click()
  await expect(page.getByRole('button',{name:'Review import'})).toHaveCount(1)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('wrong PDF password is rejected and cleared; the correct password opens without saving',async({page})=>{
  await cards(page);await open(page,'protected')
  const password=page.getByLabel('PDF password',{exact:true})
  await expect(password).toBeVisible()
  await password.fill('wrong')
  await page.getByRole('button',{name:'Open with password'}).click()
  await expect(page.getByRole('alert')).toContainText('That password did not open')
  await expect(password).toHaveValue('')
  await password.fill('test PDF passphrase')
  await page.getByRole('button',{name:'Open with password'}).click()
  await expect(preview(page).getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await expect(page.getByLabel('PDF password',{exact:true})).toHaveCount(0)
  await preview(page).getByRole('button',{name:'Close dialog'}).click()
  await expect(page.getByRole('button',{name:'Review import'})).toHaveCount(0)
})

test('installed assets read a scanned statement offline without sending document contents',async({page,context,baseURL})=>{
  test.setTimeout(120_000)
  const external:string[]=[]
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==new URL(baseURL!).origin){external.push(url.origin);return route.abort()}
    return route.continue()
  })
  await cards(page)
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Credit cards')
  await open(page,'scan')
  const d=preview(page)
  await expect(d.getByText('1 read as scans',{exact:false})).toBeVisible({timeout:65_000})
  await expect(d.getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await expect(d.getByRole('cell',{name:'Credit ₹20.00',exact:true})).toBeVisible()
  expect(external).toEqual([])
})

test('invalid input and a canceled PDF leave no draft and a later scan result cannot replace the next review',async({page})=>{
  await cards(page)
  await page.getByRole('button',{name:'Import PDF',exact:true}).click()
  await page.getByLabel('Credit card statement PDF').setInputFiles({name:'not-a-statement.pdf',mimeType:'application/pdf',buffer:Buffer.from('this is not a PDF')})
  await page.getByRole('button',{name:'Read PDF',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('not a readable PDF')
  await upload(page,'scan')
  await page.getByRole('button',{name:'Read PDF',exact:true}).click()
  await page.getByRole('button',{name:'Cancel reading',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('Import canceled')
  await expect(page.getByRole('button',{name:'Review import'})).toHaveCount(0)
  await upload(page,'native')
  await page.getByRole('button',{name:'Read PDF',exact:true}).click()
  await expect(preview(page).getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await expect(preview(page).getByText('read as scans',{exact:false})).toHaveCount(0)
})
