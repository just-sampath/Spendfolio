import { test, expect } from '@playwright/test'
import type { Locator, Page, BrowserContext } from '@playwright/test'
import { nav } from './navigation'

/** A deterministic, text-only synthetic PDF; all data are invented. */
type TextLine = [number, number, string]
function statementPdf(name: string, lines: TextLine[]) {
  const escape = (s:string) => s.replace(/([\\()])/g,'\\$1')
  const stream = lines.map(([x,y,s]) => `BT /F1 11 Tf 1 0 0 1 ${x} ${y} Tm (${escape(s)}) Tj ET\n`).join('')
  const body = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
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
function hdfc(name:string,start:string,close:string,due:string,rows:[string,string,string][],total:string,debits:string,credits:string) {
  const header = ['HDFC Bank - fictional test statement','Statement period: '+start+' to '+close,'Payment due date: '+due,
    'Total amount due INR '+total,'Minimum amount due INR 0.00','Previous balance INR 0.00',
    'Total debits INR '+debits,'Total credits INR '+credits,'Finance charges INR 0.00']
  return statementPdf(name,[
    ...header.map((line,i):TextLine=>[30,802-i*23,line]),
    [28,569,'Domestic Transactions'],[28,545,'DATE & TIME'],[154,545,'TRANSACTION DESCRIPTION'],
    [377,545,'REWARDS'],[463,545,'AMOUNT'],[570,545,'PI'],
    ...rows.flatMap(([on,description,amount],i):TextLine[]=>[[28,511-i*29,on],[154,511-i*29,description],[395,511-i*29,'0'],[452,511-i*29,amount]]),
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
async function stage(page:Page,file:ReturnType<typeof statementPdf>) {
  await read(page,file); await saveReview(page)
  await expect(saved(page).getByRole('heading',{name:'Confirm billing dates'})).toBeVisible()
}
async function confirmCycle(page:Page) {
  const d=saved(page)
  await d.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(d,'Confirm cycle').click()
  await expect(d.getByRole('heading',{name:'Review transactions'})).toBeVisible()
}
async function purchase(page:Page,amount:string,day='2026-11-09',label='Fictional merchant',share?:string) {
  await button(page,'New entry').click()
  const d=modal(page,'New entry')
  await d.getByLabel('Full amount (₹)').fill(amount)
  await input(d,'Description').fill(label)
  await input(d,'Date').fill(day);await input(d,'Time').fill('12:00')
  await input(d,'Category').selectOption('food')
  await d.locator('select[name=fund-account]').selectOption({label:'Fictional card · Credit card'})
  if(share){
    await d.getByText('Share with friends or link a trip / project',{exact:true}).click()
    await button(d,'Add a friend').click()
    await input(d,'Friend').selectOption({label:'Fictional friend'})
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
  await button(preview(page),'Close dialog').click()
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
  await input(d,'Description').fill('Fictional before-close payment')
  await input(d,'Date').fill('2026-11-30');await input(d,'Time').fill('09:00')
  await d.getByLabel('Credit card').selectOption({label:'Fictional card · Credit card'})
  await expect(d.getByLabel('Link statement (optional)')).toHaveValue('')
  await d.getByLabel('Funding account').selectOption({label:'Fictional bank · Bank account'})
  await d.getByLabel('Funding amount 1').fill('50.00')
  await button(d,'Save ₹50.00').click();await expect(d).toHaveCount(0)
  await nav(page,'Credit cards')
  await expect(latest(page)).toContainText('₹150.00')
  await expect(latest(page)).toContainText('₹0.00 paid')
  await expect(position(page)).toContainText('₹150.00')
  // The bill-specific action is an explicit post-close inclusion even on that date.
  await button(latest(page),'Record payment').click()
  await input(d,'Description').fill('Fictional after-close payment')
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
  await nav(page,'Accounts')
  await expect(page.getByText('₹2,400.00',{exact:true}).first()).toBeVisible()
})

test('a confirmed issuer installment moved across an unrecorded cycle can link to its next recorded statement without reposting',async({page,context})=>{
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
    await button(preview(page),'Close dialog').click()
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
