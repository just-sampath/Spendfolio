import {expect,test} from '@playwright/test'
import type {Page} from '@playwright/test'
import {nav} from './navigation'

const passphrase='midnight synthetic vault passphrase'
const cash='Midnight cash'
const month=(page:Page)=>page.getByLabel('Select month')
const entry=(page:Page)=>page.getByRole('dialog',{name:'New entry'})
const rows=(page:Page,label:string)=>page.locator('.entry-row').filter({has:page.getByText(label,{exact:true})})
const balance=(page:Page)=>page.getByRole('region',{name:'Live balance summary'}).locator('.net')
const instant=(local:string)=>new Date(local+'+05:30')

test.use({timezoneId:'Asia/Kolkata'})

async function startClock(page:Page,local:string){
  await page.clock.install({time:instant(local)})
}
async function createBook(page:Page){
  await page.goto('./')
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByLabel('Confirm passphrase').fill(passphrase)
  await page.getByRole('button',{name:'Create private vault'}).click()
  await page.getByRole('button',{name:'Add an account'}).click()
  const account=page.getByRole('dialog',{name:'Account'})
  await account.getByLabel('Name',{exact:true}).fill(cash)
  await account.getByLabel('Account type').selectOption('cash')
  await account.getByLabel('Opening balance (₹)').fill('500')
  await account.getByRole('button',{name:'Save',exact:true}).click()
  await expect(balance(page)).toHaveText('₹500.00')
}
async function openEntry(page:Page){
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().click()
  return entry(page)
}
async function saveExpense(page:Page,label:string){
  const form=entry(page)
  await form.getByLabel('Description').fill(label)
  await form.getByLabel('Full amount (₹)').fill('95.53')
  await form.getByLabel('Category',{exact:true}).selectOption('food')
  await form.getByLabel('Funding account').selectOption({label:cash+' · Cash'})
  await form.getByRole('button',{name:'Save ₹95.53',exact:true}).click()
  await expect(form).toHaveCount(0)
}
async function removeExpense(page:Page,label:string){
  await nav(page,'Activity')
  await rows(page,label).click()
  await page.getByRole('button',{name:'Delete',exact:true}).click()
  await page.getByRole('dialog',{name:'Delete this entry?'}).getByRole('button',{name:'Delete entry'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('the current month advances at local midnight and the next posting stays in January',async({page})=>{
  await startClock(page,'2026-12-31T23:57:50')
  await createBook(page)
  await expect(month(page)).toHaveValue('2026-12')
  await page.clock.pauseAt(instant('2026-12-31T23:59:50'))
  await page.clock.runFor(11_000)
  await page.clock.resume()
  await expect(month(page)).toHaveValue('2027-01')
  const form=await openEntry(page)
  await expect(form.getByLabel('Date',{exact:true})).toHaveValue('2027-01-01',{timeout:2500})
  await saveExpense(page,'January midnight snack')
  await expect(balance(page)).toHaveText('₹404.47')
  await nav(page,'Activity')
  await expect(rows(page,'January midnight snack')).toHaveCount(1)
  await expect(rows(page,'January midnight snack')).toContainText('1 Jan')
  await page.getByRole('button',{name:'Previous month',exact:true}).click()
  await expect(month(page)).toHaveValue('2026-12')
  await expect(rows(page,'January midnight snack')).toHaveCount(0)
})

test('an action after midnight refreshes a stale clock even before the timer runs',async({page})=>{
  await startClock(page,'2026-12-31T23:57:50')
  await createBook(page)
  await page.clock.setSystemTime(instant('2027-01-01T00:00:01'))
  // Do not fire focus or advance timers: only the user action can refresh the date.
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().evaluate(button=>(button as HTMLButtonElement).click())
  await expect(entry(page).getByLabel('Date',{exact:true})).toHaveValue('2027-01-01',{timeout:2500})
  await expect(month(page)).toHaveValue('2027-01')
})

test('Today in an open draft samples the new local day before the midnight timer',async({page})=>{
  await startClock(page,'2026-12-31T23:57:50')
  await createBook(page)
  const form=await openEntry(page)
  const field=form.getByLabel('Date',{exact:true})
  await expect(field).toHaveValue('2026-12-31')
  await field.fill('2026-12-15')
  await page.clock.setSystemTime(instant('2027-01-01T00:00:01'))
  // A manually chosen date is not rewritten until the user asks for Today.
  await expect(field).toHaveValue('2026-12-15')
  // Deliver the action without focus or the scheduled calendar update.
  await form.getByRole('button',{name:'Today',exact:true}).evaluate(button=>(button as HTMLButtonElement).click())
  await expect(field).toHaveValue('2027-01-01')
  await expect(field).toHaveAttribute('max','2027-01-01')
  await expect(month(page)).toHaveValue('2027-01')
  await saveExpense(page,'Synthetic explicit Today at midnight')
  await expect(balance(page)).toHaveText('₹404.47')
  await nav(page,'Activity')
  const posted=rows(page,'Synthetic explicit Today at midnight')
  await expect(posted).toHaveCount(1)
  await expect(posted).toContainText('1 Jan')
  await expect(posted).toContainText('₹95.53')
})

test('returning after midnight updates the date without changing a deliberately browsed month',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await startClock(page,'2026-12-31T23:57:50')
  await createBook(page)
  await page.getByRole('button',{name:'Previous month',exact:true}).click()
  await expect(month(page)).toHaveValue('2026-11')
  await page.clock.setSystemTime(instant('2027-01-01T00:00:01'))
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
  await expect(page.locator('.today-view .eyebrow').first()).toHaveText(/1 Jan 2027/)
  await expect(month(page)).toHaveValue('2026-11')
  const form=await openEntry(page)
  await expect(form.getByLabel('Date',{exact:true})).toHaveValue('2026-11-01')
  await expect(form.getByLabel('Date',{exact:true})).toHaveAttribute('max','2027-01-01')
})

test('a stale Restore click after the last day cannot change the balance or resurrect an entry',async({page})=>{
  await startClock(page,'2026-11-30T23:57:50')
  await createBook(page)
  await openEntry(page)
  await saveExpense(page,'Synthetic expired expense')
  await expect(balance(page)).toHaveText('₹404.47')
  await removeExpense(page,'Synthetic expired expense')
  // Reopen at the end of day 30 instead of simulating a month of idle time.
  await page.clock.setSystemTime(instant('2026-12-30T23:57:50'))
  await page.reload()
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByRole('button',{name:'Unlock vault'}).click()
  await expect(balance(page)).toHaveText('₹500.00')
  await nav(page,'Activity')
  await page.getByRole('button',{name:/Recently deleted/}).click()
  const kept=page.getByRole('list',{name:'Recently deleted entries'})
  const restore=kept.getByRole('button',{name:'Restore Synthetic expired expense'})
  await expect(kept).toContainText('Kept until 30 Dec')
  await page.clock.setSystemTime(instant('2026-12-31T00:00:01'))
  // Deliver the click against the still-rendered button, with no clock event first.
  await restore.evaluate(button=>(button as HTMLButtonElement).click())
  await expect(kept.getByRole('alert')).toHaveText('The 30 days to restore this entry have passed.',{timeout:2500})
  // Wake and refresh within the same selected month and ledger revision.
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByText('Nothing deleted lately')).toBeVisible()
  await nav(page,'Today')
  await expect(balance(page)).toHaveText('₹500.00')
  await nav(page,'Activity')
  await page.getByLabel('All months').check()
  await expect(rows(page,'Synthetic expired expense')).toHaveCount(0)
})

test('the sample book keeps its own date, including for restoring a deleted entry',async({page})=>{
  await startClock(page,'2027-03-31T23:57:50')
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
  await page.clock.fastForward(126_000)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(month(page)).toHaveValue('2026-12')
  const form=await openEntry(page)
  const field=form.getByLabel('Date',{exact:true})
  await expect(field).toHaveValue('2026-12-22')
  await field.fill('2026-12-15')
  await form.getByRole('button',{name:'Today',exact:true}).click()
  await expect(field).toHaveValue('2026-12-22')
  await expect(field).toHaveAttribute('max','2026-12-22')
  await form.getByRole('button',{name:'Cancel'}).click()
  await removeExpense(page,'Farmers’ market')
  await page.getByRole('button',{name:/Recently deleted/}).click()
  await page.getByRole('button',{name:'Restore Farmers’ market'}).click()
  await expect(rows(page,'Farmers’ market')).toContainText('₹1,245.00')
})
