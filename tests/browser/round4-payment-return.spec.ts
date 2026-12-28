import { test, expect } from '@playwright/test'
import type { Locator, Page, BrowserContext } from '@playwright/test'
import { nav } from './navigation'

import { hdfcFixture } from '../support/hdfc-fixture'

const phrase='entirely fictional financial quality test passphrase'
const modal = (page:Page,name:string)=>page.getByRole('dialog',{name})
const button = (scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const preview = (page:Page)=>modal(page,'Review statement PDF')
const saved = (page:Page)=>modal(page,'Saved statement import')
const position = (page:Page)=>page.getByRole('region',{name:'Current card position'})
const input = (scope:Page|Locator,name:string)=>scope.getByLabel(name,{exact:true})
async function unlock(page:Page,create=false) {
  await input(page,'Vault passphrase').fill(phrase)
  if(create) await input(page,'Confirm passphrase').fill(phrase)
  await button(page,create?'Create private vault':'Unlock vault').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
async function account(page:Page,name:string,type:'bank'|'card',amount:string,first:boolean) {
  await button(page,first?'Add an account':type==='card'?'New card':'New account').click()
  const d=modal(page,'Account')
  await input(d,'Name').fill(name)
  await d.getByLabel('Account type').selectOption(type)
  await d.getByLabel('Opening balance (₹)').fill(amount)
  await d.getByLabel('Opening balance date').fill('2026-09-30')
  await input(d,'Time').fill('10:00')
  if(type==='card') await d.getByLabel('Credit limit (₹)').fill('15000')
  await button(d,'Save').click()
  await expect(d).toHaveCount(0)
}
async function prepare(page:Page,context:BrowserContext,bank=false) {
  await page.setViewportSize({width:390,height:844})
  await page.goto('./'); await unlock(page,true)
  if(bank) await account(page,'Fictional bank','bank','3000',true)
  await nav(page,'Credit cards')
  await account(page,'Fictional card','card','0',false)
  await expect(page.getByRole('heading',{name:'Statement imports'})).toBeVisible()
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
}
async function read(page:Page,file:ReturnType<typeof hdfcFixture>) {
  await button(page,'Import PDF').click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(file)
  await button(page,'Read PDF').click()
}
async function saveReview(page:Page) {
  const d=preview(page)
  await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(d,'Save for review').click()
}
async function confirmCycle(page:Page) {
  const d=saved(page)
  await d.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(d,'Confirm cycle').click()
  await expect(d.getByRole('heading',{name:'Review transactions'})).toBeVisible()
}
async function reviewPost(page:Page,index:number,kind:string,amount:string) {
  const d=saved(page), row=d.getByRole('button',{name:new RegExp('^Review row '+index+':')})
  await row.click();await button(d,'Record new').click()
  const type=d.getByLabel('Posting type')
  if(kind==='refund') expect(await type.locator('option[value=payment]').count()).toBe(0)
  await type.selectOption(kind)
  if(kind==='purchase') await input(d,'Category').selectOption('food')
  if(kind==='payment') await input(d,'Paid from 1').selectOption({label:'Fictional bank'})
  if(kind==='refund') {
    const original=d.getByLabel('Original purchase')
    await expect(original.locator('option',{hasText:/FICTIONAL PHONE SHOP/})).toHaveCount(1)
    const id=await original.locator('option',{hasText:/FICTIONAL PHONE SHOP/}).getAttribute('value')
    await original.selectOption(id!)
  }
  await d.getByLabel('I checked the type, date, time and amount.',{exact:false}).check()
  await button(d,'Post ₹'+amount).click()
  await expect(row).toContainText('Posted')
}

test('native HDFC auto-debit return stays unresolved offline without creating spending or green reconciliation',async({page,context})=>{
  await prepare(page,context,true)
  const file=hdfcFixture('fictional-auto-debit-return','01/11/2026','30/11/2026','19/12/2026',[
    ['05/11/2026 12:00','FICTIONAL PHONE SHOP','INR 1,000.00 DR'],
    ['06/11/2026 12:01','PAYMENT RECEIVED','INR 400.00 CR'],
    ['07/11/2026 12:02','AUTO-DEBIT RETURN','INR 400.00 DR'],
  ],'1,000.00','1,400.00','400.00')
  await read(page,file)
  const debit=preview(page).getByRole('row',{name:/AUTO-DEBIT RETURN/})
  await expect(debit).toContainText('Charge · type unconfirmed')
  await expect(debit).toContainText('Charge ₹400.00')
  await saveReview(page);await confirmCycle(page)
  await reviewPost(page,1,'purchase','1,000.00')
  await reviewPost(page,2,'payment','400.00')
  const d=saved(page)
  await d.getByRole('button',{name:/^Review row 3:.*AUTO-DEBIT RETURN/}).click()
  await expect(d.getByText('Possible reversed card payment',{exact:true})).toBeVisible()
  await expect(button(d,'Record new')).toHaveCount(0)
  await expect(button(d,'Link existing')).toHaveCount(0)
  await expect(d.getByLabel('Posting type')).toHaveCount(0)
  await expect(button(d,'Record statement bill')).toHaveCount(0)
  await expect(d.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2')
  await expect(d.getByText('Reconciled',{exact:true})).toHaveCount(0)
  await button(d,'Done').click()
  await expect(position(page)).toContainText('₹600.00')
  await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
  await expect(page.getByRole('group',{name:'Your net card spending',exact:true})).toContainText('₹1,000.00')
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹400.00')
  await nav(page,'Accounts')
  await expect(page.getByRole('listitem').filter({hasText:'Fictional bank'})).toContainText('₹2,600.00')
})

test('offline HDFC review links an actual ₹250 return fee but leaves the ₹400 NACH principal unresolved through encrypted restore',async({page,context,baseURL},testInfo)=>{
  const external:string[]=[],errors:string[]=[]
  context.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(new URL(baseURL!).origin+'/'))external.push(r.url())})
  page.on('pageerror',e=>errors.push(e.message))
  await prepare(page,context,true)
  // This was recorded separately from the source and must not be posted twice.
  await button(page,'New entry').click()
  const entry=modal(page,'New entry')
  await input(entry,'Full amount (₹)').fill('250')
  await input(entry,'Description').fill('Fictional returned debit fee')
  await input(entry,'Date').fill('2026-11-08')
  await input(entry,'Time').fill('12:03')
  await input(entry,'Category').selectOption('fees')
  await entry.locator('select[name=fund-account]').selectOption({label:'Fictional card · Credit card'})
  await entry.getByRole('button',{name:/^Save ₹/}).click()
  await expect(entry).toHaveCount(0)
  await nav(page,'Credit cards')
  const file=hdfcFixture('fictional-nach-principal-and-fee','01/11/2026','30/11/2026','19/12/2026',[
    ['05/11/2026 12:00','FICTIONAL PHONE SHOP','INR 1,000.00 DR'],
    ['06/11/2026 12:01','PAYMENT RECEIVED','INR 400.00 CR'],
    ['07/11/2026 12:02','NACH RETURN','INR 400.00 DR'],
    ['08/11/2026 12:03','AUTO-DEBIT RETURN FEE','INR 250.00 DR'],
  ],'1,250.00','1,650.00','400.00')
  await read(page,file)
  const source=preview(page)
  await expect(source.getByRole('row',{name:/NACH RETURN/})).toContainText('Charge · type unconfirmed')
  await expect(source.getByRole('row',{name:/NACH RETURN/})).toContainText('Charge ₹400.00')
  await expect(source.getByRole('row',{name:/AUTO-DEBIT RETURN FEE/})).toContainText('Fee or interest')
  await expect(source.getByRole('row',{name:/AUTO-DEBIT RETURN FEE/})).toContainText('Charge ₹250.00')
  await saveReview(page);await confirmCycle(page)
  await reviewPost(page,1,'purchase','1,000.00')
  await reviewPost(page,2,'payment','400.00')
  const d=saved(page),returned=d.getByRole('button',{name:/^Review row 3:.*NACH RETURN/})
  await returned.click()
  await expect(d.getByText('Possible reversed card payment',{exact:true})).toBeVisible()
  await expect(button(d,'Record new')).toHaveCount(0)
  await expect(button(d,'Link existing')).toHaveCount(0)
  const fee=d.getByRole('button',{name:/^Review row 4:.*AUTO-DEBIT RETURN FEE/})
  await fee.click()
  await expect(d.getByText('Possible reversed card payment',{exact:true})).toHaveCount(0)
  await expect(d.getByRole('group',{name:'Possible match'})).toBeVisible()
  await d.getByRole('radio',{name:/Fictional returned debit fee/}).check()
  await expect(button(d,'Link selected movement')).toBeDisabled()
  await d.getByLabel('I checked that this ledger movement',{exact:false}).check()
  await button(d,'Link selected movement').click()
  await expect(fee).toContainText('Linked')

  const checkReview=async()=>{
    await expect(d.getByRole('progressbar')).toHaveAttribute('aria-valuenow','3')
    await expect(d.getByText('Reconciled',{exact:true})).toHaveCount(0)
    await expect(button(d,'Record statement bill')).toHaveCount(0)
    await expect(d.locator('.review-meters > div').filter({hasText:'Printed total due'})).toContainText('₹1,250.00')
    await expect(d.locator('.review-meters > div').filter({hasText:'Ledger due at close'})).toContainText('₹850.00')
  }
  await checkReview()
  await button(d,'Done').click()
  await expect(position(page)).toContainText('₹850.00')
  await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
  const spending=page.getByRole('group',{name:'Your net card spending',exact:true})
  await expect(spending).toContainText('₹1,250.00')
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹400.00')
  await page.getByText('Activity filters',{exact:true}).click()
  await page.getByLabel('Only postings from fully reconciled reviews').check()
  await expect(spending).not.toContainText('₹1,250.00')
  await nav(page,'Accounts')
  await expect(page.getByRole('listitem').filter({hasText:'Fictional bank'})).toContainText('₹2,600.00')

  await nav(page,'Settings')
  const savedFile=page.waitForEvent('download')
  await button(page,'Export encrypted backup').click()
  const path=testInfo.outputPath('return-and-fee.spendfolio')
  await (await savedFile).saveAs(path)
  await button(page,'Restore').click()
  const restore=modal(page,'Restore encrypted backup')
  await input(restore,'Backup file').setInputFiles(path)
  await input(restore,'Backup passphrase').fill(phrase)
  await restore.getByLabel('Replace the current vault after verification').check()
  await button(restore,'Verify & restore').click()
  await expect(restore).toHaveCount(0)
  await page.reload();await unlock(page)
  await nav(page,'Credit cards')
  await button(page,'Review import').click()
  await checkReview()
  await expect(fee).toContainText('Linked')
  await returned.click()
  await expect(d.getByText('Possible reversed card payment',{exact:true})).toBeVisible()
  expect(external).toEqual([])
  expect(errors).toEqual([])
})
