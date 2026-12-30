import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { nav, entryDescription } from './navigation'

const pdf=fileURLToPath(new URL('../fixtures/statement-pdf/reconciliation.pdf',import.meta.url))
const phrase='fictional notice test vault passphrase'
const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const review=(page:Page)=>page.getByRole('dialog',{name:'Saved statement import'})
const feedback=(page:Page)=>review(page).locator('.statement-feedback [role=status]')
const appFeedback=(page:Page)=>page.locator('.app-save-status')
const meter=(page:Page,label:string)=>review(page).locator('.review-meters > div').filter({hasText:label}).locator('dd')

async function openAccount(page:Page,name:string,kind:'bank'|'card',opening:string){
  await button(page,kind==='bank'?'Add an account':'New card').click()
  const dialog=page.getByRole('dialog',{name:'Account'})
  await dialog.getByLabel('Name',{exact:true}).fill(name)
  await dialog.getByLabel('Account type').selectOption(kind)
  await dialog.getByLabel('Opening balance (₹)').fill(opening)
  await dialog.getByLabel('Opening balance date').fill('2026-10-31')
  await dialog.getByLabel('Time',{exact:true}).fill('12:00')
  if(kind==='card')await dialog.getByLabel('Credit limit (₹)').fill('25000')
  await button(dialog,'Save').click()
  await expect(dialog).toHaveCount(0)
}

async function readPdf(page:Page){
  await button(page,'Import PDF').click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(pdf)
  await button(page,'Read PDF').click()
}

test('confirmed statement actions remain visible and are only announced within the active review',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:620})
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
  await page.goto('./')
  await page.getByLabel('Vault passphrase',{exact:true}).fill(phrase)
  await page.getByLabel('Confirm passphrase').fill(phrase)
  await button(page,'Create private vault').click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
  await openAccount(page,'Fictional bank','bank','3000')
  await nav(page,'Credit cards')
  await openAccount(page,'Fictional card','card','-234.50')

  await button(page,'New entry').click()
  const entry=page.getByRole('dialog',{name:'New entry'})
  await entry.getByLabel('Full amount (₹)').fill('180.25')
  await (await entryDescription(entry)).fill('FICTIONAL COFFEE SHOP')
  await entry.getByLabel('Date',{exact:true}).fill('2026-11-05')
  await entry.getByLabel('Time',{exact:true}).fill('12:15')
  await entry.getByLabel('Category',{exact:true}).selectOption('food')
  await entry.locator('select[name=fund-account]').selectOption({label:'Fictional card · Credit card'})
  await button(entry,'Save ₹180.25').click()
  await expect(entry).toHaveCount(0)

  await readPdf(page)
  const preview=page.getByRole('dialog',{name:'Review statement PDF'})
  await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(preview,'Save for review').click()
  const dialog=review(page)
  await expect(dialog.getByRole('heading',{name:'Confirm billing dates'})).toBeVisible()
  const firstNotice=await feedback(page).allTextContents()
  await dialog.getByLabel('Cycle starts',{exact:true}).fill('2026-11-01')
  await dialog.getByLabel('Cycle closes',{exact:true}).fill('2026-11-30')
  await dialog.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(dialog,'Confirm cycle').click()
  await expect(dialog.getByRole('heading',{name:'Review transactions'})).toBeVisible()

  const printed='₹645.37',closing='₹414.75'
  await expect(meter(page,'Printed total due')).toHaveText(printed)
  await expect(meter(page,'Ledger due at close')).toHaveText(closing)
  const firstRow=dialog.getByRole('button',{name:/^Review row 1:/})
  await firstRow.click()
  await dialog.getByRole('radio',{name:/FICTIONAL COFFEE SHOP/}).check()
  await dialog.getByLabel('I checked that this ledger movement',{exact:false}).check()
  const link=button(dialog,'Link selected movement')
  await page.evaluate(()=>{
    const nativePut=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='documents'&&this.transaction.mode==='readwrite'){
        IDBObjectStore.prototype.put=nativePut
        throw new DOMException('Synthetic disk is full','QuotaExceededError')
      }
      return nativePut.call(this,value,key)
    }
  })
  await link.click()
  const writeError=dialog.locator('.statement-feedback').getByRole('alert')
  await expect(writeError).toContainText('Nothing was saved.')
  await expect(writeError).toBeInViewport()
  await expect(feedback(page)).toBeEmpty()
  await expect(meter(page,'Ledger due at close')).toHaveText(closing)
  await expect(firstRow).not.toContainText('Linked')
  await expect(link).toBeEnabled()
  await link.click()
  await expect(firstRow).toContainText('Linked')
  await expect(writeError).toHaveCount(0)
  await expect(feedback(page)).toHaveText('Statement row linked. No money moved.',{timeout:2500})
  await expect(feedback(page)).toBeInViewport()
  expect(firstNotice).toEqual(['Statement saved for review. No transactions posted.'])
  await expect(appFeedback(page)).toBeEmpty()
  await expect(meter(page,'Printed total due')).toHaveText(printed)
  await expect(meter(page,'Ledger due at close')).toHaveText(closing)
  await page.screenshot({path:testInfo.outputPath('statement-link-notice-phone.jpg'),quality:89,animations:'disabled'})

  await button(dialog,'Done').click()
  await readPdf(page)
  await expect(feedback(page)).toHaveText('This PDF is already saved. Opened its existing review.')
  await expect(appFeedback(page)).toBeEmpty()
  await expect(meter(page,'Ledger due at close')).toHaveText(closing)
  await expect(dialog.getByRole('button',{name:/^Review row 1:/})).toContainText('Linked')
})

test('ordinary feedback keeps a mounted live region and gives longer copy more time',async({page})=>{
  await page.clock.install({time:new Date('2026-12-22T12:00:00+05:30')})
  await page.goto('./')
  await button(page,'Explore with sample data').click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
  const region=appFeedback(page)
  await expect(region).toHaveAttribute('role','status')
  await expect(region).toBeEmpty()
  const sameRegion=await region.elementHandle()
  await nav(page,'Activity')
  await page.locator('.entry-row').filter({hasText:'Farmers’ market'}).first().click()
  await button(page,'Delete').click()
  const confirm=page.getByRole('dialog',{name:'Delete this entry?'})
  await button(confirm,'Delete entry').click()
  await expect(region).toHaveText('Entry deleted. You can restore it from the end of Activity.')
  await page.clock.runFor(4_000)
  await expect(region).toContainText('Entry deleted.')
  await page.clock.runFor(10_000)
  await expect(region).toBeEmpty()
  expect(await region.evaluate((element,initial)=>element===initial,sameRegion)).toBe(true)
})
