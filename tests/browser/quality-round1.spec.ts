import { test, expect } from '@playwright/test'
import type { Locator, Page, BrowserContext } from '@playwright/test'
import { nav, entryDescription } from './navigation'

/** A deterministic, text-only synthetic PDF; all data are invented. */
type TextLine = [number, number, string]
function statementPdf(name: string, ...pages: TextLine[][]) {
  const escape = (s:string) => s.replace(/([\\()])/g,'\\$1')
  const font=3+pages.length*2
  const body = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*2} 0 R`).join(' ')}] >>`,
    ...pages.flatMap((lines,i)=>{
      const stream=lines.map(([x,y,s]) => `BT /F1 11 Tf 1 0 0 1 ${x} ${y} Tm (${escape(s)}) Tj ET\n`).join('')
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4+i*2} 0 R >>`,
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
      ]
    }),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let file = '%PDF-1.4\n'
  const offsets = [0]
  body.forEach((obj,i) => {offsets.push(Buffer.byteLength(file)); file += `${i+1} 0 obj\n${obj}\nendobj\n`})
  const xref = Buffer.byteLength(file)
  file += 'xref\n0 '+offsets.length+'\n0000000000 65535 f \n'
  file += offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')
  file += `trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${xref}\n%%EOF\n`
  return {name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(file)}
}
function generic(currency:string) {
  return statementPdf('fictional-'+currency,[
    [30,802,'Credit card statement'],[30,778,'Statement currency: '+currency],
    [30,747,'Statement period: 01/11/2026 to 30/11/2026'],[30,727,'Payment due date: 19/12/2026'],
    [30,697,'Total amount due 125.24'],[30,677,'Minimum amount due 10.00'],
    [30,657,'Previous balance 0.00'],[30,637,'Total debits 125.24'],[30,617,'Total credits 0.00'],
    [30,585,'Date'],[165,585,'Description'],[385,585,'Debit'],[500,585,'Credit'],
    [30,555,'05/11/2026 12:15'],[165,555,'FICTIONAL SUPERMARKET'],[385,555,'125.24'],
  ])
}
function hdfc(name:string,start:string,close:string,due:string,rows:[string,string,string][],total:string,debits:string,credits:string,previous='0.00') {
  const header = ['HDFC Bank - fictional test statement','Statement period: '+start+' to '+close,'Payment due date: '+due,
    'Total amount due INR '+total,'Minimum amount due INR 0.00','Previous balance INR '+previous,
    'Total debits INR '+debits,'Total credits INR '+credits,'Finance charges INR 0.00']
  return statementPdf(name,[
    ...header.map((line,i):TextLine=>[30,802-i*23,line]),
    [28,569,'Domestic Transactions'],[28,545,'DATE & TIME'],[154,545,'TRANSACTION DESCRIPTION'],
    [377,545,'REWARDS'],[463,545,'AMOUNT'],[570,545,'PI'],
    ...rows.flatMap(([on,description,amount],i):TextLine[]=>[[28,511-i*29,on],[154,511-i*29,description],[395,511-i*29,'0'],[452,511-i*29,amount]]),
  ])
}
function scapia(minimum?:string){
  return statementPdf('fictional-native-scapia',[
    [28,800,'Scapia Federal Bank'],[260,768,'Account summary'],
    [28,737,'Statement period: 01/11/2026 to 30/11/2026'],[28,710,'Payment due date: 19/12/2026'],
    ...(minimum?[[28,671,'Minimum amount due INR '+minimum] as TextLine]:[]),
    [260,685,'Previous balance INR 0.00'],[260,660,'Payments and refunds INR 300.00'],
    [260,635,'Transactions INR 800.00'],[260,610,'Cash withdrawal INR 0.00'],
    [260,585,'Fees and interest INR 0.00'],[260,560,'New balance INR 500.00'],
  ],[
    [28,765,'Your Transactions'],
    [60,730,'05/11/2026 12:00'],[180,730,'FICTIONAL SHOP'],[423,730,'INR 800.00 DR'],
    [60,700,'08/11/2026 12:00'],[180,700,'BILL PAYMENT'],[368,700,'Payment'],[423,700,'INR 300.00 CR'],
  ])
}
const refundPdf=hdfc('fictional-refund','01/11/2026','30/11/2026','19/12/2026',[
  ['05/11/2026 12:15','FICTIONAL PHONE SHOP','INR 100.00'],
  ['07/11/2026 12:16','UPI PAYMENT REFUND','INR 25.00 CR'],
],'75.00','100.00','25.00')
const october=hdfc('fictional-october','01/10/2026','31/10/2026','15/11/2026',[
  ['29/10/2026 12:00','FICTIONAL CAFE ALPHA','INR 15.50'],
],'15.50','15.50','0.00')
const overlap=hdfc('fictional-overlap','25/10/2026','30/11/2026','19/12/2026',[
  ['29/10/2026 12:00','FICTIONAL CAFE BETA','INR 12.20'],
],'12.20','12.20','0.00')

const phrase='entirely fictional financial quality test passphrase'
const modal = (page:Page,name:string)=>page.getByRole('dialog',{name})
const button = (scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const preview = (page:Page)=>modal(page,'Review statement PDF')
const saved = (page:Page)=>modal(page,'Saved statement import')
const latest = (page:Page)=>page.getByRole('article',{name:'Latest card bill'})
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
async function read(page:Page,file:ReturnType<typeof statementPdf>) {
  await button(page,'Import PDF').click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(file)
  await button(page,'Read PDF').click()
}
async function saveReview(page:Page) {
  const d=preview(page)
  await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(d,'Save for review').click()
}
async function discardPreview(page:Page) {
  await button(preview(page),'Close dialog').click()
  const discard=page.getByRole('alertdialog',{name:'Discard this draft?'})
  await expect(discard).toBeVisible()
  await button(discard,'Discard').click()
  await expect(preview(page)).toHaveCount(0)
}
async function stage(page:Page,file:ReturnType<typeof statementPdf>) {
  await read(page,file); await saveReview(page)
  await expect(saved(page).getByRole('heading',{name:'Review transactions'}).or(saved(page).getByRole('heading',{name:'Confirm billing dates'}))).toBeVisible()
}
async function confirmCycle(page:Page) {
  const d=saved(page)
  await expect(d.getByRole('heading',{name:'Review transactions'}).or(d.getByRole('heading',{name:'Confirm billing dates'}))).toBeVisible()
  if(await d.getByRole('button',{name:'Review billing dates'}).count())await d.getByRole('button',{name:'Review billing dates'}).click()
  await d.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(d,'Confirm cycle').click()
  await expect(d.getByRole('heading',{name:'Review transactions'})).toBeVisible()
}
async function purchase(page:Page,amount:string,day='2026-11-09',label='Fictional merchant',share?:string) {
  await button(page,'New entry').click()
  const d=modal(page,'New entry')
  await d.getByLabel('Full amount (₹)').fill(amount)
  await (await entryDescription(d)).fill(label)
  await input(d,'Date').fill(day);await input(d,'Time').fill('12:00')
  await input(d,'Category').selectOption('food')
  await d.locator('select[name=fund-account]').selectOption({label:'Fictional card · Credit card'})
  if(share){
    await d.getByText('Share with friends or link a trip / project',{exact:true}).click()
    await button(d,'Add a friend').click()
    await input(d,'Friend 1').selectOption({label:'Fictional friend'})
    await input(d,'Friend share 1').fill(share)
  }
  await d.getByRole('button',{name:/^Save ₹/}).click();await expect(d).toHaveCount(0)
  await nav(page,'Credit cards')
}
async function createBill(page:Page,total:string,rounding=false,cycle=['2026-11-01','2026-11-30','2026-12-19']) {
  await button(page,'Add statement').click()
  const d=modal(page,'Card statement')
  await input(d,'Period start').fill(cycle[0])
  await input(d,'Closing date').fill(cycle[1])
  await input(d,'Due date').fill(cycle[2])
  await input(d,'Total due (₹)').fill(total)
  if(rounding) await input(d,'Post issuer-confirmed rounding').check()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
}
async function editBill(page:Page) {
  await page.locator('.statement-list').getByRole('button',{name:'Review',exact:true}).click()
  return modal(page,'Edit card statement')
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

test('explicit foreign statement currency is rejected before any INR posting; explicit INR control imports offline',async({page,context,baseURL})=>{
  const requests:string[]=[]
  context.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(new URL(baseURL!).origin+'/')) requests.push(r.url())})
  await prepare(page,context)
  for(const currency of ['USD','UNKNOWN']){
    await read(page,generic(currency))
    const d=modal(page,'Import credit card PDF')
    await expect(d.getByRole('alert')).toBeVisible({timeout:25_000})
    await expect(preview(page)).toHaveCount(0)
    await expect(button(page,'Review import')).toHaveCount(0)
    await button(d,'Close').click()
  }
  await stage(page,generic('INR'));await confirmCycle(page)
  await reviewPost(page,1,'purchase','125.24')
  await button(saved(page),'Done').click()
  await expect(position(page)).toContainText('₹125.24')
  expect(requests).toEqual([])
})

test('printed HDFC UPI payment refund records linked purchase refund, not a bank payment, and survives offline encrypted restore',async({page,context},testInfo)=>{
  test.setTimeout(120_000)
  await prepare(page,context,true)
  await stage(page,refundPdf);await confirmCycle(page)
  await reviewPost(page,1,'purchase','100.00')
  await reviewPost(page,2,'refund','25.00')
  await saved(page).getByLabel('I checked the original figures and want to record this bill.').check()
  await button(saved(page),'Record statement bill').click()
  await expect(saved(page).getByText('Reconciled',{exact:true})).toBeVisible()
  await button(saved(page),'Done').click()
  await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
  const spending=page.getByRole('group',{name:'Your net card spending',exact:true})
  await expect(spending).toContainText('₹75.00')
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹0.00')
  await expect(page.getByRole('group',{name:'Purchase refunds',exact:true})).toContainText('₹25.00')
  await nav(page,'Accounts')
  await expect(page.getByText('₹3,000.00',{exact:true}).first()).toBeVisible()
  await nav(page,'Vault')
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export encrypted backup').click()])
  const path=testInfo.outputPath('refund-backup.spendfolio')
  await download.saveAs(path)
  await button(page,'Restore').click()
  const restore=modal(page,'Restore encrypted backup')
  await restore.getByLabel('Backup file').setInputFiles(path)
  await restore.getByLabel('Backup passphrase').fill(phrase)
  await restore.getByLabel('Replace the current vault after verification').check()
  await button(restore,'Verify & restore').click()
  await expect(restore).toHaveCount(0)
  await page.reload();await unlock(page);await nav(page,'Credit cards')
  await button(page,'Review import').click()
  await expect(saved(page).getByText('Reconciled',{exact:true})).toBeVisible()
  await button(saved(page),'Done').click();await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
  await expect(spending).toContainText('₹75.00')
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹0.00')
  await expect(page.getByRole('group',{name:'Purchase refunds',exact:true})).toContainText('₹25.00')
})

test('overlapping printed cycles cannot lock each other; discard an unposted import and stage the intended source',async({page,context})=>{
  await prepare(page,context)
  await stage(page,october);await button(saved(page),'Done').click()
  await read(page,overlap);await saveReview(page)
  await expect(preview(page).getByRole('alert')).toContainText('An overlapping PDF is already saved')
  await discardPreview(page)
  const imports=page.locator('.import-staged-list').getByRole('listitem')
  await expect(imports).toHaveCount(1)
  await button(imports.first(),'Discard unposted import').click()
  // The destructive control is explicitly confirmed before any evidence is removed.
  const discard=page.getByRole('dialog',{name:'Discard unposted import?'})
  await button(discard,'Discard import').click()
  await expect(imports).toHaveCount(1)
  await expect(imports.first()).toContainText('Discarded')
  await expect(button(imports.first(),'Review import')).toHaveCount(0)
  await stage(page,overlap);await confirmCycle(page)
  await expect(saved(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
  await button(saved(page),'Done').click()
  await expect(imports).toHaveCount(2)
  await expect(button(page,'Review import')).toHaveCount(1)
  await expect(latest(page)).toContainText('No bill yet')
})

test('bill rounding remains bounded against the unrounded ledger through successive same-date edits and unchecking',async({page,context})=>{
  await prepare(page,context)
  await purchase(page,'100')
  await createBill(page,'100.90',true)
  await expect(position(page)).toContainText('₹100.90')
  let d=await editBill(page)
  await expect(input(d,'Post issuer-confirmed rounding')).toBeChecked()
  await input(d,'Total due (₹)').fill('101.70')
  await button(d,'Save').click()
  await expect(d).toHaveCount(0)
  await expect(position(page)).toContainText('₹100.00')
  await expect(page.locator('.statement-list')).not.toContainText('Issuer rounding')
  d=await editBill(page)
  await input(d,'Total due (₹)').fill('100.00')
  await input(d,'Post issuer-confirmed rounding').uncheck()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await expect(latest(page)).toContainText('₹100.00')
  await expect(position(page)).toContainText('₹100.00')
  // Check that explicitly opted-in rounding also clears when the next edit unchecks it.
  d=await editBill(page);await input(d,'Total due (₹)').fill('100.60')
  await input(d,'Post issuer-confirmed rounding').check()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await expect(position(page)).toContainText('₹100.60')
  d=await editBill(page);await input(d,'Total due (₹)').fill('100.00')
  await input(d,'Post issuer-confirmed rounding').uncheck()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await expect(position(page)).toContainText('₹100.00')
})

test('a manually entered pre-close same-day card payment with no linked bill does not reduce the printed balance again',async({page,context})=>{
  await prepare(page,context,true)
  // The closing statement already incorporates the issuer's pre-close ₹50 payment.
  await purchase(page,'200','2026-11-05')
  await createBill(page,'150.00')
  await button(page,'New entry').click()
  const d=modal(page,'New entry')
  await d.getByText('More entry types',{exact:true}).click()
  await button(d,'Card payment').click()
  await (await entryDescription(d)).fill('Fictional before-close payment')
  await input(d,'Date').fill('2026-11-30');await input(d,'Time').fill('09:00')
  await d.getByLabel('Credit card').selectOption({label:'Fictional card · Credit card'})
  await expect(d.getByLabel('Link statement (optional)')).toHaveValue('')
  await d.getByLabel('Funding account').selectOption({label:'Fictional bank · Bank account'})
  await d.getByLabel('Funding amount 1').fill('50.00')
  await button(d,'Save ₹50.00').click()
  await expect(d.getByRole('alert')).toContainText('closed on this date')
  await d.getByLabel('Link statement (optional)').selectOption({label:'Already in the bill that closed that day'})
  await button(d,'Save ₹50.00').click();await expect(d).toHaveCount(0)
  await nav(page,'Credit cards')
  await expect(latest(page)).toContainText('₹150.00')
  await expect(latest(page)).toContainText('₹0.00 paid')
  await expect(position(page)).toContainText('₹150.00')
  // The bill-specific action is an explicit post-close inclusion even on that date.
  await button(latest(page),'Record payment').click()
  await (await entryDescription(d)).fill('Fictional after-close payment')
  await input(d,'Date').fill('2026-11-30');await input(d,'Time').fill('19:00')
  await expect(d.getByLabel('Link statement (optional)')).not.toHaveValue('')
  await d.getByLabel('Funding account').selectOption({label:'Fictional bank · Bank account'})
  await d.getByLabel('Funding amount 1').fill('25.00')
  await button(d,'Save ₹25.00').click();await expect(d).toHaveCount(0)
  await expect(latest(page)).toContainText('₹125.00')
  await expect(latest(page)).toContainText('₹25.00 paid')
  await expect(position(page)).toContainText('₹125.00')
})

test('withdrawing a rounded bill leaves canceling audit entries without blocking its corrected PDF reconciliation',async({page,context})=>{
  await prepare(page,context)
  await purchase(page,'100')
  await createBill(page,'100.60',true)
  const edit=await editBill(page)
  await button(edit,'Withdraw this statement').click()
  await button(modal(page,'Withdraw this statement?'),'Withdraw statement').click()
  await expect(edit).toHaveCount(0)
  await expect(position(page)).toContainText('₹100.00')
  const corrected=hdfc('fictional-corrected','01/11/2026','30/11/2026','19/12/2026',[
    ['09/11/2026 12:00','Fictional merchant','INR 100.00'],
  ],'100.00','100.00','0.00')
  await stage(page,corrected);await confirmCycle(page)
  const d=saved(page), row=d.getByRole('button',{name:/^Review row 1:/})
  await row.click()
  await d.getByRole('radio',{name:/Fictional merchant/}).check()
  await d.getByLabel('I checked that this ledger movement',{exact:false}).check()
  await button(d,'Link selected movement').click()
  await expect(row).toContainText('Linked')
  await expect(d.getByText('See unmatched ledger movements',{exact:true})).toHaveCount(0)
  await d.getByLabel('I checked the original figures and want to record this bill.').check()
  await button(d,'Record statement bill').click()
  await expect(d.getByText('Reconciled',{exact:true})).toBeVisible()
})

async function plan(page:Page,name:string,issuer=false,issuerPrincipal=150) {
  await nav(page,'Activity')
  await input(page,'All months').check()
  await page.locator('.entry-row').filter({has:page.getByText('Fictional merchant',{exact:true})}).first().click()
  await button(page,'Link EMI').click()
  const d=modal(page,'Repayment plan')
  await input(d,'Name').fill(name)
  await d.getByLabel('Card or loan').selectOption({label:'Fictional card · Credit card'})
  if(issuer){
    await input(d,'Indian credit-card EMI with issuer statement postings').check()
    await d.getByLabel('Credit-card offer').selectOption('zero')
    await d.getByLabel('Eligible checkout amount (₹)').fill(String(issuerPrincipal*2))
    await d.getByLabel('Actual pay-in-full alternative (₹)').fill(String(issuerPrincipal*2))
    await d.getByLabel('Booking date').fill('2026-10-05')
  }
  await button(d,'Add installment').click()
  await input(d,'Due').nth(0).fill(issuer?'2026-10-28':'2026-12-05')
  await input(d,'Due').nth(1).fill(issuer?'2026-11-28':'2027-01-05')
  for(const i of [0,1]){
    await d.getByLabel('Principal ₹').nth(i).fill(issuer?String(issuerPrincipal):'500')
    if(!issuer){
      await d.getByLabel('Interest ₹').nth(i).fill('60')
      await d.getByLabel('Fees ₹').nth(i).fill('40')
    }
  }
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await nav(page,'Plans & EMIs')
  await page.getByRole('button',{name:new RegExp(name)}).click()
}

test('non-issuer repayment credits the statement with principal alone and analytics separate actual finance charges',async({page,context})=>{
  test.setTimeout(120_000)
  await prepare(page,context,true)
  await purchase(page,'1000','2026-11-02')
  await createBill(page,'1000.00')
  await plan(page,'Fictional manual installment')
  await page.getByRole('button',{name:/Pay installment due/}).first().click()
  const d=modal(page,'Record installment payment')
  await input(d,'Date').fill('2026-12-05');await input(d,'Time').fill('12:00')
  await d.getByLabel('Funding account').selectOption({label:'Fictional bank · Bank account'})
  await expect(d.getByLabel('Funding amount 1')).toHaveValue('600.00')
  const statement=d.getByLabel('Link statement (optional)')
  await statement.selectOption((await statement.locator('option',{hasText:'Monthly statement'}).getAttribute('value'))!)
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await nav(page,'Credit cards')
  await expect(latest(page)).toContainText('₹500.00 paid')
  await expect(latest(page).locator('.card-due-main')).toContainText('₹500.00')
  await expect(position(page)).toContainText('₹500.00')
  await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-12');await input(page,'Select month').press('Tab')
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹500.00')
  await page.getByText('How these numbers are counted',{exact:true}).click()
  await expect(page.locator('.ca-spend-audit > div').filter({hasText:'Posted finance costs'})).toContainText('₹100.00')
  await nav(page,'Credit cards')
  const pdf=hdfc('fictional-direct-emi-credit','01/12/2026','10/12/2026','28/12/2026',[
    ['05/12/2026 12:00','BILL PAYMENT','INR 500.00 CR'],
  ],'500.00','0.00','500.00','1000.00')
  await stage(page,pdf);await confirmCycle(page)
  const s=saved(page)
  await s.getByRole('button',{name:/^Review row 1:/}).click()
  await expect(s.getByText('Card credit only. ₹100.00 in separate finance costs is not part of this match.')).toBeVisible()
  await s.getByRole('radio',{name:/Fictional manual installment/}).check()
  await s.getByLabel('I checked that this ledger movement',{exact:false}).check()
  await button(s,'Link selected movement').click()
  await s.getByLabel('I checked the original figures and want to record this bill.').check()
  await button(s,'Record statement bill').click()
  await expect(s.getByText('Reconciled',{exact:true})).toBeVisible()
  await button(s,'Done').click();await button(page,'Card analytics').click()
  await input(page,'Select month').fill('2026-12');await input(page,'Select month').press('Tab')
  await expect(page.getByText('Direct EMI interest and fees',{exact:false})).toBeVisible()
  await page.getByText('Activity filters',{exact:false}).first().click()
  await page.getByLabel('Only postings from fully reconciled reviews').check()
  await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹500.00')
  await expect(page.getByRole('group',{name:'Your net card spending',exact:true})).toContainText('₹0.00')
  await expect(page.getByText('Direct EMI interest and fees',{exact:false})).toHaveCount(0)
  await nav(page,'Accounts')
  await expect(page.getByText('₹2,400.00',{exact:true}).first()).toBeVisible()
})

test('a confirmed issuer installment moved across an unrecorded cycle can link to its next recorded statement without reposting',async({page,context})=>{
  test.setTimeout(120_000)
  await prepare(page,context)
  await purchase(page,'300','2026-10-05')
  await plan(page,'Fictional issuer EMI',true)
  await button(page,'Confirm issuer conversion').click()
  let d=modal(page,'Confirm card conversion')
  await input(d,'Actual issuer date').fill('2026-10-06')
  await input(d,'Time').fill('12:00')
  await input(d,'The issuer has already posted this movement').check()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await page.getByRole('button',{name:/Post installment due/}).first().click()
  d=modal(page,'Post issuer installment')
  await input(d,'Actual issuer date').fill('2026-10-28')
  await input(d,'Time').fill('12:00')
  await input(d,'The issuer has already posted this movement').check()
  await button(d,'Save').click();await expect(d).toHaveCount(0)
  await nav(page,'Credit cards');await createBill(page,'150.00')
  const installment=page.locator('.entry-row').filter({hasText:/Fictional issuer EMI.*Post issuer installment/}).first()
  await nav(page,'Activity')
  await input(page,'All months').check()
  await installment.click();await button(page,'My bank put this on the next bill').click()
  await installment.click();await button(page,'Link to this bill').click()
  await nav(page,'Credit cards')
  await expect(position(page)).toContainText('₹150.00')
  const pdf=hdfc('fictional-moved-emi','01/11/2026','30/11/2026','19/12/2026',[
    ['01/11/2026 12:00','EMI PRIN','INR 150.00'],
  ],'150.00','150.00','0.00')
  await stage(page,pdf);await confirmCycle(page)
  d=saved(page)
  const row=d.getByRole('button',{name:/^Review row 1:/})
  await row.click()
  await d.getByRole('radio',{name:/Fictional issuer EMI/}).check()
  await d.getByLabel('I checked that this ledger movement',{exact:false}).check()
  await button(d,'Link selected movement').click()
  await expect(row).toContainText('Linked')
  await expect(d.getByText('The opening ledger balance differs',{exact:false})).toHaveCount(0)
  await d.getByLabel('Attach this existing bill without changing its amounts or payments.').check()
  await button(d,'Attach existing bill').click()
  await expect(d.getByText('Reconciled',{exact:true})).toBeVisible()
  await button(d,'Done').click()
  await expect(position(page)).toContainText('₹150.00')
  const proofs=async()=>{
    await button(page,'Card analytics').click()
    await input(page,'Select month').fill('2026-10');await input(page,'Select month').press('Tab')
    await page.getByText('Activity filters',{exact:false}).first().click()
    await page.getByLabel('Only postings from fully reconciled reviews').check()
    const amount=page.getByText('Billed EMI and closures',{exact:true}).locator('..')
    await expect(amount).toContainText('₹150.00')
    await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
    await button(page,'Billing cycles').click()
    await expect(amount).toContainText('₹150.00')
    await nav(page,'Credit cards')
  }
  await proofs()
  await createBill(page,'150.00',false,['2026-12-01','2026-12-10','2026-12-28'])
  await proofs()
})

test.describe('round 2 financial regressions',()=>{
  test('keeps an HDFC reversed payment debit as evidence without offering to record false spending',async({page,context})=>{
    await prepare(page,context,true)
    const file=hdfc('fictional-payment-reversal','01/11/2026','30/11/2026','19/12/2026',[
      ['05/11/2026 12:15','FICTIONAL PHONE SHOP','INR 200.00 DR'],
      ['06/11/2026 12:16','PAYMENT REVERSAL','INR 100.00 DR'],
      ['07/11/2026 12:17','UPI PAYMENT REFUND','INR 25.00 CR'],
    ],'275.00','300.00','25.00')
    await read(page,file)
    const debit=preview(page).getByRole('row',{name:/PAYMENT REVERSAL/})
    await expect(debit).toContainText('Charge · type unconfirmed')
    await expect(debit).toContainText('Charge ₹100.00')
    await saveReview(page);await confirmCycle(page)
    await reviewPost(page,1,'purchase','200.00')
    await reviewPost(page,3,'refund','25.00')
    const d=saved(page)
    await d.getByRole('button',{name:/^Review row 2:.*PAYMENT REVERSAL/}).click()
    await expect(d.getByText('Possible reversed card payment',{exact:true})).toBeVisible()
    await expect(button(d,'Record new')).toHaveCount(0)
    await expect(button(d,'Link existing')).toHaveCount(0)
    await expect(d.getByLabel('Posting type')).toHaveCount(0)
    await expect(button(d,'Record statement bill')).toHaveCount(0)
    await expect(d.getByText('Reconciled',{exact:true})).toHaveCount(0)
    await expect(d.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2')
    await button(d,'Done').click()
    await expect(position(page)).toContainText('₹175.00')
    await button(page,'Card analytics').click()
    await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
    await expect(page.getByRole('group',{name:'Your net card spending',exact:true})).toContainText('₹175.00')
    await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹0.00')
    await nav(page,'Accounts')
    await expect(page.getByRole('listitem').filter({hasText:'Fictional bank'})).toContainText('₹3,000.00')
  })

  test('replaces a dates-only wrong PDF and restores its retired history offline',async({page,context},testInfo)=>{
    test.setTimeout(120_000)
    await prepare(page,context)
    const wrong=hdfc('fictional-wrong-cycle','01/11/2026','30/11/2026','19/12/2026',[
      ['08/11/2026 12:00','FICTIONAL WRONG SOURCE','INR 199.00 DR'],
    ],'199.00','199.00','0.00')
    const replacement=hdfc('fictional-replacement-cycle','01/11/2026','30/11/2026','19/12/2026',[
      ['08/11/2026 12:00','FICTIONAL CORRECT SOURCE','INR 125.50 DR'],
    ],'125.50','125.50','0.00')
    await stage(page,wrong);await confirmCycle(page)
    await expect(saved(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
    await button(saved(page),'Done').click()
    const imports=page.locator('.import-staged-list').getByRole('listitem')
    await expect(imports).toHaveCount(1)
    await expect(imports.first()).toContainText('Dates confirmed')
    await read(page,replacement);await saveReview(page)
    await expect(preview(page).getByRole('alert')).toContainText('closing date already exists')
    await discardPreview(page)
    await button(imports.first(),'Discard unposted import').click()
    await button(modal(page,'Discard unposted import?'),'Discard import').click()
    await expect(imports.first()).toContainText('Discarded')
    await expect(position(page)).toContainText('₹0.00')
    await stage(page,replacement);await confirmCycle(page);await reviewPost(page,1,'purchase','125.50')
    await saved(page).getByLabel('I checked the original figures and want to record this bill.').check()
    await button(saved(page),'Record statement bill').click()
    await expect(saved(page).getByText('Reconciled',{exact:true})).toBeVisible()
    await button(saved(page),'Done').click()
    await expect(button(page,'Discard unposted import')).toHaveCount(0)
    await nav(page,'Vault')
    const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export encrypted backup').click()])
    const path=testInfo.outputPath('retired-source-backup.spendfolio')
    await download.saveAs(path)
    await button(page,'Restore').click()
    const restore=modal(page,'Restore encrypted backup')
    await restore.getByLabel('Backup file').setInputFiles(path)
    await restore.getByLabel('Backup passphrase').fill(phrase)
    await restore.getByLabel('Replace the current vault after verification').check()
    await button(restore,'Verify & restore').click();await expect(restore).toHaveCount(0)
    await page.reload();await unlock(page);await nav(page,'Credit cards')
    await expect(imports).toHaveCount(2)
    await expect(imports.filter({hasText:'Discarded'})).toHaveCount(1)
    await expect(button(page,'Review import')).toHaveCount(1)
    await expect(latest(page)).toContainText('₹125.50')
    await button(page,'Card analytics').click()
    await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
    await button(page,'Billing cycles').click()
    await expect(page.locator('.ca-source-list > *')).toHaveCount(1)
    await expect(page.locator('.ca-source-list')).toContainText('₹125.50')
    await expect(page.locator('.ca-source-list')).not.toContainText('₹199.00')
  })

  test('shows the explicitly moved October EMI in its December bill but excludes the unrelated gap charge',async({page,context})=>{
    await prepare(page,context)
    await purchase(page,'400','2026-10-05')
    await plan(page,'Fictional gap-crossing EMI',true,200)
    await button(page,'Confirm issuer conversion').click()
    let d=modal(page,'Confirm card conversion')
    await input(d,'Actual issuer date').fill('2026-10-06');await input(d,'Time').fill('12:00')
    await input(d,'The issuer has already posted this movement').check()
    await button(d,'Save').click();await expect(d).toHaveCount(0)
    await page.getByRole('button',{name:/Post installment due/}).first().click()
    d=modal(page,'Post issuer installment')
    await input(d,'Actual issuer date').fill('2026-10-20');await input(d,'Time').fill('12:00')
    await d.locator('input[name=actual-interest]').fill('5.50')
    await input(d,'The issuer has already posted this movement').check()
    await button(d,'Save').click();await expect(d).toHaveCount(0)
    await nav(page,'Credit cards')
    await purchase(page,'19','2026-11-21','Fictional unrelated gap charge')
    await createBill(page,'205.50',false,['2026-12-01','2026-12-10','2026-12-28'])
    await nav(page,'Activity');await input(page,'All months').check()
    const emiRow=page.locator('.entry-row').filter({hasText:/Fictional gap-crossing EMI.*Post issuer installment/}).first()
    const unrelated=page.locator('.entry-row').filter({hasText:'Fictional unrelated gap charge'}).first()
    await unrelated.click();await button(page,'My bank put this on the next bill').click()
    await emiRow.click();await button(page,'My bank put this on the next bill').click()
    await emiRow.click();await button(page,'Link to this bill').click()
    await nav(page,'Credit cards')
    const moves=page.getByRole('list',{name:'Card statement movements'})
    await expect(moves.getByText('Fictional gap-crossing EMI · Post issuer installment',{exact:true})).toHaveCount(1)
    await expect(moves).toContainText('₹205.50')
    await expect(moves).not.toContainText('Fictional unrelated gap charge')
    await button(page,'Card analytics').click()
    await input(page,'Select month').fill('2026-12');await input(page,'Select month').press('Tab')
    await button(page,'Billing cycles').click()
    await expect(page.getByText('Billed EMI and closures',{exact:true}).locator('..')).toContainText('₹205.50')
    await expect(page.getByRole('group',{name:'Your net card spending',exact:true})).toContainText('₹5.50')
    await nav(page,'Credit cards')
    d=await editBill(page)
    await button(d,'Withdraw this statement').click()
    await button(modal(page,'Withdraw this statement?'),'Withdraw statement').click()
    await expect(d).toHaveCount(0)
    await expect(latest(page)).toContainText('No bill yet')
    await expect(position(page)).toContainText('₹224.50')
    await nav(page,'Activity');await input(page,'All months').check()
    await expect(emiRow).toContainText('₹205.50')
    await emiRow.click()
    await expect(button(page,'Unlink from this bill')).toHaveCount(0)
  })

  test('friend-paid card principal never counts the EMI finance cost or guesses a mixed split',async({page,context})=>{
    test.setTimeout(150_000) // Two persisted payments and separate analytics reloads.
    await prepare(page,context,true)
    await nav(page,'Shared money')
    await button(page,'Add a person').click()
    let d=modal(page,'Account')
    await input(d,'Name').fill('Fictional friend')
    await button(d,'Save').click();await expect(d).toHaveCount(0)
    await purchase(page,'1000','2026-11-02','Fictional merchant','900')
    await createBill(page,'1000.00')
    await plan(page,'Fictional friend-paid installments')
    const pay=async(day:string,friend:string,bank?:string)=>{
      await page.getByRole('button',{name:/Pay installment due/}).first().click()
      d=modal(page,'Record installment payment')
      await input(d,'Date').fill(day);await input(d,'Time').fill('12:00')
      const funding=d.getByLabel('Funding account')
      await funding.first().selectOption({label:'Fictional friend · Person'})
      await d.getByLabel('Funding amount 1').fill(friend)
      if(bank){
        await button(d,'Split funding').click()
        await funding.nth(1).selectOption({label:'Fictional bank · Bank account'})
        await d.getByLabel('Funding amount 2').fill(bank)
      }
      await button(d,'Save').click();await expect(d).toHaveCount(0)
    }
    const figures=async(payments:string,confirmed:string,potential?:string)=>{
      await nav(page,'Credit cards');await button(page,'Card analytics').click()
      await input(page,'Select month').fill('2026-12');await input(page,'Select month').press('Tab')
      await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText(payments)
      const amount=(label:RegExp)=>page.locator('.ca-value-rows > div').filter({has:page.locator('dt').filter({hasText:label})}).locator('dd')
      await expect(amount(/^Paid by friends to the card/)).toHaveText(confirmed)
      const unknown=amount(/^Possible additional friend-paid principal/)
      if(potential)await expect(unknown).toHaveText(potential);else await expect(unknown).toHaveCount(0)
    }
    await pay('2026-12-05','600')
    await figures('₹500.00','₹500.00')
    await nav(page,'Plans & EMIs')
    await page.getByRole('button',{name:/Fictional friend-paid installments/}).click()
    await pay('2026-12-06','300','300')
    await figures('₹1,000.00','₹700.00','₹100.00')
  })
})

test.describe('round 3 financial regressions',()=>{
  test('signed HDFC repayment returns and benefit clawbacks are never offered as purchases or billed installments',async({page,context})=>{
    await prepare(page,context,true)
    const file=hdfc('fictional-issuer-returns','01/11/2026','30/11/2026','19/12/2026',[
      ['05/11/2026 12:00','FICTIONAL PHONE SHOP','INR 800.00 DR'],
      ['06/11/2026 12:01','PAYMENT RECEIVED','INR 300.00 CR'],
      ['07/11/2026 12:02','PAYMENT RETURNED','INR 300.00 DR'],
      ['08/11/2026 12:03','CASHBACK','INR 100.00 CR'],
      ['09/11/2026 12:04','CASHBACK REVERSAL','INR 100.00 DR'],
      ['10/11/2026 12:05','REWARD REDEMPTION REVERSAL','INR 200.00 DR'],
      ['11/11/2026 12:06','EMI CASHBACK CLAWBACK','INR 90.00 DR'],
    ],'1090.00','1490.00','400.00')
    await read(page,file)
    for(const [label,amount] of [['PAYMENT RETURNED','300'],['CASHBACK REVERSAL','100'],['REWARD REDEMPTION REVERSAL','200'],['EMI CASHBACK CLAWBACK','90']]){
      const debit=preview(page).getByRole('row',{name:new RegExp(label)})
      await expect(debit).toContainText('Charge · type unconfirmed')
      await expect(debit).toContainText('Charge ₹'+amount+'.00')
    }
    await saveReview(page);await confirmCycle(page)
    await reviewPost(page,1,'purchase','800.00')
    await reviewPost(page,2,'payment','300.00')
    await reviewPost(page,4,'cashback','100.00')
    const d=saved(page)
    for(const i of [3,5,6,7]){
      await d.getByRole('button',{name:new RegExp('^Review row '+i+':')}).click()
      await expect(d.getByText(i===3?'Possible reversed card payment':'Possible cashback or rewards reversal',{exact:true})).toBeVisible()
      await expect(button(d,'Record new')).toHaveCount(0)
      await expect(button(d,'Link existing')).toHaveCount(0)
      await expect(d.getByLabel('Posting type')).toHaveCount(0)
    }
    await expect(d.getByRole('progressbar')).toHaveAttribute('aria-valuenow','3')
    await expect(button(d,'Record statement bill')).toHaveCount(0)
    await expect(d.getByText('Reconciled',{exact:true})).toHaveCount(0)
    await button(d,'Done').click()
    await expect(position(page)).toContainText('₹400.00')
    await button(page,'Card analytics').click()
    await input(page,'Select month').fill('2026-11');await input(page,'Select month').press('Tab')
    await expect(page.getByRole('group',{name:'Your net card spending',exact:true})).toContainText('₹800.00')
    await nav(page,'Accounts')
    await expect(page.getByRole('listitem').filter({hasText:'Fictional bank'})).toContainText('₹2,700.00')
  })

  test('native Scapia statement reads its printed minimum and records a reconciled bill; no label means unknown',async({page,context})=>{
    await prepare(page,context,true)
    await read(page,scapia())
    const d=preview(page),minimum=(scope:Locator)=>scope.locator('.import-summary > div').filter({hasText:'Printed minimum due'})
    await expect(minimum(d)).toContainText('Not read')
    await discardPreview(page)
    await read(page,scapia('50.00'))
    await expect(minimum(d)).toContainText('₹50.00')
    await expect(d.getByText('2 pages · 2 rows',{exact:true})).toBeVisible()
    await expect(d.getByRole('cell',{name:'Charge ₹800.00'})).toBeVisible()
    await expect(d.getByRole('cell',{name:'Credit ₹300.00'})).toBeVisible()
    await saveReview(page);await confirmCycle(page)
    await reviewPost(page,1,'purchase','800.00')
    await reviewPost(page,2,'payment','300.00')
    const s=saved(page)
    await s.getByLabel('I checked the original figures and want to record this bill.').check()
    await button(s,'Record statement bill').click()
    await expect(s.getByText('Reconciled',{exact:true})).toBeVisible()
    await button(s,'Done').click()
    await expect(latest(page)).toContainText('₹500.00')
    await expect(position(page).getByText('Minimum left',{exact:true}).locator('..')).toContainText('₹50.00')
  })

  test('backfilled November snapshot excludes the October charge pinned to December and posts exactly 13p rounding',async({page,context})=>{
    test.setTimeout(120_000)
    await prepare(page,context)
    await purchase(page,'25','2026-10-03','Fictional October grocery')
    await createBill(page,'25.00',false,['2026-10-01','2026-10-31','2026-11-19'])
    await purchase(page,'300','2026-10-05')
    await plan(page,'Fictional EMI already on December bill',true)
    await button(page,'Confirm issuer conversion').click()
    let d=modal(page,'Confirm card conversion')
    await input(d,'Actual issuer date').fill('2026-10-06');await input(d,'Time').fill('12:00')
    await input(d,'The issuer has already posted this movement').check()
    await button(d,'Save').click();await expect(d).toHaveCount(0)
    await page.getByRole('button',{name:/Post installment due/}).first().click()
    d=modal(page,'Post issuer installment')
    await input(d,'Actual issuer date').fill('2026-10-28');await input(d,'Time').fill('12:00')
    await input(d,'The issuer has already posted this movement').check()
    await button(d,'Save').click();await expect(d).toHaveCount(0)
    await purchase(page,'35','2026-11-05','Fictional November grocery')
    await createBill(page,'210.00',false,['2026-12-01','2026-12-10','2026-12-28'])
    await nav(page,'Activity');await input(page,'All months').check()
    const installment=page.locator('.entry-row').filter({hasText:/Fictional EMI already on December bill.*Post issuer installment/}).first()
    await installment.click();await button(page,'My bank put this on the next bill').click()
    await installment.click();await button(page,'Link to this bill').click()
    await nav(page,'Credit cards')
    const pdf=hdfc('fictional-november-after-december','01/11/2026','30/11/2026','19/12/2026',[
      ['05/11/2026 12:00','Fictional November grocery','INR 35.00 DR'],
    ],'60.13','35.00','0.00','25.00')
    await stage(page,pdf);await confirmCycle(page)
    d=saved(page)
    await d.getByRole('button',{name:/^Review row 1:/}).click()
    await d.getByRole('radio',{name:/Fictional November grocery/}).check()
    await d.getByLabel('I checked that this ledger movement',{exact:false}).check()
    await button(d,'Link selected movement').click()
    await expect(d.locator('.review-meters > div').filter({hasText:'Ledger due at close'})).toContainText('₹60.00')
    await d.getByLabel('I verified that', {exact:false}).check()
    await d.getByLabel('I checked the original figures and want to record this bill.').check()
    await button(d,'Record statement bill').click()
    await expect(d.getByText('Reconciled',{exact:true})).toBeVisible()
    await button(d,'Done').click()
    const november=page.locator('.statement-list').getByRole('listitem').filter({hasText:'HDFC Bank · 2026-11-30'})
    await expect(november).toContainText('Recorded on close: ₹60.13')
    await expect(november).not.toContainText('₹150.00 difference')
    await expect(position(page)).toContainText('₹210.13')
  })

  test('cleared deferred and skipped rows allow the same discarded PDF to be reused on the right card uniquely after encrypted restore',async({page,context},testInfo)=>{
    test.setTimeout(120_000)
    await prepare(page,context)
    await account(page,'Other fictional card','card','0',false)
    await button(page,'Fictional card').click()
    await stage(page,october);await confirmCycle(page)
    const review=saved(page)
    const reviewRow=()=>review.getByRole('button',{name:/^Review row 1:/})
    await reviewRow().click();await button(review,'Set aside').click()
    await input(review,'Reason').fill('Check which card this belongs to')
    await button(review,'Defer row').click()
    await expect(reviewRow()).toContainText('Deferred')
    await button(review,'Done').click()
    const imports=page.locator('.import-staged-list').getByRole('listitem')
    await expect(imports.first()).toContainText('Review started')
    await expect(button(imports.first(),'Discard unposted import')).toHaveCount(0)
    await button(imports.first(),'Review import').click()
    await reviewRow().click()
    await expect(review.getByText('Deferred: Check which card this belongs to')).toBeVisible()
    await button(review,'Clear decision').click()
    await expect(reviewRow()).toContainText('Unreviewed')
    await reviewRow().click();await button(review,'Set aside').click()
    await input(review,'Review decision').selectOption('skip')
    await input(review,'Reason').fill('Misfiled source')
    await button(review,'Skip row').click()
    await expect(reviewRow()).toContainText('Skipped')
    await reviewRow().click()
    await button(review,'Clear decision').click()
    await expect(reviewRow()).toContainText('Unreviewed')
    await expect(button(review,'Edit dates')).toHaveCount(0)
    await button(review,'Done').click()
    await expect(imports.first()).toContainText('Dates confirmed')
    await button(page,'Other fictional card').click()
    await read(page,october)
    let d=modal(page,'Import credit card PDF')
    await expect(d.getByRole('alert')).toContainText('already saved under a different card')
    await button(d,'Close').click()
    await button(page,'Fictional card').click()
    await button(imports.first(),'Discard unposted import').click()
    await button(modal(page,'Discard unposted import?'),'Discard import').click()
    await expect(imports.first()).toContainText('Discarded')
    await expect(position(page)).toContainText('₹0.00')
    await button(page,'Other fictional card').click()
    await read(page,october)
    d=preview(page)
    await expect(d.getByText('previously discarded on Fictional card',{exact:false})).toBeVisible()
    await expect(button(d,'Reuse on this card')).toBeDisabled()
    await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
    await button(d,'Reuse on this card').click()
    await expect(saved(page).getByRole('heading',{name:'Review transactions'}).or(saved(page).getByRole('heading',{name:'Confirm billing dates'}))).toBeVisible()
    await expect(saved(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow','0')
    await confirmCycle(page);await button(saved(page),'Done').click()
    await expect(imports).toHaveCount(1)
    await expect(position(page)).toContainText('₹0.00')
    await nav(page,'Vault')
    const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export encrypted backup').click()])
    const path=testInfo.outputPath('same-source-recovery.spendfolio')
    await download.saveAs(path)
    await button(page,'Restore').click()
    const restore=modal(page,'Restore encrypted backup')
    await restore.getByLabel('Backup file').setInputFiles(path)
    await restore.getByLabel('Backup passphrase').fill(phrase)
    await restore.getByLabel('Replace the current vault after verification').check()
    await button(restore,'Verify & restore').click();await expect(restore).toHaveCount(0)
    await page.reload();await unlock(page);await nav(page,'Credit cards')
    await button(page,'Fictional card').click()
    await expect(imports.first()).toContainText('Discarded')
    await expect(imports.first()).toContainText('Reused in a new review')
    await expect(button(page,'Review import')).toHaveCount(0)
    await read(page,october)
    d=modal(page,'Import credit card PDF')
    await expect(d.getByRole('alert')).toContainText('already saved under a different card')
    await button(d,'Close').click()
    await button(page,'Other fictional card').click()
    await read(page,october)
    await expect(saved(page).getByRole('heading',{name:'Review transactions'})).toBeVisible()
    await button(saved(page),'Done').click()
    await expect(button(page,'Review import')).toHaveCount(1)
    await expect(position(page)).toContainText('₹0.00')
  })
})

test('an SBI Card statement on a card added later asks about the card number, moves the opening balance once, and settles offline',async({page,context})=>{
  const statement=statementPdf('fictional-sbi',[
    [30,802,'SBI CARD'],[300,802,'Monthly Statement'],[30,775,'XXXX XXXX XXXX XX42'],
    [30,745,'Total Amount Due'],[230,745,'Minimum Amount Due'],[430,745,'Payment Due Date'],
    [30,727,'1,200.00'],[230,727,'100.00'],[430,727,'05 Dec 2026'],
    [430,700,'Statement Date'],[430,682,'16 Nov 2026'],
    [20,640,'Previous Balance'],[130,640,'Payments, Credits'],[250,640,'Purchases, Debits'],[365,640,'Fee, Taxes'],[460,640,'Total Outstanding'],
    [20,620,'500.00'],[130,620,'500.00'],[250,620,'1,200.00'],[365,620,'0.00'],[460,620,'1,200.00'],
  ],[
    [30,800,'Date'],[120,800,'Transaction Details'],[480,800,'Amount'],
    [120,780,'for Statement Period: 17 Oct 26 to 16 Nov 26'],
    [30,755,'18 Oct 26'],[120,755,'PAYMENT RECEIVED 000DP016291'],[480,755,'500.00 C'],
    [30,730,'20 Oct 26'],[120,730,'FICTIONAL GROCER'],[480,730,'1,000.00 D'],
    [30,705,'02 Nov 26'],[120,705,'FICTIONAL FUEL'],[480,705,'200.00 D'],
  ])
  await page.setViewportSize({width:390,height:844})
  await page.goto('./');await unlock(page,true);await account(page,'Fictional bank','bank','3000',true)
  await nav(page,'Credit cards');await button(page,'New card').click()
  const form=modal(page,'Account')
  await input(form,'Name').fill('Fictional card');await form.getByLabel('Account type').selectOption('card')
  await form.getByLabel('Opening balance (₹)').fill('-1200');await form.getByLabel('Last four digits (optional)').fill('7799')
  await form.getByLabel('Opening balance date').fill('2026-12-01');await input(form,'Time').fill('10:00')
  await form.getByLabel('Credit limit (₹)').fill('15000');await button(form,'Save').click();await expect(form).toHaveCount(0)
  await expect(position(page)).toContainText('₹1,200.00')
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));await context.setOffline(true)

  await read(page,statement)
  const d=preview(page)
  await expect(d.getByText('SBI Card',{exact:true})).toBeVisible();await expect(d.getByText('Figures checked',{exact:true})).toBeVisible()
  await expect(d.getByRole('alert')).toContainText('printed for a card ending 42, and Fictional card ends 7799')
  await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await expect(button(d,'Save for review')).toBeDisabled()
  await d.getByLabel('The numbers differ, but this statement is for Fictional card',{exact:false}).check()
  await button(d,'Save for review').click()
  // Reusing the PDF after a discard reads the card number from it again.
  await button(saved(page),'Done').click()
  await button(page.locator('.import-staged-list').getByRole('listitem').first(),'Discard unposted import').click()
  await button(modal(page,'Discard unposted import?'),'Discard import').click()
  await read(page,statement)
  await expect(d.getByText('previously discarded on Fictional card',{exact:false})).toBeVisible()
  await expect(d.getByRole('alert')).toContainText('printed for a card ending 42, and Fictional card ends 7799')
  await d.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await d.getByLabel('The numbers differ, but this statement is for Fictional card',{exact:false}).check()
  await button(d,'Reuse on this card').click();await confirmCycle(page)

  const s=saved(page)
  await expect(s.getByRole('heading',{name:'Move the opening balance first'})).toBeVisible()
  await expect(s.getByText('The card will start at -₹500.00 on 16 Oct',{exact:false})).toBeVisible()
  await s.getByLabel('I checked the previous balance on the statement.').check();await button(s,'Move opening balance').click()
  await expect(s.getByRole('heading',{name:'Move the opening balance first'})).toHaveCount(0)
  for(const [index,kind,amount] of [[1,'payment','500.00'],[2,'purchase','1,000.00'],[3,'purchase','200.00']] as const){
    const row=s.getByRole('button',{name:new RegExp('^Review row '+index+':')})
    await row.click();await button(s,'Record new').click();await s.getByLabel('Posting type').selectOption(kind)
    if(kind==='purchase')await input(s,'Category').selectOption('food')
    else await input(s,'Paid from 1').selectOption({label:'Fictional bank'})
    await s.getByLabel('Local transaction time').fill('12:00')
    await s.getByLabel('I checked the type, date, time and amount.',{exact:false}).check()
    await button(s,'Post ₹'+amount).click();await expect(row).toContainText('Posted')
  }
  await s.getByLabel('I checked the original figures and want to record this bill.').check();await button(s,'Record statement bill').click()
  await expect(s.getByText('Reconciled',{exact:true})).toBeVisible();await button(s,'Done').click()
  await expect(position(page)).toContainText('₹1,200.00');await expect(latest(page)).toContainText('₹1,200.00')
})
