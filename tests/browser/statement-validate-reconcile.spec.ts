import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { hdfcFixture, statementPdf } from '../support/hdfc-fixture'
import { nav } from './navigation'

const phrase='entirely fictional private statement verification'
const review=(page:Page)=>page.getByRole('dialog',{name:'Saved statement import'})
const viewportCases=[
  {name:'compact-phone',width:390,height:844,stacked:true},
  {name:'large-phone',width:440,height:940,stacked:true},
  {name:'portrait-tablet',width:800,height:1280,stacked:false},
  {name:'landscape-tablet',width:1280,height:800,stacked:false},
  {name:'laptop',width:1366,height:768,stacked:false},
  {name:'desktop',width:1920,height:1080,stacked:false},
]
async function book(page:Page,opening={amount:'0',day:'2026-10-31'}){
  await page.goto('./')
  await page.getByLabel('Vault passphrase',{exact:true}).fill(phrase)
  await page.getByLabel('Confirm passphrase').fill(phrase)
  await page.getByRole('button',{name:'Create private vault'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
  await page.getByRole('button',{name:'Add an account',exact:true}).click()
  let d=page.getByRole('dialog',{name:'Account'})
  await d.getByLabel('Name',{exact:true}).fill('Fictional bank')
  await d.getByLabel('Account type').selectOption('bank')
  await d.getByLabel('Opening balance (₹)').fill('5000')
  await d.getByLabel('Opening balance date').fill('2026-10-31')
  await d.getByLabel('Time',{exact:true}).fill('12:00')
  await d.getByRole('button',{name:'Save',exact:true}).click()
  await expect(d).toHaveCount(0)
  await nav(page,'Credit cards')
  await page.getByRole('button',{name:'New card',exact:true}).click()
  d=page.getByRole('dialog',{name:'Account'})
  await d.getByLabel('Name',{exact:true}).fill('Fictional test card')
  await d.getByLabel('Credit limit (₹)').fill('30000')
  await d.getByLabel('Opening balance (₹)').fill(opening.amount)
  await d.getByLabel('Opening balance date').fill(opening.day)
  await d.getByLabel('Time',{exact:true}).fill('12:00')
  await d.getByRole('button',{name:'Save',exact:true}).click()
  await expect(d).toHaveCount(0)
}
async function purchase(page:Page,label:string,amount:string,day:string,time='14:12'){
  await page.getByRole('button',{name:'New entry',exact:true}).click()
  const d=page.getByRole('dialog',{name:'New entry'})
  await d.getByLabel('Full amount (₹)').fill(amount)
  await d.getByLabel('Description',{exact:true}).fill(label)
  await d.getByLabel('Date',{exact:true}).fill(day)
  await d.getByLabel('Time',{exact:true}).fill(time)
  await d.getByLabel('Category',{exact:true}).selectOption('food')
  await d.locator('select[name=fund-account]').selectOption({label:'Fictional test card · Credit card'})
  await d.getByRole('button',{name:/^Save ₹/}).click()
  await expect(d).toHaveCount(0)
}
async function importSource(page:Page,source:ReturnType<typeof hdfcFixture>){
  await page.getByRole('button',{name:'Import PDF',exact:true}).click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(source)
  await page.getByRole('button',{name:'Read PDF',exact:true}).click()
  const preview=page.getByRole('dialog',{name:'Review statement PDF'})
  await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await preview.getByRole('button',{name:'Save for review'}).click()
  await expect(review(page).getByRole('heading',{name:'Review transactions'})).toBeVisible()
}
const screenshot=async(page:Page,name:string)=>{
  const output=process.env.SPENDFOLIO_VALIDATE_SCREENSHOTS
  if(!output)return
  await mkdir(output,{recursive:true})
  await page.screenshot({path:join(output,name+'.jpg'),quality:88,animations:'disabled'})
}
test('read-only comparison, exact atomic addition, and undo with synthetic PDFs offline',async({page,context,baseURL})=>{
  test.setTimeout(150_000)
  const failed:string[]=[],external:string[]=[]
  page.on('pageerror',e=>failed.push(e.message))
  context.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(new URL(baseURL!).origin+'/'))external.push(request.url())})
  await page.setViewportSize({width:1366,height:768})
  await book(page)
  await purchase(page,'FICTIONAL GREEN CAFE','450','2026-11-05')
  await purchase(page,'An app-only library purchase','270','2026-11-18')
  await purchase(page,'FICTIONAL TIMED CAFE','500','2026-11-20','21:00')
  await nav(page,'Credit cards')
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,hdfcFixture('fictional-validation','01 Nov 2026','30 Nov 2026','19 Dec 2026',[
    ['05 Nov 26 14:10','FICTIONAL GREEN CAFE','450.00'],
    ['13 Nov 26','FICTIONAL BOOK MARKET','399.00'],
    ['20 Nov 26 13:10','FICTIONAL TIMED CAFE','500.00'],
    ['22 Nov 26','CASH ADVANCE - FICTIONAL ATM','100.00'],
  ],'1449.00','1449.00','0.00'))
  const dialog=review(page),row=dialog.locator('.validate-comparison').filter({hasText:'FICTIONAL GREEN CAFE'}).first()
  await expect(row.getByText('Matched',{exact:true})).toBeVisible()
  await expect(dialog.getByText('An app-only library purchase',{exact:true})).toBeVisible()
  const candidate=dialog.locator('.validate-comparison').filter({hasText:'FICTIONAL TIMED CAFE'})
  await expect(candidate).toHaveCount(1)
  await expect(candidate.getByText('Possible match',{exact:true})).toBeVisible()
  await expect(candidate.getByRole('button',{name:'Move to next bill',exact:true})).toHaveCount(0)
  await expect(dialog.locator('.validate-comparison').filter({hasText:'CASH ADVANCE - FICTIONAL ATM'}).getByText('Needs you',{exact:true})).toBeVisible()
  await expect(dialog.getByRole('button',{name:'Add missing (1)'})).toBeVisible()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await expect(dialog.getByRole('button',{name:'Undo this import'})).toHaveCount(0)
  for(const viewport of viewportCases){
    await page.setViewportSize({width:viewport.width,height:viewport.height})
    const cells=row.locator('.validate-columns > div')
    const a=await cells.nth(0).boundingBox(),b=await cells.nth(1).boundingBox()
    expect(a&&b).toBeTruthy()
    if(viewport.stacked)expect(b!.y).toBeGreaterThan(a!.y)
    else expect(b!.x).toBeGreaterThan(a!.x)
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2)
    if(['compact-phone','landscape-tablet','desktop'].includes(viewport.name)){
      await row.scrollIntoViewIfNeeded()
      await screenshot(page,'statement-compare-'+viewport.name)
    }
  }
  await page.setViewportSize({width:390,height:844})
  await dialog.getByRole('button',{name:'Add missing (1)'}).click()
  let bulk=page.getByRole('dialog',{name:'Add 1 missing entry'})
  await expect(bulk).toHaveCount(1)
  await expect(page.locator('dialog[aria-label="Add 1 missing entry"]')).toHaveCount(1)
  await expect(bulk.getByRole('group',{name:/^FICTIONAL BOOK MARKET/}).getByLabel('Time')).toHaveValue('00:30')
  await expect(bulk.getByText('12:30 AM, filled in')).toBeVisible()
  await bulk.getByRole('group',{name:/^FICTIONAL BOOK MARKET/}).getByLabel('Name').fill('Invented books')
  await expect(page.locator('dialog[aria-label="Add 1 missing entry"]')).toHaveCount(1)
  await bulk.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(page.locator('dialog[aria-label="Add 1 missing entry"]')).toHaveCount(0)
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await dialog.getByRole('button',{name:'Add missing (1)'}).click()
  bulk=page.getByRole('dialog',{name:'Add 1 missing entry'})
  await expect(bulk).toHaveCount(1)
  await bulk.getByRole('group',{name:/^FICTIONAL BOOK MARKET/}).getByLabel('Name').fill('Invented books')
  await bulk.getByRole('group',{name:/^FICTIONAL BOOK MARKET/}).getByLabel('Category').selectOption('food')
  await expect(page.locator('dialog[aria-label="Add 1 missing entry"]')).toHaveCount(1)
  await screenshot(page,'statement-bulk-preview-phone')
  await bulk.getByRole('button',{name:'Add 1 entry',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2')
  await expect(dialog.getByText('Invented books',{exact:true})).toBeVisible()
  await expect(dialog.getByText(', filled in',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Undo this import'}).click()
  const undo=page.getByRole('alertdialog',{name:'Undo this import?'})
  await expect(undo.getByText('1 imported entry will be taken back',{exact:false})).toBeVisible()
  await screenshot(page,'statement-undo-phone')
  await undo.getByRole('button',{name:'Undo import',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await expect(dialog.getByText('FICTIONAL GREEN CAFE',{exact:true})).toHaveCount(2)
  await expect(dialog.getByText('Invented books',{exact:true})).toHaveCount(0)
  await expect(dialog.getByRole('button',{name:'Add missing (1)'})).toBeVisible()
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  await expect(page.getByText('Undone',{exact:true})).toBeVisible()
  expect(failed).toEqual([])
  expect(external).toEqual([])
})
test('an opening balance moved from a statement is restored by whole-import undo',async({page,context})=>{
  test.setTimeout(150_000)
  await book(page,{amount:'-500',day:'2026-12-02'})
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,hdfcFixture('fictional-opening','01 Nov 2026','30 Nov 2026','19 Dec 2026',
    [['18 Nov 26','FICTIONAL OPENING SHOP','400.00']],'500.00','400.00','0.00',{previous:'100.00'}))
  const dialog=review(page)
  await expect(dialog.getByRole('heading',{name:'Move the opening balance first'})).toBeVisible()
  await dialog.getByLabel('I checked the previous balance on the statement.').check()
  await dialog.getByRole('button',{name:'Move opening balance',exact:true}).click()
  await expect(dialog.getByRole('button',{name:'Add missing (1)'})).toBeVisible()
  await expect(dialog.getByRole('button',{name:'Undo this import'})).toBeVisible()
  await dialog.getByRole('button',{name:'Add missing (1)'}).click()
  await page.getByRole('dialog',{name:'Add 1 missing entry'}).getByRole('button',{name:'Add 1 entry',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','1')
  await dialog.getByRole('button',{name:'Undo this import'}).click()
  await page.getByRole('alertdialog',{name:'Undo this import?'}).getByRole('button',{name:'Undo import',exact:true}).click()
  await expect(dialog.getByRole('heading',{name:'Move the opening balance first'})).toBeVisible()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  await expect(page.getByRole('region',{name:'Current card position'}).getByText('₹500.00',{exact:true})).toBeVisible()
})

test('Slice no-count EMI distinguishes new from running, with editable issuer split',async({page,context})=>{
  test.setTimeout(150_000)
  await page.setViewportSize({width:390,height:844})
  await book(page)
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,statementPdf('fictional-slice-emi',[
    [25,800,'Credit Card Statement'],[25,775,'Statement Summary'],
    [25,750,'Statement period: 01 Nov 2026 to 30 Nov 2026'],[25,725,'Payment due date: 19 Dec 2026'],
    [25,700,'Total amount due INR 1000.00'],[25,675,'Minimum amount due INR 1000.00'],[25,650,'EMIs INR 1000.00'],
  ],[
    [25,800,'EMIs'],[25,774,'FICTIONAL CAMERA EMI INR 1000.00'],[25,750,'17 Nov 2026'],[25,700,'Important information'],
  ]))
  const dialog=review(page)
  await dialog.getByRole('button',{name:/^Review row 1:/}).click()
  await dialog.getByRole('button',{name:'This is a new EMI',exact:true}).click()
  await expect(dialog.getByText('For a new EMI, start with its original purchase and conversion credit.',{exact:false})).toBeVisible()
  await dialog.getByRole('button',{name:'Bring in running EMI',exact:true}).click()
  await dialog.getByLabel('Unbilled principal before installment (₹)').fill('2000')
  await dialog.getByLabel('This installment number').fill('2')
  await dialog.getByLabel('Total installments').fill('3')
  await dialog.getByLabel('Annual interest (%)').fill('0')
  await dialog.getByLabel('Fee in this schedule (₹)').fill('0')
  await expect(dialog.getByText('Terms estimate: ₹1,000.00 · On statement: ₹1,000.00.',{exact:false})).toBeVisible()
  const principal=dialog.locator('input[name=principal]')
  await expect(principal).toHaveValue('1000.00')
  await principal.fill('990')
  await dialog.locator('input[name=fee]').fill('10')
  await dialog.getByRole('button',{name:'Use the latest estimate'}).click()
  await expect(principal).toHaveValue('1000.00')
  await expect(dialog.locator('input[name=fee]')).toHaveValue('0.00')
  await principal.scrollIntoViewIfNeeded()
  await screenshot(page,'statement-issuer-estimate-phone')
  await dialog.getByLabel('I confirmed the opening balance',{exact:false}).check()
  await dialog.getByLabel('I checked the issuer terms and actual amount',{exact:false}).check()
  await dialog.getByRole('button',{name:'Bring in EMI debt',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','1')
  await dialog.getByRole('button',{name:'Undo this import'}).click()
  await page.getByRole('alertdialog',{name:'Undo this import?'}).getByRole('button',{name:'Undo import',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
})

test('a uniquely named Slice conversion can post its no-count first actual without choosing an unrelated loan',async({page,context})=>{
  test.setTimeout(150_000)
  await page.setViewportSize({width:390,height:844})
  await book(page)
  await purchase(page,'NOVA ELECTRONICS','12000','2026-11-03')
  await nav(page,'Credit cards')
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,statementPdf('fictional-slice-conversion',[
    [25,800,'Credit Card Statement'],[25,775,'Statement Summary'],
    [25,750,'Statement period: 01 Nov 2026 to 30 Nov 2026'],[25,725,'Payment due date: 19 Dec 2026'],
    [25,700,'Total amount due INR 5300.00'],[25,675,'Minimum amount due INR 5300.00'],
    [25,650,'Spends INR 12000.00'],[25,625,'Refunds & repayments INR 12000.00'],[25,600,'EMIs INR 5300.00'],
  ],[
    [25,800,'Spends'],[25,774,'NOVA ELECTRONICS INR 12000.00'],[25,750,'03 Nov 2026'],
    [25,725,'Refunds & repayments'],[25,700,'NOVA ELECTRONICS REFUND INR 12000.00'],[25,675,'05 Nov 2026'],
    [25,650,'EMIs'],[25,625,'EMI: NOVA ELECTRONICS INR 4000.00'],[25,600,'25 Nov 2026'],
    [25,575,'EMI: FICTIONAL OUTLET 1/4 INR 1300.00'],[25,550,'25 Nov 2026'],[25,525,'Important information'],
  ]))
  const dialog=review(page)
  await dialog.getByRole('button',{name:/^Review row 2:.*NOVA ELECTRONICS REFUND/}).click()
  await dialog.getByRole('button',{name:'Review EMI conversion',exact:true}).click()
  const first=dialog.getByLabel('First installment on this statement')
  await expect(first.locator('option').filter({hasText:'FICTIONAL OUTLET'})).toHaveCount(0)
  await expect(first.locator('option').filter({hasText:'NOVA ELECTRONICS'})).toHaveCount(1)
  await expect(first).toHaveValue('row:3')
  await dialog.getByLabel('Total installments').fill('3')
  await dialog.getByLabel('Annual interest (%)').fill('0')
  await expect(dialog.locator('input[name=principal]')).toHaveValue('4000.00')
  await dialog.getByLabel('I verified this is an EMI conversion',{exact:false}).check()
  await dialog.getByRole('button',{name:'Confirm EMI conversion',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2')
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  const position=page.getByRole('region',{name:'Current card position'})
  await expect(position.getByText('₹4,000.00',{exact:true})).toBeVisible()
  await expect(position.getByText('₹8,000.00',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Review import',exact:true}).click()
  await review(page).getByRole('button',{name:'Undo this import',exact:true}).click()
  await page.getByRole('alertdialog',{name:'Undo this import?'}).getByRole('button',{name:'Undo import',exact:true}).click()
  await expect(review(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await review(page).getByRole('button',{name:'Done',exact:true}).click()
  await expect(position.getByText('₹12,000.00',{exact:true})).toBeVisible()
})

async function recordBill(page:Page){
  const dialog=review(page)
  await dialog.getByLabel('I checked the original figures and want to record this bill.').check()
  await dialog.getByRole('button',{name:'Record statement bill',exact:true}).click()
  await expect(dialog.getByText('Reconciled',{exact:true})).toBeVisible()
}
const summary=(page:Page,label:string)=>review(page).locator('.review-meters > div').filter({hasText:label})
const savedImport=(page:Page,close:string)=>page.locator('.import-staged-list').getByRole('listitem').filter({hasText:close})
const history=(page:Page)=>page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Statement history',exact:true})})
const historyBill=(page:Page,name:string)=>history(page).getByRole('listitem').filter({hasText:name})

test('grouped HDFC actual and its delayed prior-month GST preserve spending and issuer close offline',async({page,context})=>{
  test.setTimeout(240_000)
  await page.setViewportSize({width:1366,height:820})
  await book(page)
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,hdfcFixture('fictional-nov-emi','01 Nov 2026','30 Nov 2026','19 Dec 2026',[
    ['30 Nov 26 00:00','EMI PRIN NBR 10001 4/6','4024.02'],
    ['30 Nov 26 00:00','EML INT NBR 10001 4/6','202.47'],
  ],'4226.49','4226.49','0.00'))
  const dialog=review(page)
  await dialog.getByRole('button',{name:/^Review row 1:.*EMI PRIN/}).click()
  const issuer=dialog.locator('.review-issuer-panel')
  await expect(issuer.getByText('Issuer installment 4 of 6',{exact:true})).toBeVisible()
  await expect(issuer.getByText('₹4,226.49 on this statement',{exact:false})).toBeVisible()
  await expect(issuer.getByText('₹4,024.02',{exact:true})).toBeVisible()
  await expect(issuer.getByText('₹202.47',{exact:true})).toBeVisible()
  await issuer.getByRole('button',{name:'Bring in running EMI',exact:true}).click()
  await issuer.getByLabel('Unbilled principal before installment (₹)').fill('12223.58')
  await expect(issuer.getByLabel('This installment number')).toHaveValue('4')
  await expect(issuer.getByLabel('Total installments')).toHaveValue('6')
  await issuer.getByLabel('Annual interest (%)').fill('15')
  await expect(issuer.getByLabel('Printed transaction date')).toHaveValue('2026-11-30')
  await expect(issuer.getByLabel('Local transaction time')).toHaveValue('00:00')
  await issuer.getByLabel('I confirmed the opening balance',{exact:false}).check()
  await issuer.getByLabel('I checked the issuer terms and actual amount',{exact:false}).check()
  await issuer.getByRole('button',{name:'Bring in EMI debt',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2')
  await expect(summary(page,'Ledger due at close')).toContainText('₹4,226.49')
  await recordBill(page)
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  const position=page.getByRole('region',{name:'Current card position'})
  await expect(position.getByText('₹4,226.49',{exact:true})).toBeVisible()
  await expect(position.getByText('₹8,199.56',{exact:true})).toBeVisible()

  await importSource(page,hdfcFixture('fictional-dec-emi-gst','01 Dec 2026','20 Dec 2026','30 Dec 2026',[
    ['30 Nov 26 00:00','IGST NBR 10001','36.44'],
  ],'4262.93','36.44','0.00',{previous:'4226.49'}))
  await dialog.getByRole('button',{name:/^Review row 1:.*IGST NBR/}).click()
  await expect(issuer.getByText('GST on earlier EMI interest',{exact:true})).toBeVisible()
  await expect(issuer.getByText('₹36.44 expense on 30 Nov 2026',{exact:false})).toBeVisible()
  await expect(issuer.getByLabel('Earlier installment to link').locator('option').filter({hasText:'Interest ₹202.47'})).toHaveCount(1)
  await expect(issuer.getByLabel('Earlier installment to link')).not.toHaveValue('')
  await expect(issuer.getByLabel('Printed transaction date')).toHaveValue('2026-11-30')
  await expect(issuer.getByLabel('Local transaction time')).toHaveValue('00:00')
  await screenshot(page,'statement-delayed-gst')
  await issuer.getByLabel('I checked this GST and its earlier interest',{exact:false}).check()
  await issuer.getByRole('button',{name:'Record issuer GST',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','1')
  await expect(summary(page,'Ledger due at close')).toContainText('₹4,262.93')
  await recordBill(page)
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  await expect(position.getByText('₹4,262.93',{exact:true})).toBeVisible()
  await expect(position.getByText('₹8,199.56',{exact:true})).toBeVisible()
  await expect(historyBill(page,'HDFC Bank · 2026-11-30')).toContainText('Recorded on close: ₹4,226.49')
  await expect(historyBill(page,'HDFC Bank · 2026-12-20')).toContainText('Recorded on close: ₹4,262.93')

  const spending=page.locator('.number-band > div').filter({has:page.getByText('Personal spending',{exact:true})})
  await nav(page,'Reports')
  await page.getByLabel('From',{exact:true}).fill('2026-11-01')
  await page.getByLabel('Through',{exact:true}).fill('2026-11-30')
  await expect(spending).toContainText('₹238.91')
  await page.getByLabel('Through',{exact:true}).fill('2026-12-20')
  await page.getByLabel('From',{exact:true}).fill('2026-12-01')
  await expect(spending).toContainText('₹0.00')

  await nav(page,'Credit cards')
  await savedImport(page,'Closed 20 Dec 2026').getByRole('button',{name:'Review import'}).click()
  await dialog.getByRole('button',{name:'Undo this import'}).click()
  await page.getByRole('alertdialog',{name:'Undo this import?'}).getByRole('button',{name:'Undo import',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  await expect(position.getByText('₹4,226.49',{exact:true})).toBeVisible()
  await expect(position.getByText('₹8,199.56',{exact:true})).toBeVisible()
  await nav(page,'Reports')
  await page.getByLabel('From',{exact:true}).fill('2026-11-01')
  await page.getByLabel('Through',{exact:true}).fill('2026-11-30')
  await expect(spending).toContainText('₹202.47')
})

test('a distinct late purchase stays on the next printed HDFC bill and both closing views agree offline',async({page,context})=>{
  test.setTimeout(180_000)
  await page.setViewportSize({width:1366,height:820})
  await book(page)
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await importSource(page,hdfcFixture('fictional-nov-close','01 Nov 2026','30 Nov 2026','19 Dec 2026',[
    ['06 Nov 26','FICTIONAL ORIGINAL SHOP','330.00'],
  ],'330.00','330.00','0.00'))
  const dialog=review(page)
  await dialog.getByRole('button',{name:'Add missing (1)'}).click()
  await page.getByRole('dialog',{name:'Add 1 missing entry'}).getByRole('button',{name:'Add 1 entry',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','1')
  await recordBill(page)
  await expect(summary(page,'Printed total due')).toContainText('₹330.00')
  await expect(summary(page,'Ledger due at close')).toContainText('₹330.00')
  await dialog.getByRole('button',{name:'Done',exact:true}).click()

  await purchase(page,'FICTIONAL LATE BOOK SHOP','75','2026-11-29','17:04')
  await nav(page,'Credit cards')
  await importSource(page,hdfcFixture('fictional-dec-late','01 Dec 2026','19 Dec 2026','30 Dec 2026',[
    ['29 Nov 26 17:00','FICTIONAL LATE BOOK SHOP','75.00'],
  ],'405.00','75.00','0.00',{previous:'330.00'}))
  await expect(dialog.locator('.validate-comparison').filter({hasText:'FICTIONAL LATE BOOK SHOP'}).getByText('Matched',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Confirm matches (1)'}).click()
  const bulk=page.getByRole('dialog',{name:'Confirm statement matches'})
  await expect(bulk).toHaveCount(1)
  await bulk.getByLabel('Verify 1 matching entry without changing the ledger').check()
  await bulk.getByRole('button',{name:'Confirm matches',exact:true}).click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow','1')
  await recordBill(page)
  await expect(summary(page,'Printed total due')).toContainText('₹405.00')
  await expect(summary(page,'Ledger due at close')).toContainText('₹405.00')
  await dialog.getByRole('button',{name:'Done',exact:true}).click()

  const older=historyBill(page,'HDFC Bank · 2026-11-30'),newer=historyBill(page,'HDFC Bank · 2026-12-19')
  await expect(older).toContainText('Recorded on close: ₹330.00')
  await expect(older.getByText('Ledger total matches',{exact:true})).toBeVisible()
  await expect(newer).toContainText('Recorded on close: ₹405.00')
  await expect(newer.getByText('Ledger total matches',{exact:true})).toBeVisible()
  await history(page).scrollIntoViewIfNeeded()
  await screenshot(page,'statement-late-bill-history')
  await savedImport(page,'Closed 30 Nov 2026').getByRole('button',{name:'Review import'}).click()
  await expect(summary(page,'Printed total due')).toContainText('₹330.00')
  await expect(summary(page,'Ledger due at close')).toContainText('₹330.00')
  await expect(dialog.getByText('Reconciled',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Done',exact:true}).click()
  await expect(page.getByRole('region',{name:'Current card position'}).getByText('₹405.00',{exact:true})).toBeVisible()
})
