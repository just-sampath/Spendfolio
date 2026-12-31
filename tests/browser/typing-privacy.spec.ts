import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { nav, entryDescription } from './navigation'

const phrase='invented typing privacy test passphrase'
const tag='synthetic-typing-tag'
const merchant='Fictional Corner Shop'
const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})

async function privateRequests(context:BrowserContext,baseURL:string){
  const origin=new URL(baseURL).origin
  const external:string[]=[]
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin)return route.continue()
    external.push(url.origin)
    return route.abort()
  })
  return external
}

async function createVault(page:Page){
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
  await page.goto('./')
  const password=page.getByLabel('Vault passphrase',{exact:true})
  const confirmation=page.getByLabel('Confirm passphrase',{exact:true})
  await expect(password).toHaveAttribute('autocomplete','new-password')
  await expect(confirmation).toHaveAttribute('autocomplete','new-password')
  await password.fill(phrase)
  await confirmation.fill(phrase)
  await button(page,'Create private vault').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

async function account(page:Page,name:string,card=false){
  if(card)await nav(page,'Credit cards')
  await button(page,card?'New card':'Add an account').click()
  const dialog=page.getByRole('dialog',{name:'Account',exact:true})
  await expect(dialog.locator('form')).toHaveAttribute('autocomplete','off')
  await dialog.getByLabel('Name',{exact:true}).fill(name)
  await dialog.getByLabel('Account type').selectOption(card?'card':'bank')
  await dialog.getByLabel('Institution (optional)').fill('Fictional Finance')
  await dialog.getByLabel('Last four digits (optional)').fill('1007')
  await dialog.getByLabel('Opening balance (₹)').fill(card?'-234.50':'1000.00')
  await dialog.getByLabel('Opening balance date').fill('2026-10-31')
  await dialog.getByLabel('Time',{exact:true}).fill('09:15')
  if(card)await dialog.getByLabel('Credit limit (₹)').fill('10000.00')
  await button(dialog,'Save').click()
  await expect(dialog).toHaveCount(0)
}

async function fillPurchase(page:Page,name:string,amount:string){
  await button(page,'New entry').click()
  const dialog=page.getByRole('dialog',{name:'New entry',exact:true})
  await expect(dialog.locator('form')).toHaveAttribute('autocomplete','off')
  await dialog.getByLabel('Full amount (₹)').fill(amount)
  await (await entryDescription(dialog)).fill(name)
  await dialog.getByLabel('Category',{exact:true}).selectOption('food')
  await dialog.locator('select[name=fund-account]').selectOption({label:'Fictional bank · Bank account'})
  await dialog.locator('summary').filter({hasText:/^Merchant, tags/}).click()
  const tags=dialog.getByLabel('Tags, separated by commas',{exact:true})
  // A fresh field stays blank; the on-device datalist, not browser history, provides suggestions.
  await expect(tags).toHaveValue('')
  await expect(tags).toHaveAttribute('list','known-tags')
  await expect(dialog.getByLabel('Merchant',{exact:true})).toHaveAttribute('list','known-merchants')
  return {dialog,tags}
}

test('typing privacy hints preserve the vault, app suggestions and two exact purchase saves',async({page,context,baseURL})=>{
  const external=await privateRequests(context,baseURL!)
  await page.setViewportSize({width:390,height:844})
  await createVault(page)
  await expect(page.locator('html')).toHaveAttribute('translate','no')
  await expect(page.locator('meta[name=google]')).toHaveAttribute('content','notranslate')
  await account(page,'Fictional bank')

  const first=await fillPurchase(page,'Fictional tea purchase','15.01')
  await first.tags.fill(tag)
  await first.dialog.getByLabel('Merchant',{exact:true}).fill(merchant)
  await first.dialog.getByLabel('Note (optional)').fill('Invented purchase note')
  await button(first.dialog,'Save ₹15.01').click()
  await expect(first.dialog).toHaveCount(0)

  const second=await fillPurchase(page,'Fictional coffee purchase','20.09')
  const choices=await second.tags.evaluate(input=>Array.from((input as HTMLInputElement).list!.options,option=>option.value))
  expect(choices).toContain(tag)
  await expect(second.dialog.locator('#known-merchants option')).toHaveAttribute('value',merchant)
  await second.tags.fill(tag)
  await button(second.dialog,'Save ₹20.09').click()
  await expect(second.dialog).toHaveCount(0)

  await nav(page,'Activity')
  const search=page.getByRole('textbox',{name:'Search entries'})
  await expect(search).toHaveAttribute('autocomplete','off')
  await page.getByText('Merchant, tag, dates and report scope',{exact:true}).click()
  const exact=page.getByLabel('Exact tag',{exact:true})
  await expect(exact).toHaveAttribute('autocomplete','off')
  await exact.fill(tag)
  for(const [name,amount] of [['Fictional tea purchase','₹15.01'],['Fictional coffee purchase','₹20.09']]){
    const row=page.locator('.entry-row').filter({hasText:name})
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(amount)
  }
  await button(page,'Batch entry').click()
  await expect(page.getByRole('dialog',{name:'Batch manual entry'}).locator('form')).toHaveAttribute('autocomplete','off')
  expect(external).toEqual([])
})

test('statement typing hints cover import and editable review forms without posting a draft',async({page,context,baseURL})=>{
  const external=await privateRequests(context,baseURL!)
  await createVault(page)
  await account(page,'Fictional bank')
  await account(page,'Fictional card',true)
  await button(page,'Import PDF').click()
  const reader=page.getByRole('dialog',{name:'Import credit card PDF'})
  await expect(reader.locator('form')).toHaveAttribute('autocomplete','off')
  await reader.getByLabel('Credit card statement PDF').setInputFiles(fileURLToPath(new URL('../fixtures/statement-pdf/reconciliation.pdf',import.meta.url)))
  await button(reader,'Read PDF').click()
  const preview=page.getByRole('dialog',{name:'Review statement PDF'})
  await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(preview,'Save for review').click()
  const review=page.getByRole('dialog',{name:'Saved statement import'})
  await expect(review.locator('.review-cycle-form')).toHaveAttribute('autocomplete','off')
  await review.getByLabel('Cycle starts',{exact:true}).fill('2026-11-01')
  await review.getByLabel('Cycle closes',{exact:true}).fill('2026-11-30')
  await review.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(review,'Confirm cycle').click()
  await expect(review.getByRole('heading',{name:'Review transactions'})).toBeVisible()
  await review.getByRole('button',{name:/^Review row 2:/}).click()
  await button(review,'Set aside').click()
  await expect(review.locator('.review-later')).toHaveAttribute('autocomplete','off')
  await review.getByLabel('Reason',{exact:true}).fill('Invented review draft')
  await button(review,'Record new').click()
  await expect(review.locator('.review-post-form')).toHaveAttribute('autocomplete','off')
  await review.getByRole('button',{name:/^Add missing \(/}).click()
  const bulk=page.getByRole('dialog',{name:/^Add \d+ missing entr/})
  await expect(bulk.locator('form')).toHaveAttribute('autocomplete','off')
  await page.keyboard.press('Escape')
  await expect(bulk).toHaveCount(0)
  await expect(review.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await expect(review.locator('.review-meters > div').filter({hasText:'Ledger due at close'}).locator('dd')).toHaveText('₹234.50')
  await expect(review.locator('.review-meters > div').filter({hasText:'Printed total due'}).locator('dd')).toHaveText('₹645.37')
  expect(external).toEqual([])
})
